import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, TenantInvoiceCheckout } from '@prisma/client';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { fromDbDate, manilaDay } from '../billing-rules';
import { BillingService } from '../billing.service';
import { lastDayOf, payUrl, whatForText } from '../invoice-text';
import type {
  CheckoutState,
  IncomingWebhook,
  PaymentProvider,
  ReportedPayment,
} from './payment-provider';
import { ProviderRegistry } from './provider-registry';

/** A checkout still being made after this long was given up on: nobody ever got its address. */
const MAKING_MS = 30 * 1000;
const WAIT_STEP_MS = 500;

const isTaken = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

/**
 * Getting an invoice paid: the public pay page, the provider's checkout behind its button, pasted
 * links, and payments a provider reports. An invoice only ever becomes paid through
 * BillingService.markInvoicePaid.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private prisma: PrismaService,
    private billing: BillingService,
    private registry: ProviderRegistry,
  ) {}

  // --------------------------------------------------------- the pay page

  /** Everything the public page shows. Anyone with the address sees this, so nothing private. */
  async publicView(payToken: string) {
    const invoice = await this.byToken(payToken);
    const unpaid = invoice.status === 'PENDING';
    return {
      placeName: invoice.tenant.name,
      number: invoice.number,
      status: invoice.status,
      whatFor: whatForText(invoice),
      periodStart: fromDbDate(invoice.periodStart),
      lastDay: lastDayOf(invoice),
      amount: invoice.amount,
      currency: invoice.currency,
      paidOn: invoice.paidAt ? manilaDay(invoice.paidAt) : null,
      canPayOnline:
        unpaid &&
        (invoice.paymentLink !== null ||
          this.registry.forCountry(invoice.tenant.country) !== null),
      howToPay: unpaid ? await this.howToPay() : '',
    };
  }

  /**
   * Where the Pay button goes: the pasted link, else the provider's checkout. The same checkout is
   * used again while it can be paid; a new one is made when it can't.
   */
  async payAddress(payToken: string): Promise<{ url: string }> {
    const invoice = await this.byToken(payToken);
    if (invoice.status === 'PAID') {
      throw new ConflictException('This invoice is already paid.');
    }
    if (invoice.status === 'CANCELLED') {
      throw new ConflictException('This invoice was cancelled.');
    }
    if (invoice.paymentLink) return { url: invoice.paymentLink };
    const provider = this.registry.forCountry(invoice.tenant.country);
    if (!provider) {
      throw new ConflictException('Online payment is not available.');
    }

    // Someone may press the button twice, or on two phones: the second waits for the first.
    for (let waited = 0; waited <= MAKING_MS / 2; waited += WAIT_STEP_MS) {
      const current = await this.prisma.tenantInvoiceCheckout.findUnique({
        where: { activeFor: invoice.id },
      });
      if (!current || !(await this.stillBeingMade(current))) {
        const url = current && (await this.reuse(current, provider));
        if (url) return { url };
        const made = await this.makeCheckout(invoice, provider);
        if (made) return { url: made };
      }
      await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS));
    }
    throw new ConflictException('Please try again in a minute.');
  }

  private async byToken(payToken: string) {
    const invoice = /^[0-9a-f]{64}$/.test(payToken)
      ? await this.prisma.tenantInvoice.findUnique({
          where: { payToken },
          include: { tenant: { select: { name: true, country: true } } },
        })
      : null;
    if (!invoice) throw new NotFoundException('Page not found');
    return invoice;
  }

  private async stillBeingMade(checkout: TenantInvoiceCheckout) {
    if (checkout.status !== 'CREATING') return false;
    if (Date.now() - checkout.createdAt.getTime() < MAKING_MS) return true;
    await this.retire(checkout, 'CLOSED');
    return false;
  }

  /** The address of a checkout that can still be paid. Null: it is over, make a new one. */
  private async reuse(
    checkout: TenantInvoiceCheckout,
    provider: PaymentProvider,
  ): Promise<string | null> {
    if (checkout.status !== 'OPEN' || !checkout.externalId || !checkout.url) {
      return null;
    }
    let state: CheckoutState;
    try {
      state =
        checkout.provider === provider.key
          ? await provider.checkoutState(checkout.externalId)
          : await this.close(checkout);
    } catch (error) {
      // Can't ask right now. It was fine before, and a second one could be paid twice.
      this.logger.warn(`Checkout ${checkout.id}: ${String(error)}`);
      return checkout.url;
    }
    if (state === 'paid') {
      throw new ConflictException(
        'Your payment is in. This page will say so in a few minutes.',
      );
    }
    if (state === 'closed') {
      await this.retire(checkout, 'CLOSED');
      return null;
    }
    return checkout.url;
  }

  /** Null: another request got there first. */
  private async makeCheckout(
    invoice: Awaited<ReturnType<PaymentsService['byToken']>>,
    provider: PaymentProvider,
  ): Promise<string | null> {
    let checkout: TenantInvoiceCheckout;
    try {
      checkout = await this.prisma.$transaction(async (tx) => {
        // The same lock as every billing change: the invoice can't be cancelled or paid meanwhile.
        await tx.$queryRaw`SELECT "id" FROM "TenantBilling" WHERE "id" = ${invoice.billingId} FOR UPDATE`;
        await this.assertPayableHere(tx, invoice.id);
        return tx.tenantInvoiceCheckout.create({
          data: {
            invoiceId: invoice.id,
            provider: provider.key,
            activeFor: invoice.id,
          },
        });
      });
    } catch (error) {
      if (isTaken(error)) return null;
      throw error;
    }

    const page = payUrl(invoice.payToken);
    let externalId: string;
    let url: string;
    try {
      ({ externalId, url } = await provider.createCheckout({
        invoiceId: invoice.id,
        reference: `TAP1K-${invoice.number}-${invoice.id.slice(0, 8)}`,
        title: `Tap1k invoice #${invoice.number}: ${whatForText(invoice)}`,
        amountMinor: invoice.amount * 100,
        currency: invoice.currency,
        successUrl: `${page}?back=1`,
        cancelUrl: page,
      }));
    } catch (error) {
      this.logger.error(`Invoice ${invoice.id}: ${String(error)}`);
      await this.retire(checkout, 'CLOSED');
      throw new BadGatewayException(
        'Online payment is not working right now. Please try again later.',
      );
    }
    const open = await this.prisma.tenantInvoiceCheckout.update({
      where: { id: checkout.id },
      data: { externalId, url, status: 'OPEN' },
    });
    // It took a moment to make. If the invoice changed meanwhile, nobody should pay this one.
    try {
      await this.assertPayableHere(this.prisma, invoice.id);
    } catch (error) {
      await this.close(open).catch(() => undefined);
      throw error;
    }
    return url;
  }

  private async assertPayableHere(db: Prisma.TransactionClient, id: string) {
    const { status, paymentLink } = await db.tenantInvoice.findUniqueOrThrow({
      where: { id },
      select: { status: true, paymentLink: true },
    });
    if (status !== 'PENDING' || paymentLink) {
      throw new ConflictException('This invoice changed. Reload the page.');
    }
  }

  // ----------------------------------------------------- closing checkouts

  /** Asks the provider to close it. The row follows what the provider says. */
  private async close(checkout: TenantInvoiceCheckout): Promise<CheckoutState> {
    const provider = this.registry.byKey(checkout.provider);
    if (!provider?.isConfigured() || !checkout.externalId) {
      throw new Error(`${checkout.provider} is not set up`);
    }
    const state = await provider.closeCheckout(checkout.externalId);
    if (state === 'closed') await this.retire(checkout, 'CLOSED');
    return state;
  }

  private retire(checkout: { id: string }, status: 'CLOSED' | 'PAID') {
    return this.prisma.tenantInvoiceCheckout.update({
      where: { id: checkout.id },
      data: { status, activeFor: null },
    });
  }

  /** The invoice's checkout can't be paid after this, or the change is refused. */
  private async closeBefore(invoiceId: string, mustClose: boolean) {
    const checkout = await this.prisma.tenantInvoiceCheckout.findUnique({
      where: { activeFor: invoiceId },
    });
    if (checkout?.status !== 'OPEN') return;
    let state: CheckoutState;
    try {
      state = await this.close(checkout);
    } catch (error) {
      this.logger.warn(`Checkout ${checkout.id}: ${String(error)}`);
      if (mustClose) {
        throw new BadGatewayException(
          'Could not close the online payment page. Please try again.',
        );
      }
      return; // closeLeftovers tries again.
    }
    if (state !== 'closed') {
      throw new ConflictException(
        'A payment for this invoice is coming in. Wait a few minutes and reload.',
      );
    }
  }

  /** Checkouts of invoices that are paid, cancelled or got a pasted link, still open somehow. */
  async closeLeftovers(): Promise<void> {
    if (!this.registry.anyConfigured()) return;
    const left = await this.prisma.tenantInvoiceCheckout.findMany({
      where: {
        status: 'OPEN',
        OR: [
          { invoice: { status: { not: 'PENDING' } } },
          { invoice: { paymentLink: { not: null } } },
        ],
      },
      take: 50,
    });
    for (const checkout of left) {
      await this.close(checkout).catch((error) =>
        this.logger.warn(`Checkout ${checkout.id}: ${String(error)}`),
      );
    }
  }

  // -------------------------------------------- what people do by hand

  /** Cancels, but not while money is on its way. */
  async cancelInvoice(tenantId: string, invoiceId: string, userId: string) {
    const mine = await this.prisma.tenantInvoice.count({
      where: { id: invoiceId, tenantId, status: 'PENDING' },
    });
    if (mine) await this.closeBefore(invoiceId, false);
    return this.billing.cancelInvoice(tenantId, invoiceId, userId);
  }

  async markPaidByHand(
    invoiceId: string,
    payment: { method: string; reference?: string; paidById: string },
  ) {
    const result = await this.billing.markInvoicePaid(invoiceId, payment);
    void this.closeLeftovers().catch(() => undefined);
    return result;
  }

  /** A link made by hand (in PayMongo's dashboard, say). Null takes it away. */
  async setPaymentLink(
    invoiceId: string,
    link: string | null,
    adminId: string,
  ) {
    const url = link === null ? null : checkLink(link);
    if (url) await this.closeBefore(invoiceId, true);
    const { count } = await this.prisma.tenantInvoice.updateMany({
      where: { id: invoiceId, status: 'PENDING' },
      data: { paymentLink: url },
    });
    if (!count) {
      throw new ConflictException('Only an unpaid invoice can have a link.');
    }
    this.logger.log(
      `Payment link of invoice ${invoiceId} ${url ? 'set' : 'removed'} by ${adminId}`,
    );
    return { paymentLink: url };
  }

  async howToPay(): Promise<string> {
    const settings = await this.prisma.systemSettings.findUnique({
      where: { id: 'system' },
      select: { billingHowToPay: true },
    });
    return settings?.billingHowToPay ?? '';
  }

  async setHowToPay(text: string, adminId: string) {
    const billingHowToPay = text.trim() || null;
    await this.prisma.systemSettings.upsert({
      where: { id: 'system' },
      update: { billingHowToPay, updatedBy: adminId },
      create: { id: 'system', billingHowToPay, updatedBy: adminId },
    });
    this.logger.log(`"How to pay" changed by ${adminId}`);
    return { text: billingHowToPay ?? '' };
  }

  // ----------------------------------------- payments a provider reports

  /** Throws WebhookRefused when the message can't be trusted. */
  async webhook(providerKey: string, message: IncomingWebhook) {
    const provider = this.registry.byKey(providerKey);
    if (!provider) throw new NotFoundException('Unknown provider');
    const payment = provider.readWebhook(message);
    if (payment) await this.takePayment(provider.key, payment);
  }

  /**
   * Pays the invoice if everything matches. Anything else is money we have but can't place: it is
   * kept for a super admin and never applied. Safe to run again, or twice at once.
   */
  private async takePayment(provider: string, payment: ReportedPayment) {
    const checkout = await this.prisma.tenantInvoiceCheckout.findUnique({
      where: {
        provider_externalId: { provider, externalId: payment.checkoutId },
      },
    });
    if (!checkout && !payment.ours) return; // Another product's payment.
    const invoice = await this.prisma.tenantInvoice.findUnique({
      where: { id: checkout?.invoiceId ?? payment.invoiceId ?? '' },
    });
    const key = { provider, externalId: payment.paymentId };
    await this.prisma.providerPayment.createMany({
      data: [
        {
          ...key,
          checkoutId: payment.checkoutId,
          invoiceId: invoice?.id ?? payment.invoiceId,
          tenantId: invoice?.tenantId,
          amountMinor: payment.amountMinor,
          currency: payment.currency,
          method: payment.method,
        },
      ],
      skipDuplicates: true,
    });
    const record = await this.prisma.providerPayment.findUniqueOrThrow({
      where: { provider_externalId: key },
    });
    if (record.outcome !== 'RECEIVED') return; // Told before, and dealt with.

    const problem = await this.apply(invoice, payment);
    await this.prisma.providerPayment.updateMany({
      where: { id: record.id, outcome: 'RECEIVED' },
      data: { outcome: problem ? 'PROBLEM' : 'APPLIED', problem },
    });
    if (checkout) await this.retire(checkout, 'PAID');
    if (problem) {
      this.logger.error(
        `${provider} payment ${payment.paymentId} not applied: ${problem}`,
      );
    }
  }

  /** What is wrong with it, or null when the invoice is paid with this payment. */
  private async apply(
    invoice: { id: string; amount: number; currency: string } | null,
    payment: ReportedPayment,
  ): Promise<string | null> {
    if (!invoice) return 'The invoice was not found';
    if (payment.invoiceId && payment.invoiceId !== invoice.id) {
      return 'It names another invoice';
    }
    if (payment.currency !== invoice.currency) {
      return `Paid in ${payment.currency}, the invoice is in ${invoice.currency}`;
    }
    if (payment.amountMinor !== invoice.amount * 100) {
      return 'The amount is not the invoice amount';
    }
    try {
      const { alreadyPaid, invoice: paid } = await this.billing.markInvoicePaid(
        invoice.id,
        { method: payment.method, reference: payment.paymentId },
      );
      return alreadyPaid && paid.paymentRef !== payment.paymentId
        ? 'The invoice was already paid'
        : null;
    } catch (error) {
      if (error instanceof ConflictException) {
        return 'The invoice was cancelled';
      }
      throw error; // Our own trouble: the provider sends it again.
    }
  }

  /** Money that came in but was not applied, until a super admin says it is dealt with. */
  async problems() {
    const rows = await this.prisma.providerPayment.findMany({
      where: { outcome: 'PROBLEM', resolvedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const [tenants, invoices] = await Promise.all([
      this.prisma.tenant.findMany({
        where: { id: { in: rows.flatMap((r) => r.tenantId ?? []) } },
        select: { id: true, name: true },
      }),
      this.prisma.tenantInvoice.findMany({
        where: { id: { in: rows.flatMap((r) => r.invoiceId ?? []) } },
        select: { id: true, number: true, amount: true },
      }),
    ]);
    return rows.map((r) => {
      const invoice = invoices.find((i) => i.id === r.invoiceId);
      return {
        id: r.id,
        provider: r.provider,
        reference: r.externalId,
        amount: r.amountMinor / 100,
        currency: r.currency,
        method: r.method,
        problem: r.problem,
        createdAt: r.createdAt,
        tenantId: r.tenantId,
        placeName: tenants.find((t) => t.id === r.tenantId)?.name ?? null,
        invoiceNumber: invoice?.number ?? null,
        invoiceAmount: invoice?.amount ?? null,
      };
    });
  }

  async resolveProblem(id: string, adminId: string) {
    const { count } = await this.prisma.providerPayment.updateMany({
      where: { id, outcome: 'PROBLEM', resolvedAt: null },
      data: { resolvedAt: new Date(), resolvedById: adminId },
    });
    if (!count) throw new NotFoundException('Payment not found');
    return { ok: true };
  }
}

/** Only https, and no name:password@ that makes one site look like another. */
function checkLink(text: string): string {
  let url: URL | null = null;
  try {
    url = new URL(text.trim());
  } catch {
    // refused below
  }
  if (url?.protocol !== 'https:' || url.username || url.password) {
    throw new BadRequestException(
      'Paste the whole link. It starts with https://',
    );
  }
  return url.href;
}
