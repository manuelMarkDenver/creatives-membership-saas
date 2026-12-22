import { createHash } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PayRecordStatus, PayUnit, Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { ADD_ONS } from '../place-types/feature-list';
import { HOURS_MAX_RANGE_DAYS } from '../access/hours-report';
import {
  dayMark,
  PayDay,
  PayHours,
  payPlace,
  readHours,
  todayInManila,
} from './pay-hours';
import { holdForLocking } from './pay-lock';
import type { EarlierPay, TypedAmount } from './pay-benefits';
import { PayBenefitsService } from './pay-benefits.service';
import { anyOn, leftOut, PayPremiumsService, type PremiumSettings } from './pay-premiums.service';
import { PREMIUM } from './pay-premiums';
import { TAX, type TaxPlace } from './pay-tax';
import { PayTaxService } from './pay-tax.service';
import { LineDetail, NO_DETAIL, PayDayView, PayLine, payLine } from './pay-line';
import { HIGHEST_AMOUNT, isWorked, Rate } from './pay-money';
import { placeInMonth } from './pay-month';
import { MonthSplit, splitOf } from './pay-salary';
import { dayRange, monthName, pesos, unitName } from './pay-text';
import {
  addDays,
  daysIn,
  monthsIn,
  DEFAULT_SETTING,
  overlaps,
  Period,
  PeriodSetting,
  periodOf,
  recentPeriods,
  without,
} from './pay-periods';
import { AMOUNT } from './pay.dto';
import type { AmountDto, LastOfMonthDto, LockDto, OvertimeTickDto, PremiumSettingsDto, RateDto, SettingsDto } from './pay.dto';

/** The add-on's price for now. Shown only: nobody is charged, billing doesn't know about it. */
const ADD_ON = ADD_ONS.find((a) => a.key === 'staffPay')!;
export const PRICE = { centavosPerMonth: ADD_ON.monthlyPrice! * 100, for: ADD_ON.priceFor, free: ADD_ON.freeForNow };

/** How many periods back can be picked, besides every locked one. */
const PERIODS_SHOWN = 13;

/** Keeps the highest possible pay of a period within its database column. */
const HIGHEST_RATE: Record<PayUnit, number> = {
  HOUR: 10_000_00,
  DAY: 100_000_00,
  MONTH: HIGHEST_AMOUNT,
};

/** Said wherever net pay is shown. */
export const NOT_INCLUDED =
  'Not included: tax, overtime, night and holiday pay, 13th month.';
const NOT_INCLUDED_WITH_TAX = 'Not included: overtime, night and holiday pay, 13th month.';

/** Kept with a locked period. */
export interface RecordDetail {
  placeName: string;
  month: string;
  isLastOfMonth: boolean;
  /** How monthly pay was split, per month: the rest of the month follows it. */
  splits: Record<string, MonthSplit>;
  /** The locked periods before it in the month, whose pay and deductions it counted on. */
  basedOn: string[];
  /** Only when overtime, holidays, leave or lateness counted: the settings then, and what net pay leaves out. */
  premiums?: PremiumSettings;
  notIncluded?: string;
  /** Only where the place works out the tax: the pay day, and what it counted on. */
  tax?: TaxPlace;
}

export type { PayDayView, PayLine } from './pay-line';

export interface RecordView {
  id: string;
  from: string;
  to: string;
  version: number;
  status: PayRecordStatus;
  lockedAt: string;
  lockedBy: string;
  reopenedAt: string | null;
  reopenedBy: string | null;
  reopenReason: string | null;
}

/** Hours of a day that are not what was locked. */
export interface ChangedDay {
  memberId: string;
  name: string;
  date: string;
  lockedSeconds: number;
  nowSeconds: number;
}

export interface PeriodView extends Period {
  /** The locked version these numbers come from; null = hours as they are now. */
  record: RecordView | null;
  /** Every locked version of these same days, newest first. */
  versions: RecordView[];
  people: PayLine[];
  totals: {
    daysWorked: number;
    paidSeconds: number;
    grossCentavos: number;
    additionsCentavos: number;
    deductionsCentavos: number;
    netCentavos: number;
    employerCentavos: number;
    peopleWithoutRate: number;
    /** Amounts someone still has to type; not in net pay until then. */
    amountsMissing: number;
  };
  placeName: string;
  /** False = locked before there was final pay: no benefits, no net pay. */
  hasFinalPay: boolean;
  notIncluded: string;
  /** Where the period is in its month (pay-month.ts): that is when most benefits are taken. */
  month: { month: string; isLast: boolean; canChange: boolean } | null;
  /** To know before locking. They don't hold it up. */
  notices: string[];
  /** Why it can't be locked yet, in plain words. Empty = it can. */
  problems: string[];
  /** Nobody has any hours or pay, so locking asks first. */
  isEmpty: boolean;
  /** Sent back when locking, so nobody locks numbers they haven't seen. */
  fingerprint: string;
  changedSince: ChangedDay[];
  /** Only where the place works out the tax, which goes by this day. */
  paidOn?: string;
}

export interface PeriodItem extends Period {
  status: 'OPEN' | PayRecordStatus;
}

/** Its status APPROVED means locked: the database keeps the word from before "Lock period". */
type StoredRecord = Prisma.PayRecordGetPayload<object>;

const viewOfRecord = (r: StoredRecord): RecordView => ({
  id: r.id,
  from: r.from,
  to: r.to,
  version: r.version,
  status: r.status,
  lockedAt: r.approvedAt.toISOString(),
  lockedBy: r.approvedByName,
  reopenedAt: r.reopenedAt?.toISOString() ?? null,
  reopenedBy: r.reopenedByName,
  reopenReason: r.reopenReason,
});

/**
 * Periods with a record, one each, by its last version. A reopened one stays until it is locked again
 * or a locked period with other dates has taken its days. `records`: newest first, then the last version first.
 */
export function takenRecords<T extends Period & { status: PayRecordStatus }>(records: T[]): T[] {
  const locked = records.filter((r) => r.status === 'APPROVED');
  const reopened: T[] = [];
  for (const r of records)
    if (r.status === 'REOPENED' && ![...locked, ...reopened].some((other) => overlaps(other, r))) reopened.push(r);
  return [...locked, ...reopened];
}

const totalsOf = (people: PayLine[]): PeriodView['totals'] => ({
  daysWorked: people.reduce((n, p) => n + p.daysWorked, 0),
  paidSeconds: people.reduce((n, p) => n + p.paidSeconds, 0),
  grossCentavos: people.reduce((n, p) => n + (p.grossCentavos ?? 0), 0),
  additionsCentavos: people.reduce((n, p) => n + p.additionsCentavos, 0),
  deductionsCentavos: people.reduce((n, p) => n + p.deductionsCentavos, 0),
  netCentavos: people.reduce((n, p) => n + (p.netCentavos ?? 0), 0),
  employerCentavos: people.reduce((n, p) => n + p.employerCentavos, 0),
  peopleWithoutRate: people.filter((p) => p.daysWithoutRate > 0).length,
  amountsMissing: people.reduce(
    (n, p) => n + p.items.filter((i) => i.missing.length).length + (p.premiums ?? []).filter((i) => i.missing).length,
    0,
  ),
});

const detailOf = (r: StoredRecord) => r.detail as unknown as RecordDetail | null;

/** "PhilHealth for 2 people" in a sentence, when someone still has to type amounts. */
function missingText(people: PayLine[], say: (what: string) => string): string[] {
  const missing = new Map<string, number>();
  for (const p of people) {
    const own = [...(p.premiums ?? []).filter((i) => i.missing), ...p.items.filter((i) => i.missing.length)];
    for (const name of new Set(own.map((i) => i.name))) missing.set(name, (missing.get(name) ?? 0) + 1);
  }
  if (!missing.size) return [];
  return [
    say(
      [...missing]
        .map(([name, n]) => `${name} for ${n} ${n === 1 ? 'person' : 'people'}`)
        .join(', '),
    ),
  ];
}

const names = (people: PayLine[]) => people.map((p) => p.name).join(', ');

const isEmpty = (people: PayLine[]) =>
  people.every(
    (p) => !p.daysWorked && !p.paidSeconds && !p.grossCentavos && !p.netCentavos,
  );

const CHANGED = 'The numbers changed since you opened this page. Check them again.';

/** Never logs names, rates or amounts. */
@Injectable()
export class PayService {
  constructor(
    private prisma: PrismaService,
    private benefits: PayBenefitsService,
    private premiums: PayPremiumsService,
    private tax: PayTaxService,
  ) {}

  /** Not a 403: the website signs people out on some of those. */
  private async assertOn(tenantId: string) {
    if (!(await payPlace(this.prisma, tenantId)).isOn)
      throw new NotFoundException('Staff pay is not on for this place');
  }

  // ── Pay periods ──

  async overview(tenantId: string) {
    await this.assertOn(tenantId);
    const [setting, records, uses] = await Promise.all([
      this.setting(tenantId),
      this.records(tenantId),
      this.prisma.paySettings.findUnique({ where: { tenantId }, select: { thirteenthMonth: true, withholdingTax: true } }),
    ]);
    const today = todayInManila();
    const taken = this.taken(records);
    const recent = recentPeriods(setting, today, PERIODS_SHOWN);
    const periods: PeriodItem[] = [
      ...taken,
      ...recent
        .flatMap((p) => without(p, taken))
        .map((p) => ({ ...p, status: 'OPEN' as const })),
    ].sort((a, b) => b.from.localeCompare(a.from));
    return {
      ...setting,
      today,
      periods,
      suggested: this.suggested(setting, periods, today),
      maxDays: HOURS_MAX_RANGE_DAYS,
      price: PRICE,
      /** Switched on in the settings. */
      thirteenthMonth: uses?.thirteenthMonth ?? false,
      withholdingTax: uses?.withholdingTax ?? false,
    };
  }

  /** What the page opens on: the last period that ended, until it is locked, then the one today is in. */
  private suggested(
    setting: PeriodSetting,
    periods: PeriodItem[],
    today: string,
  ): Period {
    const pick = ({ from, to }: Period) => ({ from, to });
    if (setting.schedule === 'OWN_DATES') {
      const reopened = periods.find((p) => p.status === 'REOPENED');
      if (reopened) return pick(reopened);
      const last = periods.find((p) => p.status === 'APPROVED');
      const from = last ? addDays(last.to, 1) : addDays(today, -14);
      const to = from > today ? from : today;
      const longest = addDays(from, HOURS_MAX_RANGE_DAYS - 1);
      return { from, to: to > longest ? longest : to };
    }
    const now = periods.find((p) => p.from <= today && today <= p.to);
    const ended = periods.find((p) => p.to < today);
    return pick(ended && ended.status !== 'APPROVED' ? ended : (now ?? ended ?? periods[0]));
  }

  async setting(tenantId: string): Promise<PeriodSetting> {
    const row = await this.prisma.paySettings.findUnique({
      where: { tenantId },
      select: { schedule: true, firstDay: true },
    });
    return row ?? DEFAULT_SETTING;
  }

  /** Locked periods keep their own dates, whatever this becomes. */
  async saveSettings(tenantId: string, dto: SettingsDto) {
    await this.assertOn(tenantId);
    const counts = dto.schedule === 'WEEKLY' || dto.schedule === 'TWO_WEEKS';
    if (counts && !dto.firstDay)
      throw new BadRequestException('Pick the first day to count from');
    const data = {
      schedule: dto.schedule,
      firstDay: counts ? dto.firstDay : null,
    };
    await this.prisma.paySettings.upsert({
      where: { tenantId },
      create: { tenantId, ...data },
      update: data,
    });
    return this.overview(tenantId);
  }

  private records(tenantId: string) {
    return this.prisma.payRecord.findMany({
      where: { tenantId },
      orderBy: [{ from: 'desc' }, { version: 'desc' }],
    });
  }

  private taken(records: StoredRecord[]): PeriodItem[] {
    return takenRecords(records).map(({ from, to, status }) => ({ from, to, status }));
  }

  // ── One period ──

  /** The locked numbers when there are, else the hours as they are now. */
  async period(tenantId: string, period: Period): Promise<PeriodView> {
    await this.assertOn(tenantId);
    this.assertLength(period);
    const locked = await this.prisma.payRecord.findFirst({
      where: { tenantId, ...this.dates(period), status: 'APPROVED' },
      select: { id: true },
    });
    return locked
      ? this.record(tenantId, locked.id)
      : this.openPeriod(tenantId, period);
  }

  periodOrVersion(
    tenantId: string,
    { recordId, ...period }: Period & { recordId?: string },
  ): Promise<PeriodView> {
    return recordId ? this.record(tenantId, recordId) : this.period(tenantId, period);
  }

  async record(tenantId: string, id: string): Promise<PeriodView> {
    await this.assertOn(tenantId);
    const record = await this.prisma.payRecord.findFirst({
      where: { id, tenantId },
      include: { lines: { orderBy: { name: 'asc' } } },
    });
    if (!record) throw new NotFoundException('Pay period not found');
    const { from, to } = record;
    const people: PayLine[] = record.lines.map((l) => ({
      memberId: l.memberId,
      name: l.name,
      nickname: l.nickname,
      daysWorked: l.daysWorked,
      paidSeconds: l.paidSeconds,
      grossCentavos: l.grossCentavos,
      daysWithoutRate: l.daysWithoutRate,
      rates: l.rates as unknown as Rate[],
      days: l.days as unknown as PayDayView[],
      ...((l.detail as unknown as LineDetail | null) ?? NO_DETAIL),
    }));
    const detail = detailOf(record);
    const isCurrent = record.status === 'APPROVED';
    return {
      from,
      to,
      record: viewOfRecord(record),
      versions: await this.versions(tenantId, record),
      people,
      totals: totalsOf(people),
      placeName: detail?.placeName ?? (await this.placeName(tenantId)),
      hasFinalPay: !!detail,
      notIncluded: detail?.notIncluded ?? NOT_INCLUDED,
      month: detail && { month: detail.month, isLast: detail.isLastOfMonth, canChange: false },
      notices: [
        ...(detail && isCurrent ? await this.monthChanged(tenantId, record, detail) : []),
        ...(detail?.tax && isCurrent ? await this.taxChanged(tenantId, record, people, detail.tax) : []),
        ...missingText(people, (what) => `Locked without ${what}: not in net pay.`),
      ],
      problems: [],
      isEmpty: isEmpty(people),
      fingerprint: '',
      changedSince:
        isCurrent
          ? await this.changedSince(tenantId, record, people)
          : [],
      ...(detail?.tax && { paidOn: detail.tax.paidOn }),
    };
  }

  private async placeName(tenantId: string): Promise<string> {
    const place = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { name: true },
    });
    return place?.name ?? '';
  }

  /** The locked periods of the same month before this one: what this one's month amounts count on. */
  private before(records: StoredRecord[], period: Period): StoredRecord[] {
    const month = period.to.slice(0, 7);
    return records
      .filter(
        (r) =>
          r.status === 'APPROVED' &&
          r.to.slice(0, 7) === month &&
          r.to < period.from,
      )
      .sort((a, b) => a.from.localeCompare(b.from));
  }

  /** An earlier period of the month was locked, or reopened, after this one. */
  private async monthChanged(
    tenantId: string,
    record: StoredRecord,
    detail: RecordDetail,
  ): Promise<string[]> {
    const now = this.before(await this.records(tenantId), record).map((r) => r.id);
    return now.join() === detail.basedOn.join()
      ? []
      : [
          'An earlier period of this month changed after this one was locked. Amounts that go by the month may be off: reopen this period to work them out again.',
        ];
  }

  /** Only when someone's tax went by the year so far. */
  private async taxChanged(tenantId: string, record: StoredRecord, people: PayLine[], tax: TaxPlace): Promise<string[]> {
    if (!people.some((p) => p.tax?.method === 'YEAR_END' || p.tax?.method === 'CUMULATIVE' || p.tax?.benefitsCentavos)) return [];
    const text = await this.tax.changedSince(tenantId, record, tax.paidOn, tax.isYearsLast, tax.basedOn);
    return text ? [text] : [];
  }

  private async versions(tenantId: string, period: Period) {
    const rows = await this.prisma.payRecord.findMany({
      where: { tenantId, ...this.dates(period) },
      orderBy: { version: 'desc' },
    });
    return rows.map(viewOfRecord);
  }

  /** A tablet can upload old taps at any time. They count on Hours; here they only show as a difference. */
  private async changedSince(
    tenantId: string,
    period: Period,
    people: PayLine[],
  ): Promise<ChangedDay[]> {
    const now = await readHours(this.prisma, tenantId, this.dates(period));
    // Deleting an account takes the name off its taps. That is no change of hours.
    const existing = new Set(
      (
        await this.prisma.user.findMany({
          where: { id: { in: people.map((p) => p.memberId) } },
          select: { id: true },
        })
      ).map((u) => u.id),
    );
    const locked = new Map<string, PayDayView>();
    const names = new Map(now.people.map((p) => [p.memberId, p.name]));
    for (const p of people) {
      names.set(p.memberId, p.name);
      for (const d of p.days) locked.set(`${p.memberId}|${d.date}`, d);
    }
    const inIt = new Set(people.map((p) => p.memberId));
    const paidNow = new Set(now.people.map((p) => p.memberId));
    const current = new Map(
      now.days
        .filter((d) => inIt.has(d.memberId) || paidNow.has(d.memberId))
        .map((d) => [`${d.memberId}|${d.date}`, d]),
    );
    const changed: ChangedDay[] = [];
    for (const key of new Set([...locked.keys(), ...current.keys()])) {
      const [memberId, date] = key.split('|');
      if (inIt.has(memberId) && !existing.has(memberId)) continue;
      const was = locked.get(key);
      const is = current.get(key);
      if (was && is && dayMark(was) === dayMark(is)) continue;
      changed.push({
        memberId,
        name: names.get(memberId) ?? 'Unknown',
        date,
        lockedSeconds: was?.paidSeconds ?? 0,
        nowSeconds: is?.paidSeconds ?? 0,
      });
    }
    return changed.sort(
      (a, b) => a.name.localeCompare(b.name) || a.date.localeCompare(b.date),
    );
  }

  private async openPeriod(tenantId: string, period: Period): Promise<PeriodView> {
    // What a locked period will keep is for the database, not for the page
    const { detail: _, goesBy: __, taxDigest: ___, ...view } = await this.draft(tenantId, period);
    return view;
  }

  private async draft(
    tenantId: string,
    period: Period,
  ): Promise<PeriodView & { detail: RecordDetail; goesBy: { now: Date; digest: string } | null; taxDigest: string | null }> {
    const { from, to } = period;
    const now = new Date();
    const [hours, rates, accepted, setting, records, benefits, amounts, choice, placeName] =
      await Promise.all([
        readHours(this.prisma, tenantId, { from, to }),
        this.prisma.payRate.findMany({ where: { tenantId } }),
        this.prisma.payAcceptedDay.findMany({
          where: { tenantId, date: { gte: from, lte: to } },
        }),
        this.setting(tenantId),
        this.records(tenantId),
        this.benefits.inUse(tenantId),
        this.prisma.payAmount.findMany({ where: { tenantId, from, to } }),
        this.prisma.payPeriodChoice.findUnique({
          where: { tenantId_from_to: { tenantId, from, to } },
        }),
        this.placeName(tenantId),
      ]);
    const { settings, premiums } = await this.premiums.forPeriod(tenantId, { from, to }, hours, { now });
    const daysOf = new Map<string, PayDayView[]>();
    for (const d of hours.days) {
      const taken = accepted.find(
        (a) =>
          a.memberId === d.memberId &&
          a.date === d.date &&
          a.paidSeconds === d.paidSeconds,
      );
      const view: PayDayView = {
        date: d.date,
        taps: d.taps,
        paidSeconds: d.paidSeconds,
        missingTapOut: d.missingTapOut,
        inNow: d.inNow,
        worked: isWorked({ ...d, missingTapOut: d.missingTapOut || d.inNow }),
        accepted:
          d.missingTapOut && taken
            ? { by: taken.acceptedByName, at: taken.createdAt.toISOString() }
            : null,
      };
      daysOf.set(d.memberId, [...(daysOf.get(d.memberId) ?? []), view]);
    }
    const locked = records.filter((r) => r.status === 'APPROVED');
    const isLocked = (date: string) => locked.some((r) => r.from <= date && date <= r.to);
    const splitFor = (month: string): MonthSplit =>
      locked.map((r) => detailOf(r)?.splits[month]).find(Boolean) ?? splitOf(setting);
    const place = placeInMonth(setting, period);
    const ownDates = setting.schedule === 'OWN_DATES';
    if (ownDates && choice) place.isLast = choice.isLastOfMonth;
    const tax = await this.tax.forPeriod(tenantId, { from, to }, hours.people, setting, place.isLast);
    const earlierRecords = this.before(records, period);
    const earlierOf = await this.earlierPay(earlierRecords);

    const people: PayLine[] = hours.people
      .map((person) =>
        payLine({
          period: { from, to },
          today: todayInManila(),
          person,
          days: daysOf.get(person.memberId) ?? [],
          rates: rates
            .filter((r) => r.memberId === person.memberId)
            .map(({ unit, centavos, startsOn }) => ({ unit, centavos, startsOn })),
          splitFor,
          benefits,
          typedOf: (what): TypedAmount | undefined => {
            const a = amounts.find((x) => x.memberId === person.memberId && x.what === what);
            return (
              a && {
                employeeCentavos: a.employeeCentavos,
                employerCentavos: a.employerCentavos,
                by: a.typedByName,
                at: a.typedAt.toISOString(),
              }
            );
          },
          place,
          earlier: earlierOf.get(person.memberId) ?? [],
          isLocked,
          premium: premiums?.of.get(person.memberId),
          typedFor: amounts.filter((a) => a.memberId === person.memberId).map((a) => a.what),
          tax: tax ? { place: tax.place, person: tax.of.get(person.memberId)! } : undefined,
        }),
      )
      // Taken off the list, with no hours and no pay: often someone added by mistake
      .filter(
        (line, i) => !hours.people[i].isRemoved || line.days.length > 0 || line.netCentavos !== null,
      );
    const notices = [...(premiums?.notices ?? []), ...(tax?.notices ?? []), ...this.notices(period, place.month, records, people)];
    const splits: RecordDetail['splits'] = {};
    for (const month of monthsIn(period)) splits[month] = splitFor(month);
    const detail: RecordDetail = {
      placeName,
      month: place.month,
      isLastOfMonth: place.isLast,
      splits,
      basedOn: earlierRecords.map((r) => r.id),
      ...(premiums && { premiums: settings, notIncluded: leftOut(settings, !!tax) }),
      ...(tax && { tax: tax.place, ...(!premiums && { notIncluded: NOT_INCLUDED_WITH_TAX }) }),
    };
    return {
      from,
      to,
      record: null,
      versions: records
        .filter((r) => r.from === from && r.to === to)
        .map(viewOfRecord),
      people,
      totals: totalsOf(people),
      placeName,
      hasFinalPay: true,
      notIncluded: detail.notIncluded ?? NOT_INCLUDED,
      month: { month: place.month, isLast: place.isLast, canChange: ownDates },
      notices,
      problems: this.problems(period, setting, records, people),
      isEmpty: isEmpty(people),
      fingerprint: createHash('sha256')
        .update(JSON.stringify([people, detail]))
        .digest('hex'),
      changedSince: [],
      detail,
      goesBy: premiums && { now, digest: premiums.digest },
      taxDigest: tax?.digest ?? null,
      ...(tax && { paidOn: tax.place.paidOn }),
    };
  }

  /** Pay and deductions of the month so far, per person, from the locked periods. */
  private async earlierPay(records: StoredRecord[]): Promise<Map<string, EarlierPay[]>> {
    const lines = await this.prisma.payRecordLine.findMany({
      where: { recordId: { in: records.map((r) => r.id) } },
      select: { recordId: true, memberId: true, grossCentavos: true, daysWithoutRate: true, detail: true },
    });
    const found = new Map<string, EarlierPay[]>();
    for (const { id, from, to } of records)
      for (const l of lines.filter((x) => x.recordId === id)) {
        const items = (l.detail as unknown as LineDetail | null)?.items ?? [];
        const taken: EarlierPay['taken'] = {};
        for (const i of items)
          taken[i.benefitId] = { employee: i.employeeCentavos ?? 0, employer: i.employerCentavos ?? 0 };
        found.set(l.memberId, [
          ...(found.get(l.memberId) ?? []),
          {
            from,
            to,
            grossCentavos: l.daysWithoutRate > 0 ? null : (l.grossCentavos ?? 0),
            countedCentavos: items
              .filter((i) => i.direction === 'ADD' && i.countsAsPay)
              .reduce((n, i) => n + (i.employeeCentavos ?? 0), 0),
            taken,
          },
        ]);
      }
    return found;
  }

  private notices(
    period: Period,
    month: string,
    records: StoredRecord[],
    people: PayLine[],
  ): string[] {
    const notices = missingText(
      people,
      (what) => `Amounts to type: ${what}. They are not in net pay until you do.`,
    );
    const later = records.filter(
      (r) => r.status === 'APPROVED' && r.to.slice(0, 7) === month && r.from > period.to,
    );
    if (later.length && people.some((p) => p.items.length))
      notices.push(
        `${later.map((r) => dayRange(r.from, r.to)).join(', ')} is already locked. If the pay here changes, reopen it after this one, so amounts for ${monthName(month)} are worked out again.`,
      );
    return notices;
  }

  private problems(
    period: Period,
    setting: PeriodSetting,
    records: StoredRecord[],
    people: PayLine[],
  ): string[] {
    const problems: string[] = [];
    const taken = this.taken(records);
    const locked = taken.filter((t) => t.status === 'APPROVED');
    const same = (p: Period) => p.from === period.from && p.to === period.to;
    const whole = periodOf(setting, period.from);
    if (locked.some((a) => overlaps(a, period)))
      problems.push('Some of these days are already in a locked period.');
    else if (
      setting.schedule !== 'OWN_DATES' &&
      !taken.some(same) &&
      !(whole && without(whole, taken).some(same))
    )
      problems.push('These dates are not one of your pay periods.');
    if (period.to > todayInManila())
      problems.push('This period has not ended yet.');
    if (!people.length) problems.push('Nobody to pay in this period.');
    const inNow = people.filter((p) => p.days.some((d) => d.inNow));
    if (inNow.length)
      problems.push(
        `Still in now: ${names(inNow)}. Lock it after they tap out.`,
      );
    const missing = people
      .flatMap((p) => p.days)
      .filter((d) => d.missingTapOut && !d.accepted).length;
    if (missing)
      problems.push(
        `${missing} missing tap ${missing === 1 ? 'out' : 'outs'} to fix or accept.`,
      );
    for (const p of people) {
      if (p.premiums && p.grossCentavos !== null && p.grossCentavos < 0)
        problems.push(`${p.name}: ${pesos(-p.grossCentavos)} more is taken off than the pay. Change an amount that was typed.`);
      else if (p.grossCentavos !== null && p.grossCentavos < 0)
        problems.push(
          `${p.name}: more is taken off for missed days (${pesos(p.missed?.centavos ?? 0)}) than the pay (${pesos(p.basicCentavos ?? 0)}).`,
        );
      else if (p.netCentavos !== null && p.netCentavos < 0)
        problems.push(
          `${p.name}: deductions are ${pesos(-p.netCentavos)} more than the pay. Change an amount, or switch one off for ${p.name}.`,
        );
    }
    return problems;
  }

  /** Takes a missing tap out as it is (only the time between other taps counts), or takes that back. */
  async accept(
    userId: string,
    tenantId: string,
    memberId: string,
    date: string,
    accepted: boolean,
  ) {
    await this.assertOn(tenantId);
    if (!accepted) {
      await this.prisma.payAcceptedDay.deleteMany({
        where: { tenantId, memberId, date },
      });
      return { accepted };
    }
    const hours: PayHours = await readHours(
      this.prisma,
      tenantId,
      { from: date, to: date },
      memberId,
    );
    const day = hours.days.find((d) => d.memberId === memberId);
    if (!day?.missingTapOut || !hours.people.length)
      throw new ConflictException('No tap out is missing on that day');
    const data = {
      paidSeconds: day.paidSeconds,
      acceptedByName: await this.nameOf(userId),
      createdAt: new Date(),
    };
    await this.prisma.payAcceptedDay.upsert({
      where: { tenantId_memberId_date: { tenantId, memberId, date } },
      create: { tenantId, memberId, date, ...data },
      update: data,
    });
    return { accepted };
  }

  // ── Lock and reopen ──

  async lock(
    userId: string,
    tenantId: string,
    period: Period,
    { fingerprint, emptyIsFine }: Pick<LockDto, 'fingerprint' | 'emptyIsFine'>,
  ): Promise<PeriodView> {
    await this.assertOn(tenantId);
    this.assertLength(period);
    const { from, to } = period;
    const corrections = () => ({ where: { tenantId } });
    const corrected = await this.prisma.eventCorrection.count(corrections());
    const draft = await this.draft(tenantId, { from, to });
    // Before the fingerprint: these say more than "the numbers changed".
    if (draft.problems.length)
      throw new ConflictException(draft.problems.join(' '));
    if (draft.fingerprint !== fingerprint) throw new ConflictException(CHANGED);
    if (draft.isEmpty && !emptyIsFine)
      throw new ConflictException(
        'Nobody has any hours or pay in this period. Lock it anyway?',
      );
    const lockedByName = await this.nameOf(userId);

    const id = await this.prisma.$transaction(async (tx) => {
      await holdForLocking(tx, tenantId);
      // Someone corrected hours, or locked, between reading them and now.
      if ((await tx.eventCorrection.count(corrections())) !== corrected)
        throw new ConflictException(CHANGED);
      const clash = await tx.payRecord.count({
        where: {
          tenantId,
          status: 'APPROVED',
          from: { lte: to },
          to: { gte: from },
        },
      });
      if (clash)
        throw new ConflictException(
          'Some of these days are already in a locked period.',
        );
      // An earlier period of the month was locked or reopened in between: the month's amounts count on it.
      const before = this.before(
        await tx.payRecord.findMany({ where: { tenantId, status: 'APPROVED' } }),
        { from, to },
      );
      if (before.map((r) => r.id).join() !== draft.detail.basedOn.join())
        throw new ConflictException(CHANGED);
      // A schedule, holiday, leave, tick or switch changed in between
      if (draft.goesBy) {
        const { now, digest } = draft.goesBy;
        const again = await this.premiums.forPeriod(tenantId, { from, to }, await readHours(tx, tenantId, { from, to }), { db: tx, now });
        if (again.premiums?.digest !== digest) throw new ConflictException(CHANGED);
      } else if (anyOn(await this.premiums.settings(tenantId, tx))) throw new ConflictException(CHANGED);
      // An answer, the pay day, or an earlier payday of the year
      const people = (await readHours(tx, tenantId, { from, to })).people;
      const tax = await this.tax.forPeriod(tenantId, { from, to }, people, await this.setting(tenantId), draft.detail.isLastOfMonth, tx);
      if ((tax?.digest ?? null) !== draft.taxDigest) throw new ConflictException(CHANGED);
      const last = await tx.payRecord.findFirst({
        where: { tenantId, from, to },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const record = await tx.payRecord.create({
        data: {
          tenantId,
          from,
          to,
          version: (last?.version ?? 0) + 1,
          approvedById: userId,
          approvedByName: lockedByName,
          detail: draft.detail as unknown as Prisma.InputJsonObject,
          lines: {
            createMany: {
              data: draft.people.map((p) => {
                const {
                  memberId, name, nickname, daysWorked, paidSeconds, grossCentavos, daysWithoutRate,
                  rates, days, ...detail
                } = p;
                return {
                  memberId, name, nickname, daysWorked, paidSeconds, grossCentavos, daysWithoutRate,
                  rates: rates as unknown as Prisma.InputJsonValue,
                  days: days as unknown as Prisma.InputJsonValue,
                  detail: detail as unknown as Prisma.InputJsonValue,
                };
              }),
            },
          },
        },
        select: { id: true },
      });
      return record.id;
    }, { timeout: 20_000 });
    return this.record(tenantId, id);
  }

  async reopen(
    userId: string,
    tenantId: string,
    id: string,
    reason: string,
  ): Promise<PeriodView> {
    await this.assertOn(tenantId);
    const record = await this.prisma.payRecord.findFirst({
      where: { id, tenantId },
    });
    if (!record) throw new NotFoundException('Pay period not found');
    const reopenedByName = await this.nameOf(userId);
    // Not while a later period of the month is being locked: it counts on this one.
    const { count } = await this.prisma.$transaction(async (tx) => {
      await holdForLocking(tx, tenantId);
      return tx.payRecord.updateMany({
        where: { id, tenantId, status: 'APPROVED' },
        data: {
          status: 'REOPENED',
          reopenedAt: new Date(),
          reopenedById: userId,
          reopenedByName,
          reopenReason: reason,
        },
      });
    });
    if (!count) throw new ConflictException('This period is already reopened');
    return this.period(tenantId, this.dates(record));
  }

  // ── Amounts typed for one payday ──

  /** Typed for a benefit, or for days taken off. Both amounts null = back to the calculated one. */
  async saveAmount(userId: string, tenantId: string, dto: AmountDto) {
    await this.assertOn(tenantId);
    this.assertLength(dto);
    const { memberId, from, to, what } = dto;
    await this.assertNotLocked(tenantId, dto);
    const person = await this.prisma.gymMemberProfile.count({ where: { tenantId, userId: memberId } });
    if (!person) throw new NotFoundException('Person not found');
    const isPremium = what.startsWith(PREMIUM);
    const clears = dto.employeeCentavos == null && dto.employerCentavos == null;
    if (isPremium && !clears && !(await this.hasPremium(tenantId, dto)))
      throw new NotFoundException('That line is not here any more. Look at the pay again.');
    const isTax = what === TAX;
    if (!isTax && ((dto.employeeCentavos ?? 0) < 0 || (dto.employerCentavos ?? 0) < 0)) throw new BadRequestException(AMOUNT.message);
    if (isTax && !clears && !(await this.tax.isOn(tenantId))) throw new NotFoundException('The withholding tax is switched off');
    if (!isPremium && !isTax && what !== 'missed' && !(await this.benefits.inUse(tenantId)).some((b) => b.id === what))
      throw new NotFoundException('Not on your list');
    const employeeCentavos = dto.employeeCentavos ?? null;
    const employerCentavos = what === 'missed' || isPremium || isTax ? null : (dto.employerCentavos ?? null);
    const key = { tenantId, memberId, from, to, what };
    if (employeeCentavos === null && employerCentavos === null) {
      await this.prisma.payAmount.deleteMany({ where: key });
      return { typed: false };
    }
    const data = {
      employeeCentavos,
      employerCentavos,
      typedById: userId,
      typedByName: await this.nameOf(userId),
      typedAt: new Date(),
    };
    await this.prisma.payAmount.upsert({
      where: { tenantId_memberId_from_to_what: key },
      create: { ...key, ...data },
      update: data,
    });
    return { typed: true };
  }

  private async hasPremium(tenantId: string, { memberId, from, to, what }: AmountDto) {
    const { people } = await this.draft(tenantId, { from, to });
    return !!people.find((p) => p.memberId === memberId)?.premiums?.some((i) => i.canType && i.key === what);
  }

  // ── Overtime, holidays, leave and lateness ──

  async premiumSettings(tenantId: string) {
    await this.assertOn(tenantId);
    return this.premiums.view(tenantId);
  }

  async savePremiumSettings(userId: string, tenantId: string, dto: PremiumSettingsDto) {
    await this.assertOn(tenantId);
    return this.premiums.save(tenantId, { id: userId, name: await this.nameOf(userId) }, dto);
  }

  async tickOvertime(userId: string, tenantId: string, dto: OvertimeTickDto) {
    await this.assertOn(tenantId);
    return this.premiums.tick(tenantId, { id: userId, name: await this.nameOf(userId) }, dto);
  }

  /** Own dates only: the other schedules know which period ends the month. */
  async saveLastOfMonth(tenantId: string, dto: LastOfMonthDto) {
    await this.assertOn(tenantId);
    this.assertLength(dto);
    if ((await this.setting(tenantId)).schedule !== 'OWN_DATES')
      throw new BadRequestException('Your pay periods already say which one ends the month');
    await this.assertNotLocked(tenantId, dto);
    const { from, to, isLastOfMonth } = dto;
    await this.prisma.payPeriodChoice.upsert({
      where: { tenantId_from_to: { tenantId, from, to } },
      create: { tenantId, from, to, isLastOfMonth },
      update: { isLastOfMonth },
    });
    return { isLastOfMonth };
  }

  private async assertNotLocked(tenantId: string, period: Period) {
    const locked = await this.prisma.payRecord.count({
      where: { tenantId, ...this.dates(period), status: 'APPROVED' },
    });
    if (locked)
      throw new ConflictException('This period is locked. Reopen it to change an amount.');
  }

  // ── People and rates ──

  /** Who works here today. */
  async people(tenantId: string) {
    await this.assertOn(tenantId);
    const today = todayInManila();
    const { people } = await readHours(this.prisma, tenantId, { from: today, to: today });
    return people.map(({ memberId, name, employeeCode }) => ({ memberId, name, employeeCode }));
  }

  async rates(tenantId: string, memberId: string) {
    await this.assertOn(tenantId);
    return this.prisma.payRate.findMany({
      where: { tenantId, memberId },
      orderBy: { startsOn: 'desc' },
      select: { id: true, unit: true, centavos: true, startsOn: true },
    });
  }

  /** A rate that starts on the same day as another replaces it. Locked periods keep the one they had. */
  async addRate(userId: string, tenantId: string, dto: RateDto) {
    await this.assertOn(tenantId);
    const { memberId, unit, centavos, startsOn } = dto;
    if (centavos > HIGHEST_RATE[unit])
      throw new BadRequestException(
        `The rate can be at most ₱${(HIGHEST_RATE[unit] / 100).toLocaleString('en-US')} per ${unitName(unit)}`,
      );
    const person = await this.prisma.gymMemberProfile.findFirst({
      where: { userId: memberId, tenantId },
      select: { isStaff: true, flexibleHours: true },
    });
    const { isPaid } = await payPlace(this.prisma, tenantId);
    if (!person || !isPaid(person))
      throw new NotFoundException('Person not found');
    if (person.flexibleHours && unit !== 'MONTH')
      throw new BadRequestException(
        'Someone with flexible hours can only have a monthly rate',
      );
    const data = { unit, centavos, createdById: userId, createdAt: new Date() };
    await this.prisma.payRate.upsert({
      where: {
        tenantId_memberId_startsOn: { tenantId, memberId, startsOn },
      },
      create: { tenantId, memberId, startsOn, ...data },
      update: data,
    });
    return this.rates(tenantId, memberId);
  }

  async removeRate(tenantId: string, id: string) {
    await this.assertOn(tenantId);
    const rate = await this.prisma.payRate.findFirst({
      where: { id, tenantId },
      select: { memberId: true },
    });
    if (!rate) throw new NotFoundException('Rate not found');
    await this.prisma.payRate.deleteMany({ where: { id, tenantId } });
    return this.rates(tenantId, rate.memberId);
  }

  // ── Small things ──

  private dates = ({ from, to }: Period): Period => ({ from, to });

  private assertLength(period: Period) {
    if (period.from > period.to)
      throw new BadRequestException('The first day must be before the last');
    if (daysIn(period) > HOURS_MAX_RANGE_DAYS)
      throw new BadRequestException(
        `A pay period can be at most ${HOURS_MAX_RANGE_DAYS} days`,
      );
  }

  async nameOf(userId: string): Promise<string> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { firstName: true, lastName: true },
    });
    return `${user?.firstName ?? ''} ${user?.lastName ?? ''}`.trim() || 'Unknown';
  }
}
