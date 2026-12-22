import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TenantBilling,
  TenantInvoice,
  TenantInvoiceStatus,
  TenantInvoiceType,
} from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { resolvePlaceType } from '../place-types/place-types';
import {
  isPriceGroupKey,
  PRICE_GROUPS,
  priceGroupForPlaceType,
  PriceGroupKey,
  UnitPrices,
} from '../place-types/price-groups';
import { countBillablePeople } from './billable-people';
import {
  agreedPrices,
  blocksFor,
  newBillingRecord,
  termsOf,
  trialPeriod,
} from './billing-records';
import {
  addBlocksCharge,
  addDays,
  blocksOn,
  Cycle,
  dayOfMonth,
  daysBetween,
  fromDbDate,
  isTrial,
  lowestNextBlocks,
  manilaDay,
  monthlyPrice,
  nextPeriodEnd,
  periodPrice,
  periodState,
  toDbDate,
} from './billing-rules';
import { MAX_BLOCKS } from './dto/billing.dto';
import { BillingEventsService } from './events/billing-events.service';

type Tx = Prisma.TransactionClient;

const PRICE_FIELDS: (keyof UnitPrices)[] = [
  'blockSize',
  'firstBlockPrice',
  'extraBlockPrice',
  'extraBranchPrice',
  'yearlyMonths',
];

/**
 * What a place pays Tap1k: one record per tenant, blocks of people, and invoices.
 *
 * Every change runs in a transaction that first locks the place's billing row, so two requests for
 * the same place never work from the same numbers. A place has at most one unpaid invoice, and its
 * blocks and prices don't change while there is one, so the amount on it is always right.
 */
@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private prisma: PrismaService,
    private events: BillingEventsService,
  ) {}

  // ---------------------------------------------------------------- reading

  /** Everything the Billing page and the banner show. */
  async overview(tenantId: string, forSuperAdmin = false, now = new Date()) {
    const billing = await this.ensure(this.prisma, tenantId, now);
    const [tenant, people, branches, invoices] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { id: true, name: true, placeType: true },
      }),
      countBillablePeople(this.prisma, tenantId, now),
      this.countBranches(this.prisma, tenantId),
      this.prisma.tenantInvoice.findMany({
        where: { tenantId },
        orderBy: { number: 'desc' },
        take: 50,
      }),
    ]);
    const today = manilaDay(now);
    const terms = termsOf(billing);
    const group = this.groupOf(billing);
    const blocks = blocksOn(terms, today);
    const needed = blocksFor(group.key, people);
    const type = resolvePlaceType(tenant.placeType);
    const names = forSuperAdmin ? await this.namesOf(invoices) : undefined;

    return {
      tenant: { id: tenant.id, name: tenant.name },
      words: { person: type.words.person, people: type.words.people },
      complimentary: billing.complimentary,
      state: billing.complimentary ? 'active' : periodState(terms, today),
      onTrial: !billing.complimentary && isTrial(terms),
      people,
      limit: billing.complimentary ? null : blocks * billing.blockSize,
      overLimit: !billing.complimentary && people > blocks * billing.blockSize,
      blocks,
      blockSize: billing.blockSize,
      canAddBlocks: group.maxBlocks === null,
      /** Set when the next period has other blocks than now (paid early, or a reduction). */
      nextBlocks:
        billing.nextBlocks ?? (terms.blocks !== blocks ? terms.blocks : null),
      upcomingBlocks: terms.blocks,
      lowestNextBlocks: lowestNextBlocks(terms.blocks, needed),
      branches,
      cycle: billing.cycle,
      prices: this.pricesOf(billing),
      monthlyPrice: monthlyPrice(billing, blocks, branches),
      yearlyPrice: periodPrice(billing, 'YEARLY', blocks, branches),
      periodStart: terms.periodStart,
      /** The first day of the next period, when the next payment is due. */
      periodEnd: terms.periodEnd,
      /** The last day that is paid (or free) for. */
      lastDay: addDays(terms.periodEnd, -1),
      daysLeft: daysBetween(today, terms.periodEnd),
      invoices: invoices.map((i) => this.invoiceView(i, names)),
      ...(forSuperAdmin && {
        admin: {
          placeTypeLabel: type.label,
          priceGroup: group.key,
          priceGroupOverride: billing.priceGroupOverride,
          placeTypeGroup: priceGroupForPlaceType(tenant.placeType),
          groups: Object.values(PRICE_GROUPS),
          pricesAreCurrent: PRICE_FIELDS.every(
            (f) => billing[f] === group.prices[f],
          ),
        },
      }),
    };
  }

  /** One line per place for the Tenants page (super admin). */
  async listForSuperAdmin(now = new Date()) {
    const rows = await this.prisma.tenantBilling.findMany({
      include: { invoices: { where: { status: 'PENDING' } } },
    });
    const today = manilaDay(now);
    return rows.map((b) => {
      const terms = termsOf(b);
      return {
        tenantId: b.tenantId,
        priceGroup: b.priceGroup,
        complimentary: b.complimentary,
        state: b.complimentary ? 'active' : periodState(terms, today),
        onTrial: !b.complimentary && isTrial(terms),
        blocks: blocksOn(terms, today),
        lastDay: addDays(terms.periodEnd, -1),
        unpaid: b.invoices[0]?.amount ?? null,
      };
    });
  }

  /**
   * Refuses when one more person would go over the place's limit. Only for NEW or restored people
   * on the web and API: taps, renewals, existing people and tablet sync never call this.
   */
  async assertCanAddPerson(tenantId: string, now = new Date()): Promise<void> {
    const billing = await this.ensure(this.prisma, tenantId, now);
    if (billing.complimentary) return;
    const limit =
      blocksOn(termsOf(billing), manilaDay(now)) * billing.blockSize;
    const people = await countBillablePeople(this.prisma, tenantId, now);
    if (people < limit) return;

    const tenant = await this.prisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { placeType: true },
    });
    const word = resolvePlaceType(tenant.placeType).words.people.toLowerCase();
    // 409 and not 403: the web signs people out on some 403s.
    throw new ConflictException(
      this.groupOf(billing).maxBlocks === null
        ? `This place's limit is ${limit} ${word} and it has ${people}. To add more, the owner can add a block on the Billing page.`
        : `This place's limit is ${limit} ${word} and it has ${people}. Contact Tap1k to add more.`,
    );
  }

  // ------------------------------------------------------ what an owner does

  async quoteAddBlocks(tenantId: string, add: number, now = new Date()) {
    const billing = await this.ensure(this.prisma, tenantId, now);
    return this.addBlocksQuote(billing, add, now);
  }

  /** Asks for more blocks. During the trial they are free and start at once; otherwise an invoice. */
  async requestAddBlocks(
    tenantId: string,
    add: number,
    userId: string,
    now = new Date(),
  ) {
    return this.change(tenantId, now, async (tx, billing) => {
      await this.assertNothingUnpaid(tx, tenantId);
      const quote = this.addBlocksQuote(billing, add, now);
      if (quote.free) {
        await this.applyBlocks(tx, billing, quote.blocks, now);
        return { invoice: null, blocks: quote.blocks };
      }
      const invoice = await this.createInvoice(tx, billing, now, {
        type: 'ADD_BLOCKS',
        amount: quote.amount,
        cycle: billing.cycle,
        previousBlocks: quote.previousBlocks,
        blocks: quote.blocks,
        branches: await this.countBranches(tx, tenantId),
        periodStart: toDbDate(manilaDay(now)),
        periodEnd: billing.periodEnd,
        daysLeft: quote.daysLeft,
        daysInPeriod: quote.daysInPeriod,
        createdById: userId,
      });
      return { invoice: this.invoiceView(invoice), blocks: quote.blocks };
    });
  }

  async quoteRenewal(
    tenantId: string,
    cycle: Cycle,
    blocks: number | undefined,
    now = new Date(),
  ) {
    const billing = await this.ensure(this.prisma, tenantId, now);
    return this.renewalQuote(this.prisma, billing, cycle, blocks, now);
  }

  async requestRenewal(
    tenantId: string,
    cycle: Cycle,
    blocks: number | undefined,
    userId: string,
    now = new Date(),
  ) {
    return this.change(tenantId, now, async (tx, billing) => {
      await this.assertNothingUnpaid(tx, tenantId);
      const quote = await this.renewalQuote(tx, billing, cycle, blocks, now);
      const invoice = await this.createInvoice(tx, billing, now, {
        type: 'RENEWAL',
        amount: quote.amount,
        cycle,
        previousBlocks: blocksOn(termsOf(billing), manilaDay(now)),
        blocks: quote.blocks,
        branches: quote.branches,
        periodStart: toDbDate(quote.periodStart),
        periodEnd: toDbDate(quote.periodEnd),
        createdById: userId,
      });
      return { invoice: this.invoiceView(invoice), blocks: quote.blocks };
    });
  }

  /** Fewer blocks from the next period on (null = keep the same). No refund. */
  async setNextBlocks(
    tenantId: string,
    blocks: number | null,
    now = new Date(),
  ) {
    return this.change(tenantId, now, async (tx, billing) => {
      this.assertBilled(billing);
      await this.assertNothingUnpaid(tx, tenantId);
      if (blocks !== null) {
        if (blocks > billing.blocks) {
          throw new BadRequestException(
            'The next period can only have fewer blocks. To have more, add blocks.',
          );
        }
        const lowest = await this.lowestNext(tx, billing, now);
        if (blocks < lowest) this.refuseTooFew(lowest);
      }
      const nextBlocks = blocks === billing.blocks ? null : blocks;
      await tx.tenantBilling.update({
        where: { id: billing.id },
        data: { nextBlocks },
      });
      return { nextBlocks };
    });
  }

  async cancelInvoice(
    tenantId: string,
    invoiceId: string,
    userId: string,
    now = new Date(),
  ) {
    return this.change(tenantId, now, async (tx) => {
      const invoice = await tx.tenantInvoice.findFirst({
        where: { id: invoiceId, tenantId },
      });
      if (!invoice) throw new NotFoundException('Invoice not found');
      if (invoice.status === 'PAID') {
        throw new ConflictException('This invoice is already paid.');
      }
      if (invoice.status === 'CANCELLED') return this.invoiceView(invoice);
      const cancelled = await tx.tenantInvoice.update({
        where: { id: invoice.id },
        data: {
          status: 'CANCELLED',
          cancelledAt: now,
          cancelledById: userId,
        },
      });
      await this.events.invoiceChanged(tx, 'cancelled', cancelled, now);
      return this.invoiceView(cancelled);
    });
  }

  // ---------------------------------------------------------------- payment

  /**
   * THE way an invoice becomes paid, by hand and from a payment provider's webhook.
   * All or nothing, and safe to call again: a paid invoice is returned as it is, and nothing is
   * applied twice.
   */
  async markInvoicePaid(
    invoiceId: string,
    payment: { method: string; reference?: string | null; paidById?: string },
    now = new Date(),
  ) {
    const found = await this.prisma.tenantInvoice.findUnique({
      where: { id: invoiceId },
      select: { tenantId: true },
    });
    if (!found) throw new NotFoundException('Invoice not found');

    return this.change(found.tenantId, now, async (tx, billing) => {
      // Read again now that the place is locked: another call may have just paid it.
      const invoice = await tx.tenantInvoice.findUniqueOrThrow({
        where: { id: invoiceId },
      });
      if (invoice.status === 'PAID') {
        return { alreadyPaid: true, invoice: this.invoiceView(invoice) };
      }
      if (invoice.status === 'CANCELLED') {
        throw new ConflictException(
          'This invoice was cancelled. Ask for a new one.',
        );
      }

      const period =
        invoice.type === 'RENEWAL'
          ? await this.applyRenewal(tx, billing, invoice, now)
          : await this.applyBlocks(tx, billing, invoice.blocks, now);

      const paid = await tx.tenantInvoice.update({
        where: { id: invoice.id },
        data: {
          status: 'PAID',
          paidAt: now,
          paymentMethod: payment.method,
          paymentRef: payment.reference?.trim() || null,
          paidById: payment.paidById ?? null,
          ...period,
        },
      });
      await this.events.invoiceChanged(tx, 'paid', paid, now);
      this.logger.log(
        `Invoice ${paid.id} (tenant ${paid.tenantId}, ${paid.amount} PHP) marked paid by ${payment.paidById ?? 'provider'}`,
      );
      return { alreadyPaid: false, invoice: this.invoiceView(paid) };
    });
  }

  // ------------------------------------------------ what a super admin does

  async updateByAdmin(
    tenantId: string,
    data: {
      priceGroup?: PriceGroupKey | null;
      blocks?: number;
      complimentary?: boolean;
      useCurrentPrices?: boolean;
    },
    adminId: string,
    now = new Date(),
  ) {
    return this.change(tenantId, now, async (tx, billing) => {
      await this.assertNothingUnpaid(tx, tenantId);
      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { placeType: true, trialDurationDays: true },
      });
      const people = await countBillablePeople(tx, tenantId, now);
      const update: Prisma.TenantBillingUpdateInput = {};

      let group = this.groupOf(billing).key;
      if (data.priceGroup !== undefined) {
        const wanted =
          data.priceGroup ?? priceGroupForPlaceType(tenant.placeType);
        update.priceGroupOverride = data.priceGroup !== null;
        if (wanted !== group) {
          group = wanted;
          Object.assign(update, agreedPrices(group), {
            blocks: blocksFor(group, people),
            carryBlocks: null,
            nextBlocks: null,
          });
        }
      }
      if (data.useCurrentPrices) Object.assign(update, agreedPrices(group));

      if (data.blocks !== undefined) {
        const max = PRICE_GROUPS[group].maxBlocks;
        if (max !== null && data.blocks > max) {
          throw new BadRequestException(
            `${PRICE_GROUPS[group].label} has no extra blocks.`,
          );
        }
        const lowest = blocksFor(group, people);
        if (data.blocks < lowest) this.refuseTooFew(lowest);
        Object.assign(update, {
          blocks: data.blocks,
          carryBlocks: null,
          nextBlocks: null,
        });
      }

      if (data.complimentary !== undefined) {
        update.complimentary = data.complimentary;
        if (billing.complimentary && !data.complimentary) {
          // Billing is being turned on: the place must fit, and must not start out overdue.
          const chosen =
            typeof update.blocks === 'number' ? update.blocks : billing.blocks;
          update.blocks = Math.max(chosen, blocksFor(group, people));
          const today = manilaDay(now);
          const terms = termsOf(billing);
          if (isTrial(terms) || terms.periodEnd <= today) {
            Object.assign(update, trialPeriod(tenant.trialDurationDays, today));
          }
        }
      }

      await tx.tenantBilling.update({
        where: { id: billing.id },
        data: update,
      });
      this.logger.log(
        `Billing of tenant ${tenantId} changed by ${adminId}: ${JSON.stringify(data)}`,
      );
    });
  }

  /** Moves the end of the period to a later day, at no charge. */
  async extendPeriod(
    tenantId: string,
    lastDay: string,
    adminId: string,
    now = new Date(),
  ) {
    return this.change(tenantId, now, async (tx, billing) => {
      const end = addDays(lastDay, 1);
      const terms = termsOf(billing);
      if (end <= terms.periodEnd) {
        throw new BadRequestException(
          `Pick a day after ${addDays(terms.periodEnd, -1)}.`,
        );
      }
      await tx.tenantBilling.update({
        where: { id: billing.id },
        data: {
          periodEnd: toDbDate(end),
          anchorDay: dayOfMonth(end),
          // An unpaid trial just becomes a longer trial.
          ...(isTrial(terms) && { trialEndsOn: toDbDate(end) }),
        },
      });
      this.logger.log(
        `Billing period of tenant ${tenantId} extended to ${lastDay} by ${adminId}`,
      );
    });
  }

  /**
   * After a super admin changes the kind of place: the price group follows it, unless one was picked
   * for this place or it has already been invoiced (then its agreed price stays).
   */
  async followPlaceType(tenantId: string, now = new Date()) {
    return this.change(tenantId, now, async (tx, billing) => {
      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { placeType: true },
      });
      const group = priceGroupForPlaceType(tenant.placeType);
      if (billing.priceGroupOverride || group === billing.priceGroup) return;
      const invoices = await tx.tenantInvoice.count({
        where: { tenantId, status: { not: 'CANCELLED' } },
      });
      if (invoices > 0) return;
      const people = await countBillablePeople(tx, tenantId, now);
      await tx.tenantBilling.update({
        where: { id: billing.id },
        data: {
          ...agreedPrices(group),
          blocks: blocksFor(group, people),
          carryBlocks: null,
          nextBlocks: null,
        },
      });
    });
  }

  // --------------------------------------------------------------- internals

  /** The place's record. Made here only for a place created without one (seeders). */
  private async ensure(db: Tx, tenantId: string, now: Date) {
    const existing = await db.tenantBilling.findUnique({ where: { tenantId } });
    if (existing) return existing;
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { placeType: true, trialDurationDays: true, isDemo: true },
    });
    if (!tenant) throw new NotFoundException('Place not found');
    await db.tenantBilling.createMany({
      data: [
        {
          ...newBillingRecord(tenant.placeType, {
            trialDays: tenant.trialDurationDays,
            people: await countBillablePeople(db, tenantId, now),
            now,
          }),
          tenantId,
          complimentary: tenant.isDemo,
        },
      ],
      skipDuplicates: true,
    });
    return db.tenantBilling.findUniqueOrThrow({ where: { tenantId } });
  }

  /** Runs a change with the place's billing row locked. */
  private async change<T>(
    tenantId: string,
    now: Date,
    work: (tx: Tx, billing: TenantBilling) => Promise<T>,
  ): Promise<T> {
    await this.ensure(this.prisma, tenantId, now);
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "TenantBilling" WHERE "tenantId" = ${tenantId} FOR UPDATE`;
      const billing = await tx.tenantBilling.findUniqueOrThrow({
        where: { tenantId },
      });
      return work(tx, billing);
    });
    this.events.kick();
    return result;
  }

  private addBlocksQuote(billing: TenantBilling, add: number, now: Date) {
    this.assertBilled(billing);
    if (this.groupOf(billing).maxBlocks !== null) {
      throw new BadRequestException(
        `This plan covers up to ${billing.blockSize} people and has no extra blocks.`,
      );
    }
    const today = manilaDay(now);
    const terms = termsOf(billing);
    if (terms.periodEnd <= today) {
      throw new ConflictException(
        'The current period is over. Renew instead, and pick the blocks you need there.',
      );
    }
    const previousBlocks = blocksOn(terms, today);
    const blocks = previousBlocks + add;
    if (blocks > MAX_BLOCKS) {
      throw new BadRequestException(`The most is ${MAX_BLOCKS} blocks.`);
    }
    const charge = addBlocksCharge(terms, blocks, today);
    return {
      ...charge,
      /** Trial: nothing to pay now, the price starts with the first payment. */
      free: isTrial(terms),
      previousBlocks,
      blocks,
      limit: blocks * billing.blockSize,
    };
  }

  private async renewalQuote(
    db: Tx,
    billing: TenantBilling,
    cycle: Cycle,
    requested: number | undefined,
    now: Date,
  ) {
    this.assertBilled(billing);
    const lowest = await this.lowestNext(db, billing, now);
    const blocks =
      requested ?? Math.max(billing.nextBlocks ?? billing.blocks, lowest);
    if (blocks < lowest) this.refuseTooFew(lowest);
    const max = this.groupOf(billing).maxBlocks;
    if (max !== null && blocks > max) {
      throw new BadRequestException(
        `This plan covers up to ${billing.blockSize} people and has no extra blocks.`,
      );
    }
    const branches = await this.countBranches(db, billing.tenantId);
    const { start, end } = this.renewalPeriod(billing, cycle, now);
    return {
      cycle,
      blocks,
      lowestBlocks: lowest,
      limit: blocks * billing.blockSize,
      branches,
      amount: periodPrice(billing, cycle, blocks, branches),
      periodStart: start,
      periodEnd: end,
      lastDay: addDays(end, -1),
    };
  }

  /**
   * The period a renewal pays for: straight after the current one, also when paid early or in the
   * 7 days of grace. Once those are over it starts on the day of payment, so nobody pays for days
   * that are long gone.
   */
  private renewalPeriod(billing: TenantBilling, cycle: Cycle, now: Date) {
    const today = manilaDay(now);
    const terms = termsOf(billing);
    const restart = periodState(terms, today) === 'ended';
    const start = restart ? today : terms.periodEnd;
    const anchorDay = restart ? dayOfMonth(today) : billing.anchorDay;
    return { start, end: nextPeriodEnd(start, cycle, anchorDay), anchorDay };
  }

  private async applyRenewal(
    tx: Tx,
    billing: TenantBilling,
    invoice: TenantInvoice,
    now: Date,
  ) {
    const today = manilaDay(now);
    const current = blocksOn(termsOf(billing), today);
    // People may have joined since the invoice was made: never drop below what they need.
    const blocks = Math.max(
      invoice.blocks,
      await this.lowestNext(tx, billing, now),
    );
    const { start, end, anchorDay } = this.renewalPeriod(
      billing,
      invoice.cycle,
      now,
    );
    const period = { periodStart: toDbDate(start), periodEnd: toDbDate(end) };
    await tx.tenantBilling.update({
      where: { id: billing.id },
      data: {
        ...period,
        anchorDay,
        cycle: invoice.cycle,
        blocks,
        carryBlocks: today < start && current !== blocks ? current : null,
        nextBlocks: null,
      },
    });
    return period;
  }

  private async applyBlocks(
    tx: Tx,
    billing: TenantBilling,
    toBlocks: number,
    now: Date,
  ) {
    const blocks = Math.max(billing.blocks, toBlocks);
    const current = Math.max(
      blocksOn(termsOf(billing), manilaDay(now)),
      toBlocks,
    );
    await tx.tenantBilling.update({
      where: { id: billing.id },
      data: {
        blocks,
        carryBlocks:
          billing.carryBlocks !== null && current !== blocks ? current : null,
        nextBlocks: null,
      },
    });
    return {};
  }

  private async lowestNext(db: Tx, billing: TenantBilling, now: Date) {
    const people = await countBillablePeople(db, billing.tenantId, now);
    return lowestNextBlocks(
      billing.blocks,
      blocksFor(this.groupOf(billing).key, people),
    );
  }

  private async createInvoice(
    tx: Tx,
    billing: TenantBilling,
    now: Date,
    data: Omit<
      Prisma.TenantInvoiceUncheckedCreateInput,
      'tenantId' | 'billingId' | 'number'
    >,
  ) {
    const last = await tx.tenantInvoice.aggregate({
      where: { tenantId: billing.tenantId },
      _max: { number: true },
    });
    const invoice = await tx.tenantInvoice.create({
      data: {
        ...data,
        tenantId: billing.tenantId,
        billingId: billing.id,
        number: (last._max.number ?? 0) + 1,
      },
    });
    await this.events.invoiceChanged(tx, 'created', invoice, now);
    return invoice;
  }

  private assertBilled(billing: TenantBilling) {
    if (billing.complimentary) {
      throw new ConflictException(
        'This place uses Tap1k for free. There is nothing to pay.',
      );
    }
  }

  private async assertNothingUnpaid(tx: Tx, tenantId: string) {
    const unpaid = await tx.tenantInvoice.findFirst({
      where: { tenantId, status: 'PENDING' },
      select: { number: true },
    });
    if (unpaid) {
      throw new ConflictException(
        `Invoice #${unpaid.number} is not paid yet. Pay it or cancel it first.`,
      );
    }
  }

  private refuseTooFew(lowest: number): never {
    throw new BadRequestException(
      `The people here now need at least ${lowest} ${lowest === 1 ? 'block' : 'blocks'}.`,
    );
  }

  private countBranches(db: Tx, tenantId: string) {
    return db.branch.count({
      where: { tenantId, isActive: true, deletedAt: null },
    });
  }

  private groupOf(billing: TenantBilling) {
    return PRICE_GROUPS[
      isPriceGroupKey(billing.priceGroup) ? billing.priceGroup : 'bands'
    ];
  }

  private pricesOf(billing: TenantBilling): UnitPrices {
    return Object.fromEntries(
      PRICE_FIELDS.map((f) => [f, billing[f]]),
    ) as unknown as UnitPrices;
  }

  private async namesOf(invoices: TenantInvoice[]) {
    const ids = invoices.map((i) => i.paidById).filter((id) => id !== null);
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, firstName: true, lastName: true },
    });
    return new Map(
      users.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]),
    );
  }

  private invoiceView(i: TenantInvoice, names?: Map<string, string>) {
    return {
      id: i.id,
      number: i.number,
      type: i.type satisfies TenantInvoiceType,
      status: i.status satisfies TenantInvoiceStatus,
      amount: i.amount,
      cycle: i.cycle,
      previousBlocks: i.previousBlocks,
      blocks: i.blocks,
      branches: i.branches,
      periodStart: fromDbDate(i.periodStart),
      lastDay: addDays(fromDbDate(i.periodEnd), -1),
      daysLeft: i.daysLeft,
      daysInPeriod: i.daysInPeriod,
      createdAt: i.createdAt,
      paidAt: i.paidAt,
      paymentMethod: i.paymentMethod,
      paymentRef: i.paymentRef,
      /** Its public pay page: /pay/<payToken>. */
      payToken: i.payToken,
      ...(names && {
        paymentLink: i.paymentLink,
        paidBy: i.paidById ? (names.get(i.paidById) ?? null) : null,
      }),
    };
  }
}
