import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { holidaysBetween } from '../work-days/holidays';
import type { PayItem } from './pay-benefits';
import { Db, PayPerson, payPlace, readPeople, todayInManila } from './pay-hours';
import { holdForLocking } from './pay-lock';
import { addDays, dayNumber, type Period, periodOf, type PeriodSetting } from './pay-periods';
import { TAX, type TaxDetail, type TaxedPeriod, type TaxPerson, type TaxPlace, type TaxUnit } from './pay-tax';
import type { TaxPersonDto } from './pay.dto';
import { deMinimisOn, taxRuleOn } from './tax-tables';
import type { TaxSchedule } from './withholding-tax';

/** An answer without a day counts for all time before it. */
export const FIRST_DAY = '2000-01-01';
/** A period can be paid until this many days after it. */
const LATEST_PAYDAY = 62;

export interface TaxOfPeriod {
  place: TaxPlace;
  of: Map<string, TaxPerson>;
  notices: string[];
  /** The same again = nothing it goes by has changed. */
  digest: string;
}

const UNIT: Record<PeriodSetting['schedule'], { schedule: TaxSchedule; unit: TaxUnit; units: number }> = {
  MONTHLY: { schedule: 'MONTHLY', unit: 'MONTH', units: 1 },
  TWICE_A_MONTH: { schedule: 'TWICE_A_MONTH', unit: 'HALF', units: 1 },
  WEEKLY: { schedule: 'WEEKLY', unit: 'WEEK', units: 1 },
  TWO_WEEKS: { schedule: 'TWO_WEEKS', unit: 'WEEK', units: 2 },
  OWN_DATES: { schedule: 'OWN_DATES', unit: 'DAY', units: 0 },
};

const yearOf = (day: string) => Number(day.slice(0, 4));

/** What a place and its people answered for the withholding tax, and what the tax of a period goes by. Never logs names or amounts. */
@Injectable()
export class PayTaxService {
  constructor(private prisma: PrismaService) {}

  async isOn(tenantId: string, db: Db = this.prisma): Promise<boolean> {
    return !!(await db.paySettings.findUnique({ where: { tenantId }, select: { withholdingTax: true } }))?.withholdingTax;
  }

  private async assertPay(tenantId: string) {
    if (!(await payPlace(this.prisma, tenantId)).isOn) throw new NotFoundException('Staff pay is not on for this place');
  }

  /** Off keeps every answer. */
  async switch(tenantId: string, isOn: boolean) {
    await this.assertPay(tenantId);
    await this.prisma.paySettings.upsert({
      where: { tenantId }, create: { tenantId, withholdingTax: isOn }, update: { withholdingTax: isOn },
    });
    return this.view(tenantId, yearOf(todayInManila()));
  }

  /** The answers of a year, for everyone who worked here in it. */
  async view(tenantId: string, year: number) {
    await this.assertPay(tenantId);
    const [isOn, people, wages, years, taken] = await Promise.all([
      this.isOn(tenantId),
      readPeople(this.prisma, tenantId, { from: `${year}-01-01`, to: `${year}-12-31` }),
      this.prisma.payTaxWage.findMany({ where: { tenantId }, orderBy: { startsOn: 'asc' } }),
      this.prisma.payTaxYear.findMany({ where: { tenantId, year } }),
      this.prisma.payBenefit.findMany({ where: { tenantId, direction: 'TAKE', official: null, archivedAt: null }, select: { name: true } }),
    ]);
    const today = todayInManila();
    return {
      isOn,
      year,
      /** Until when the BIR table was checked. */
      checkedThrough: taxRuleOn(today)?.through ?? null,
      /** Their own line for it would be taken on top. */
      ownTaxLines: taken.map((b) => b.name).filter((n) => /\btax\b/i.test(n)),
      /** Small benefits the BIR leaves free up to a limit: to show, nothing is worked out with them. */
      smallBenefits: (deMinimisOn(today)?.limits ?? []).map(({ name, limit }) => ({ name, limit })),
      people: people
        .filter((p) => !p.isRemoved)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(({ memberId, name, employeeCode, startsOn }) => {
          const row = years.find((y) => y.memberId === memberId);
          return {
            memberId,
            name,
            employeeCode,
            startsOn,
            wages: wages
              .filter((w) => w.memberId === memberId)
              .map((w) => ({ startsOn: w.startsOn === FIRST_DAY ? null : w.startsOn, minimumWage: w.minimumWage, by: w.typedByName, at: w.typedAt.toISOString() })),
            earlierEmployer: row?.earlierEmployer ?? null,
            other: row && otherOf(row),
            before: row && beforeOf(row),
            typed: row ? { by: row.typedByName, at: row.typedAt.toISOString() } : null,
          };
        }),
    };
  }

  /** Only what is sent changes. Null takes an answer back. Locked periods keep what they were locked with. */
  async savePerson(by: { id: string; name: string }, tenantId: string, dto: TaxPersonDto) {
    await this.assertPay(tenantId);
    const { memberId, year, minimumWage, earlierEmployer, other, before } = dto;
    if (!(await this.prisma.gymMemberProfile.count({ where: { tenantId, userId: memberId } }))) throw new NotFoundException('Person not found');
    const typed = { typedById: by.id, typedByName: by.name, typedAt: new Date() };
    await this.prisma.$transaction(async (tx) => {
      await holdForLocking(tx, tenantId);
      if (minimumWage !== undefined) {
        const startsOn = dto.startsOn ?? FIRST_DAY;
        const key = { tenantId, memberId, startsOn };
        if (minimumWage === null) await tx.payTaxWage.deleteMany({ where: key });
        else await tx.payTaxWage.upsert({ where: { tenantId_memberId_startsOn: key }, create: { ...key, minimumWage, ...typed }, update: { minimumWage, ...typed } });
      }
      if (earlierEmployer === undefined && other === undefined && before === undefined) return;
      const data = {
        ...(earlierEmployer !== undefined && { earlierEmployer }),
        ...((other !== undefined || earlierEmployer === false || earlierEmployer === null) && {
          otherTaxable: other?.taxableCentavos ?? null, otherWithheld: other?.withheldCentavos ?? null,
          otherBenefits: other?.benefitsCentavos ?? null, otherMonths: other?.months ?? null,
        }),
        ...(before !== undefined && {
          beforeDay: before?.day ?? null, beforeTaxable: before?.taxableCentavos ?? null,
          beforeWithheld: before?.withheldCentavos ?? null, beforeBenefits: before?.benefitsCentavos ?? null,
        }),
        ...typed,
      };
      const key = { tenantId, year, memberId };
      await tx.payTaxYear.upsert({ where: { tenantId_year_memberId: key }, create: { ...key, ...data }, update: data });
    });
    return { saved: true };
  }

  /** The day an open period is paid. Its last day = as if nobody said anything. */
  async savePayday(tenantId: string, { from, to, paidOn }: Period & { paidOn: string }) {
    await this.assertPay(tenantId);
    if (from > to) throw new BadRequestException('The first day must be before the last');
    if (paidOn < from || dayNumber(paidOn) > dayNumber(to) + LATEST_PAYDAY)
      throw new BadRequestException(`The pay day must be from the first day of the period to ${LATEST_PAYDAY} days after it`);
    const key = { tenantId, from, to };
    await this.prisma.$transaction(async (tx) => {
      await holdForLocking(tx, tenantId);
      if (await tx.payRecord.count({ where: { ...key, status: 'APPROVED' } }))
        throw new ConflictException('This period is locked. Reopen it to change the pay day.');
      if (paidOn === to) await tx.payPayday.deleteMany({ where: key });
      else await tx.payPayday.upsert({ where: { tenantId_from_to: key }, create: { ...key, paidOn }, update: { paidOn } });
    });
    return { paidOn };
  }

  /** Null when the place doesn't use it, so nothing more is read then. `isLastOfMonth`: own dates have no next period to look at. */
  async forPeriod(tenantId: string, period: Period, people: PayPerson[], setting: PeriodSetting, isLastOfMonth: boolean, db: Db = this.prisma): Promise<TaxOfPeriod | null> {
    if (!(await this.isOn(tenantId, db))) return null;
    const { from, to } = period;
    const next = periodOf(setting, addDays(to, 1));
    const paydays = await db.payPayday.findMany({ where: { tenantId, OR: [{ from, to }, ...(next ? [{ from: next.from, to: next.to }] : [])] } });
    const paidOn = paydays.find((p) => p.from === from && p.to === to)?.paidOn ?? to;
    const year = yearOf(paidOn);
    const isYearsLast = next
      ? yearOf(paydays.find((p) => p.from === next.from && p.to === next.to)?.paidOn ?? next.to) > year
      : isLastOfMonth && to.slice(5, 7) === '12' && yearOf(to) === year;
    const [wages, years, additions, records, payments] = await Promise.all([
      db.payTaxWage.findMany({ where: { tenantId, startsOn: { lte: to } }, orderBy: { startsOn: 'asc' } }),
      db.payTaxYear.findMany({ where: { tenantId, year } }),
      db.payBenefit.findMany({ where: { tenantId, direction: 'ADD' }, select: { id: true, tax: true }, orderBy: { id: 'asc' } }),
      this.recordsBefore(db, tenantId, period),
      this.paymentsOf(db, tenantId, year),
    ]);
    const inYear = records.filter((r) => yearOf(r.paidOn) === year);
    const lines = await db.payRecordLine.findMany({
      where: { recordId: { in: inYear.map((r) => r.id) } }, select: { recordId: true, memberId: true, grossCentavos: true, detail: true },
    });
    const paidBefore = records.filter((r) => yearOf(r.paidOn) < year).map((r) => r.to).sort().at(-1);

    const whole = periodOf(setting, from);
    const isWhole = !!whole && whole.from === from && whole.to === to;
    const kind = UNIT[isWhole ? setting.schedule : 'OWN_DATES'];
    const place: TaxPlace = {
      paidOn,
      schedule: kind.schedule,
      unit: kind.unit,
      units: kind.unit === 'DAY' ? await this.payrollDays(db, tenantId, period) : kind.units,
      isYearsLast,
      additions: Object.fromEntries(additions.map((a) => [a.id, a.tax])),
      basedOn: basedOn(inYear, payments, paidOn, isYearsLast),
    };
    const of = new Map<string, TaxPerson>(
      people.map(({ memberId, startsOn, endsOn }) => {
        const own = wages.filter((w) => w.memberId === memberId);
        const row = years.find((y) => y.memberId === memberId);
        const isEnd = isYearsLast || (!!endsOn && endsOn <= to);
        const periods: TaxedPeriod[] = inYear.flatMap((r) =>
          lines
            .filter((l) => l.recordId === r.id && l.memberId === memberId)
            .map((l) => {
              const detail = l.detail as unknown as { tax?: TaxDetail; items?: PayItem[] } | null;
              return {
                from: r.from, to: r.to, tax: detail?.tax ?? null, grossCentavos: l.grossCentavos ?? 0,
                withheldCentavos: detail?.items?.find((i) => i.benefitId === TAX)?.employeeCentavos ?? null,
              };
            }),
        );
        return [
          memberId,
          {
            minimumWage: own.some((w) => w.startsOn > from && w.minimumWage !== own.findLast((x) => x.startsOn < w.startsOn)?.minimumWage)
              ? 'CHANGES'
              : (own.at(-1)?.minimumWage ?? null),
            // Here since before the year: there can't be another one before this place
            earlierEmployer: row?.earlierEmployer ?? (startsOn && startsOn <= `${year}-01-01` ? false : null),
            other: (row && otherOf(row)) ?? null,
            before: (row && beforeOf(row)) ?? null,
            periods,
            yearStartsOn: paidBefore ? addDays(paidBefore, 1) : null,
            thirteenthCentavos: payments
              .filter((p) => isEnd || p.paidOn <= paidOn)
              .flatMap((p) => p.lines)
              .filter((l) => l.memberId === memberId)
              .reduce((n, l) => n + l.centavos, 0),
          } satisfies TaxPerson,
        ];
      }),
    );
    return { place, of, notices: await this.notices(db, records, period, year), digest: JSON.stringify([place, [...of]]) };
  }

  /** Something it counted on was locked, reopened or paid after it was locked. Null = nothing. */
  async changedSince(tenantId: string, period: Period, paidOn: string, isYearsLast: boolean, was: string[]): Promise<string | null> {
    const year = yearOf(paidOn);
    const [records, payments] = await Promise.all([this.recordsBefore(this.prisma, tenantId, period), this.paymentsOf(this.prisma, tenantId, year)]);
    const now = basedOn(records.filter((r) => yearOf(r.paidOn) === year), payments, paidOn, isYearsLast);
    return now.join() === was.join()
      ? null
      : 'An earlier period of this year, or a 13th month payment, changed after this one was locked. The tax may be off: reopen this period to work it out again.';
  }

  /** Locked ones that ended before a period, oldest first. */
  private async recordsBefore(db: Db, tenantId: string, { from }: Period) {
    const records = await db.payRecord.findMany({
      where: { tenantId, status: 'APPROVED', to: { lt: from } }, orderBy: { from: 'asc' }, select: { id: true, from: true, to: true, detail: true },
    });
    return records.map(({ detail, ...r }) => ({ ...r, paidOn: (detail as { tax?: { paidOn: string } } | null)?.tax?.paidOn ?? r.to }));
  }

  private paymentsOf = (db: Db, tenantId: string, year: number) =>
    db.payThirteenthPayment.findMany({
      where: { tenantId, status: 'APPROVED', paidOn: { gte: `${year}-01-01`, lte: `${year}-12-31` } },
      orderBy: [{ paidOn: 'asc' }, { id: 'asc' }],
      select: { id: true, paidOn: true, lines: { select: { memberId: true, centavos: true } } },
    });

  /** Paid in the new year, while the last payday of the old one was locked without its check. */
  private async notices(db: Db, records: { id: string; paidOn: string }[], period: Period, year: number): Promise<string[]> {
    const last = records.filter((r) => yearOf(r.paidOn) === year - 1).at(-1);
    if (!last || yearOf(period.from) === year) return [];
    const lines = await db.payRecordLine.findMany({ where: { recordId: last.id }, select: { detail: true } });
    const taxed = lines.flatMap((l) => (l.detail as unknown as { tax?: TaxDetail } | null)?.tax ?? []);
    return taxed.length && !taxed.some((t) => t.method === 'YEAR_END')
      ? [`This period is paid in ${year}, so its tax is for ${year}. The last payday of ${year - 1} was locked without the check of the whole year: reopen that one first, then lock both again.`]
      : [];
  }

  /** Days without Sundays and holidays. Null when nobody confirmed the holidays. */
  private async payrollDays(db: Db, tenantId: string, { from, to }: Period): Promise<number | null> {
    const years = [...new Set([yearOf(from), yearOf(to)])];
    const confirmed = await db.holidayList.findMany({ where: { status: 'CONFIRMED', year: { in: years } }, distinct: ['year'], select: { year: true } });
    if (confirmed.length < years.length) return null;
    const holidays = await holidaysBetween(db, tenantId, from, to);
    let days = 0;
    for (let date = from; date <= to; date = addDays(date, 1)) {
      const isSunday = new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
      if (!isSunday && !holidays.get(date)?.some((h) => h.kind !== 'SPECIAL_WORKING')) days++;
    }
    return days;
  }
}

const basedOn = (records: { id: string }[], payments: { id: string; paidOn: string }[], paidOn: string, isYearsLast: boolean) => [
  ...records.map((r) => r.id),
  ...payments.filter((p) => isYearsLast || p.paidOn <= paidOn).map((p) => p.id),
];

type YearRow = { otherTaxable: number | null; otherWithheld: number | null; otherBenefits: number | null; otherMonths: number | null } & {
  beforeDay: string | null; beforeTaxable: number | null; beforeWithheld: number | null; beforeBenefits: number | null;
};
const otherOf = (r: YearRow) =>
  r.otherTaxable === null || r.otherWithheld === null || r.otherBenefits === null
    ? null
    : { taxableCentavos: r.otherTaxable, withheldCentavos: r.otherWithheld, benefitsCentavos: r.otherBenefits, months: r.otherMonths };
const beforeOf = (r: YearRow) =>
  r.beforeDay === null || r.beforeTaxable === null || r.beforeWithheld === null || r.beforeBenefits === null
    ? null
    : { day: r.beforeDay, taxableCentavos: r.beforeTaxable, withheldCentavos: r.beforeWithheld, benefitsCentavos: r.beforeBenefits };
