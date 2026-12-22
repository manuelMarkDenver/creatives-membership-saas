import { createHash } from 'crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { PayThirteenthPayment, Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { Db, payPlace, PayPerson, readPeople, todayInManila } from './pay-hours';
import type { PayLine } from './pay-line';
import { holdForLocking } from './pay-lock';
import { addDays, lastDayOf, monthsIn, Period, periodOf, PeriodSetting, without } from './pay-periods';
import { PayService, type RecordDetail, takenRecords } from './pay.service';
import { dayRange } from './pay-text';
import { basicInYear, type BasicLine } from './pay-basic';
import { splitOf } from './pay-salary';
import {
  EarnedPart,
  isInYear,
  LineDetail,
  PaymentDetail,
  PaymentView,
  PersonInput,
  ThirteenthPerson,
  thirteenthOf,
} from './pay-thirteenth';
import { thirteenthMonth } from './thirteenth-month';

export interface ThirteenthView {
  year: number;
  /** Newest first. */
  years: number[];
  today: string;
  placeName: string;
  people: (ThirteenthPerson & {
    /** Basic pay in periods that aren't locked yet, as it looks now. Not in anything else here. */
    notLockedCentavos: number;
    /** The 13th month with that in it. Null when there is nothing to add, or it isn't known. */
    estimateCentavos: number | null;
  })[];
  totals: { basicCentavos: number; thirteenthCentavos: number; paidCentavos: number; nowCentavos: number; missing: number };
  /** Pay periods of the year up to now that aren't locked. */
  notLocked: Period[];
  payments: PaymentView[];
  notices: string[];
  notIncluded: string;
  fingerprint: string;
}

/** One locked payment: the numbers as they were. */
export interface ThirteenthPaymentView extends PaymentView {
  placeName: string;
  notIncluded: string;
  lines: ThirteenthPerson[];
}

/** Under the numbers and on every slip. */
export const NO_TAX = 'No tax is worked out or taken here.';
const TAX_LATER = 'No tax is taken here. What goes over the yearly tax-free limit is counted on the last payday of the year.';

const CHANGED = 'The numbers changed since you opened this page. Check them again.';
const paymentView = (p: PayThirteenthPayment & { lines: { centavos: number }[] }): PaymentView => ({
  id: p.id,
  year: p.year,
  number: p.number,
  paidOn: p.paidOn,
  status: p.status,
  lockedAt: p.lockedAt.toISOString(),
  lockedBy: p.lockedByName,
  reopenedAt: p.reopenedAt?.toISOString() ?? null,
  reopenedBy: p.reopenedByName,
  reopenReason: p.reopenReason,
  people: p.lines.length,
  totalCentavos: p.lines.reduce((n, l) => n + l.centavos, 0),
});

/** The 13th month of a place: what is owed for a year, and the payments of it. Never logs names or amounts. */
@Injectable()
export class PayThirteenthService {
  constructor(
    private prisma: PrismaService,
    private pay: PayService,
  ) {}

  private async assertOn(tenantId: string) {
    const [{ isOn }, setting] = await Promise.all([
      payPlace(this.prisma, tenantId),
      this.prisma.paySettings.findUnique({ where: { tenantId }, select: { thirteenthMonth: true } }),
    ]);
    if (!isOn) throw new NotFoundException('Staff pay is not on for this place');
    if (!setting?.thirteenthMonth) throw new NotFoundException('The 13th month is switched off. Switch it on in the Staff pay settings.');
  }

  /** Off keeps everything that was typed and locked. */
  async switch(tenantId: string, isOn: boolean) {
    if (!(await payPlace(this.prisma, tenantId)).isOn) throw new NotFoundException('Staff pay is not on for this place');
    await this.prisma.paySettings.upsert({
      where: { tenantId },
      create: { tenantId, thirteenthMonth: isOn },
      update: { thirteenthMonth: isOn },
    });
    return { isOn };
  }

  async view(tenantId: string, year: number): Promise<ThirteenthView> {
    await this.assertOn(tenantId);
    const [now, open] = await Promise.all([this.compute(this.prisma, tenantId, year), this.notLocked(tenantId, year)]);
    const today = todayInManila();
    const setting = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } });
    const people = now.people.map((p) => {
      const parts = open.of.get(p.memberId) ?? [];
      const all = [...p.earned.map((e) => ({ ...e, isLocked: true })), ...parts.map((e) => ({ ...e, isLocked: false }))];
      const estimate = parts.length
        ? thirteenthMonth({
            year, today, startsOn: p.startsOn, endsOn: p.endsOn, earned: all, earlierCentavos: p.earlier ? p.earlier.centavos : 0, paidCentavos: p.paidCentavos,
          }).centavos
        : null;
      return { ...p, notLockedCentavos: parts.reduce((n, e) => n + (e.basicCentavos ?? 0), 0), estimateCentavos: estimate };
    });
    const sum = (of: (p: ThirteenthPerson) => number | null) => people.reduce((n, p) => n + (of(p) ?? 0), 0);
    return {
      year,
      years: now.years,
      today,
      placeName: setting?.name ?? '',
      people,
      totals: {
        basicCentavos: sum((p) => p.basicCentavos),
        thirteenthCentavos: sum((p) => p.thirteenthCentavos),
        paidCentavos: sum((p) => p.paidCentavos),
        nowCentavos: sum((p) => p.now.centavos),
        missing: people.filter((p) => p.now.centavos === null).length,
      },
      notLocked: open.periods,
      payments: now.payments,
      notices: this.notices(now, open.periods),
      notIncluded: await this.notIncluded(tenantId),
      fingerprint: now.fingerprint,
    };
  }

  /** What a slip leaves out. */
  private async notIncluded(tenantId: string): Promise<string> {
    const setting = await this.prisma.paySettings.findUnique({ where: { tenantId }, select: { withholdingTax: true } });
    return setting?.withholdingTax ? TAX_LATER : NO_TAX;
  }

  private notices({ hasLocked, reopened, people }: Computed, open: Period[]): string[] {
    const unknown = people.filter((p) => p.now.centavos === null).length;
    return [
      ...(hasLocked ? [] : ['No pay period is locked yet. Basic pay counts from the first one you lock.']),
      ...(reopened.length ? [`${reopened.map((r) => dayRange(r.from, r.to)).join(', ')} is reopened, so it doesn't count until you lock it again.`] : []),
      ...(open.length && hasLocked ? [`Not locked yet, so not in the amounts: ${open.map((p) => dayRange(p.from, p.to)).join(', ')}.`] : []),
      ...(unknown ? [`Not known yet for ${unknown} ${unknown === 1 ? 'person' : 'people'}. They are not in this payment until you type what is missing.`] : []),
    ];
  }

  /** Everything that gets locked, read through one connection, so locking can do it again inside its transaction. */
  private async compute(db: Db, tenantId: string, year: number): Promise<Computed> {
    const records = await db.payRecord.findMany({
      where: { tenantId },
      select: { id: true, from: true, to: true, status: true, detail: true },
      orderBy: [{ from: 'desc' }, { version: 'desc' }],
    });
    const taken = takenRecords(records);
    const partOfBasic = await this.partOfBasic(db, tenantId);
    const counted = taken.filter((r) => r.status === 'APPROVED' && isInYear(r, year)).sort((a, b) => a.from.localeCompare(b.from));
    const [inThem, lines, staff, earlier, amounts, payments, years] = await Promise.all([
      db.payRecordLine.findMany({ where: { recordId: { in: taken.map((r) => r.id) } }, select: { recordId: true, memberId: true } }),
      db.payRecordLine.findMany({
        where: { recordId: { in: counted.map((r) => r.id) } },
        select: { recordId: true, memberId: true, name: true, grossCentavos: true, daysWithoutRate: true, rates: true, days: true, detail: true },
      }),
      readPeople(db, tenantId, { from: `${year}-01-01`, to: `${year}-12-31` }),
      db.payThirteenthEarlier.findMany({ where: { tenantId, year } }),
      db.payThirteenthAmount.findMany({ where: { tenantId, year } }),
      db.payThirteenthPayment.findMany({ where: { tenantId, year }, include: { lines: { select: { memberId: true, centavos: true } } }, orderBy: { number: 'desc' } }),
      db.payThirteenthPayment.findMany({ where: { tenantId }, distinct: ['year'], select: { year: true } }),
    ]);
    const has = new Set(inThem.map((l) => `${l.recordId}|${l.memberId}`));
    const partsOf = new Map<string, EarnedPart[]>();
    const everyone = new Map<string, PayPerson>();
    for (const { id, from, to, detail } of counted)
      for (const l of lines.filter((x) => x.recordId === id)) {
        const line: BasicLine = {
          ...((l.detail as unknown as Partial<PayLine> | null) ?? {}),
          grossCentavos: l.grossCentavos, daysWithoutRate: l.daysWithoutRate,
          rates: l.rates as unknown as BasicLine['rates'], days: l.days as unknown as BasicLine['days'],
        };
        const splits = (detail as unknown as RecordDetail | null)?.splits;
        const part = basicInYear(line, { from, to }, year, (month) => splits?.[month] ?? 'DAYS', partOfBasic)!;
        partsOf.set(l.memberId, [...(partsOf.get(l.memberId) ?? []), part]);
        // Whoever was in a locked period stays in the year, also when their account is gone
        everyone.set(l.memberId, {
          memberId: l.memberId, name: l.name, nickname: null, employeeCode: line.employeeCode ?? null,
          startsOn: line.startsOn ?? null, endsOn: line.endsOn ?? null, isRemoved: false, flexible: line.flexible ?? false,
        });
      }
    // Taken off the list and never in a locked period: often someone added by mistake
    for (const p of staff) if (!p.isRemoved || everyone.has(p.memberId)) everyone.set(p.memberId, p);

    const typed = (a: { typedByName: string; typedAt: Date }) => ({ by: a.typedByName, at: a.typedAt.toISOString() });
    const people = [...everyone.values()]
      .map((person) => {
        const { memberId } = person;
        const before = earlier.find((e) => e.memberId === memberId);
        const amount = amounts.find((a) => a.memberId === memberId);
        const input: PersonInput = {
          year,
          today: todayInManila(),
          person,
          taken: taken.map((t) => ({ from: t.from, to: t.to, has: has.has(`${t.id}|${memberId}`) })),
          locked: partsOf.get(memberId) ?? [],
          typedEarlier: before ? { centavos: before.centavos, before: before.before, typed: typed(before) } : null,
          paidCentavos: payments
            .filter((p) => p.status === 'APPROVED')
            .flatMap((p) => p.lines)
            .filter((l) => l.memberId === memberId)
            .reduce((n, l) => n + l.centavos, 0),
          typedNow: amount ? { centavos: amount.centavos, typed: typed(amount) } : null,
        };
        return { person: thirteenthOf(input), isPaidHere: isPaidHere(input) };
      })
      .filter((p) => p.isPaidHere)
      .map((p) => p.person)
      .sort((a, b) => a.name.localeCompare(b.name) || a.memberId.localeCompare(b.memberId));
    const views = payments.map(paymentView);
    return {
      people,
      payments: views,
      hasLocked: taken.length > 0,
      reopened: taken.filter((r) => r.status === 'REOPENED' && isInYear(r, year)).map(({ from, to }) => ({ from, to })),
      years: [...new Set([Number(todayInManila().slice(0, 4)), year, ...taken.flatMap((t) => [t.from, t.to]).map((d) => Number(d.slice(0, 4))), ...years.map((y) => y.year)])].sort((a, b) => b - a),
      fingerprint: createHash('sha256').update(JSON.stringify([year, people, views])).digest('hex'),
    };
  }

  /** Basic pay as it looks now in the periods of the year that began and aren't locked, from the first one ever locked on. */
  private async notLocked(tenantId: string, year: number): Promise<{ periods: Period[]; of: Map<string, EarnedPart[]> }> {
    const [records, setting, partOfBasic] = await Promise.all([
      this.prisma.payRecord.findMany({
        where: { tenantId }, select: { id: true, from: true, to: true, status: true }, orderBy: [{ from: 'desc' }, { version: 'desc' }],
      }),
      this.pay.setting(tenantId),
      this.partOfBasic(this.prisma, tenantId),
    ]);
    const taken = takenRecords(records);
    const of = new Map<string, EarnedPart[]>();
    if (!taken.length) return { periods: [], of };
    const firstDay = taken.map((t) => t.from).sort()[0];
    const start = firstDay > `${year}-01-01` ? firstDay : `${year}-01-01`;
    const today = todayInManila();
    const end = today < `${year}-12-31` ? today : `${year}-12-31`;
    const locked = taken.filter((t) => t.status === 'APPROVED');
    const periods = openPeriods(setting, start, end)
      .flatMap((p) => without(p, locked))
      .filter((p) => isInYear(p, year) && p.from <= today);
    for (const { from, to } of periods)
      for (const line of (await this.pay.period(tenantId, { from, to })).people) {
        const part = basicInYear(line, { from, to }, year, () => splitOf(setting), partOfBasic);
        if (part) of.set(line.memberId, [...(of.get(line.memberId) ?? []), part]);
      }
    return { periods, of };
  }

  /** Additions the place counts as basic pay. The law leaves them out unless it does. */
  private async partOfBasic(db: Db, tenantId: string): Promise<Set<string>> {
    return new Set((await db.payBenefit.findMany({ where: { tenantId, direction: 'ADD', partOfBasic: true }, select: { id: true } })).map((b) => b.id));
  }

  // ── Typing ──

  /** Basic pay earned in the year before their first pay period here. Null takes it back. */
  async saveEarlier(userId: string, tenantId: string, { year, memberId, centavos }: { year: number; memberId: string; centavos: number | null }) {
    await this.assertOn(tenantId);
    return this.typing(userId, tenantId, year, memberId, async (tx, person, by) => {
      const key = { tenantId, year, memberId };
      if (centavos === null) {
        await tx.payThirteenthEarlier.deleteMany({ where: key });
        return;
      }
      if (!person.earlier) throw new ConflictException('Nothing is missing before their first pay period here');
      const data = { centavos, before: person.earlier.before, ...by };
      await tx.payThirteenthEarlier.upsert({ where: { tenantId_year_memberId: key }, create: { ...key, ...data }, update: data });
    });
  }

  /** For the payment being prepared. Null = back to the calculated amount. */
  async saveAmount(userId: string, tenantId: string, { year, memberId, centavos }: { year: number; memberId: string; centavos: number | null }) {
    await this.assertOn(tenantId);
    return this.typing(userId, tenantId, year, memberId, async (tx, _, by) => {
      const key = { tenantId, year, memberId };
      if (centavos === null) await tx.payThirteenthAmount.deleteMany({ where: key });
      else await tx.payThirteenthAmount.upsert({ where: { tenantId_year_memberId: key }, create: { ...key, centavos, ...by }, update: { centavos, ...by } });
    });
  }

  /** Not while a payment is being locked: that takes the typed amounts with it. */
  private async typing(
    userId: string,
    tenantId: string,
    year: number,
    memberId: string,
    save: (tx: Prisma.TransactionClient, person: ThirteenthPerson, by: { typedById: string; typedByName: string; typedAt: Date }) => Promise<void>,
  ) {
    const typedByName = await this.pay.nameOf(userId);
    await this.prisma.$transaction(
      async (tx) => {
        await holdForLocking(tx, tenantId);
        const person = (await this.compute(tx, tenantId, year)).people.find((p) => p.memberId === memberId);
        if (!person) throw new NotFoundException('Person not found');
        await save(tx, person, { typedById: userId, typedByName, typedAt: new Date() });
      },
      { timeout: 20_000 },
    );
    return { saved: true };
  }

  // ── Payments ──

  /** Everyone with an amount above zero. The rest stays to pay. */
  async lock(userId: string, tenantId: string, { year, paidOn, fingerprint }: { year: number; paidOn: string; fingerprint: string }): Promise<ThirteenthPaymentView> {
    await this.assertOn(tenantId);
    if (paidOn < `${year}-01-01` || paidOn > `${year + 1}-12-31`)
      throw new BadRequestException(`The 13th month of ${year} is paid in ${year}, or in the year after it`);
    const [lockedByName, notIncluded, place] = await Promise.all([
      this.pay.nameOf(userId),
      this.notIncluded(tenantId),
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
    ]);
    const id = await this.prisma.$transaction(
      async (tx) => {
        await holdForLocking(tx, tenantId);
        const now = await this.compute(tx, tenantId, year);
        if (now.fingerprint !== fingerprint) throw new ConflictException(CHANGED);
        const paid = now.people.filter((p) => (p.now.centavos ?? 0) > 0);
        if (!paid.length) throw new ConflictException('Nobody has an amount to pay');
        const detail: PaymentDetail = { placeName: place?.name ?? '', notIncluded };
        const payment = await tx.payThirteenthPayment.create({
          data: {
            tenantId, year, paidOn, number: (now.payments[0]?.number ?? 0) + 1, lockedById: userId, lockedByName,
            detail: detail as unknown as Prisma.InputJsonObject,
            lines: {
              createMany: {
                data: paid.map(({ memberId, name, employeeCode, ...rest }) => ({
                  memberId, name, employeeCode, centavos: rest.now.centavos!, detail: rest as unknown as Prisma.InputJsonObject,
                })),
              },
            },
          },
          select: { id: true },
        });
        // They are in the payment now. The next one starts with what is left
        await tx.payThirteenthAmount.deleteMany({ where: { tenantId, year } });
        return payment.id;
      },
      { timeout: 20_000 },
    );
    return this.payment(tenantId, id);
  }

  async payment(tenantId: string, id: string): Promise<ThirteenthPaymentView> {
    await this.assertOn(tenantId);
    const payment = await this.prisma.payThirteenthPayment.findFirst({ where: { id, tenantId }, include: { lines: { orderBy: [{ name: 'asc' }, { memberId: 'asc' }] } } });
    if (!payment) throw new NotFoundException('Payment not found');
    const { placeName, notIncluded } = payment.detail as unknown as PaymentDetail;
    return {
      ...paymentView(payment),
      placeName,
      notIncluded,
      lines: payment.lines.map(({ memberId, name, employeeCode, detail }) => ({ memberId, name, employeeCode, ...(detail as unknown as LineDetail) })),
    };
  }

  /** It no longer counts as paid. Its typed amounts come back, so it can be put right and locked again. */
  async reopen(userId: string, tenantId: string, id: string, reason: string) {
    await this.assertOn(tenantId);
    const payment = await this.payment(tenantId, id);
    const { year } = payment;
    const reopenedByName = await this.pay.nameOf(userId);
    await this.prisma.$transaction(
      async (tx) => {
        await holdForLocking(tx, tenantId);
        const { count } = await tx.payThirteenthPayment.updateMany({
          where: { id, tenantId, status: 'APPROVED' },
          data: { status: 'REOPENED', reopenedAt: new Date(), reopenedById: userId, reopenedByName, reopenReason: reason },
        });
        if (!count) throw new ConflictException('This payment is already reopened');
        await tx.payThirteenthAmount.createMany({
          data: payment.lines.flatMap(({ memberId, now: { centavos, typed } }) =>
            typed && centavos !== null
              ? [{ tenantId, year, memberId, centavos, typedById: userId, typedByName: typed.by, typedAt: new Date(typed.at) }]
              : [],
          ),
          // Typed again since: that one stays
          skipDuplicates: true,
        });
      },
      { timeout: 20_000 },
    );
    return this.view(tenantId, year);
  }
}

interface Computed {
  people: ThirteenthPerson[];
  payments: PaymentView[];
  /** Any pay period was ever locked. */
  hasLocked: boolean;
  reopened: Period[];
  years: number[];
  fingerprint: string;
}

/** On the list without pay, in every period: the boss, someone paid elsewhere. */
const isPaidHere = ({ locked, typedEarlier, paidCentavos, typedNow }: PersonInput) =>
  !locked.length || !!typedEarlier || !!typedNow || paidCentavos > 0 || locked.some((l) => l.basicCentavos !== 0);

/** The place's periods from a day to a day. Own dates have none, so those go by the month. */
function openPeriods(setting: PeriodSetting, start: string, end: string): Period[] {
  if (start > end) return [];
  if (setting.schedule === 'OWN_DATES')
    return monthsIn({ from: start, to: end }).map((m) => ({
      from: start > `${m}-01` ? start : `${m}-01`,
      to: end < lastDayOf(m) ? end : lastDayOf(m),
    }));
  const periods: Period[] = [];
  for (let p = periodOf(setting, start); p && p.from <= end; p = periodOf(setting, addDays(p.to, 1))) periods.push(p);
  return periods;
}
