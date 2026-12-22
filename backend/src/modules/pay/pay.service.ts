import { createHash } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PayRecordStatus, PayUnit, Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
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
import { estimate, isWorked, Rate, ratesIn } from './pay-money';
import {
  addDays,
  daysIn,
  DEFAULT_SETTING,
  overlaps,
  Period,
  PeriodSetting,
  periodOf,
  recentPeriods,
  without,
} from './pay-periods';
import type { LockDto, RateDto, SettingsDto } from './pay.dto';

/** The add-on's price for now. Shown only: nobody is charged, billing doesn't know about it. */
export const PRICE = { centavosPerMonth: 299_00, free: true };

/** How many periods back can be picked, besides every locked one. */
const PERIODS_SHOWN = 13;

/** Keeps the highest possible pay of a period within its database column. */
const HIGHEST_RATE: Record<PayUnit, number> = {
  HOUR: 10_000_00,
  DAY: 100_000_00, MONTH: 1_000_000_00 };

export interface PayDayView {
  date: string;
  taps: PayDay['taps'];
  paidSeconds: number;
  missingTapOut: boolean;
  inNow: boolean;
  /** Counts as a day worked. */
  worked: boolean;
  /** The missing tap out was taken as it is. */
  accepted: { by: string; at: string } | null;
}

export interface PayLine {
  memberId: string;
  name: string;
  nickname: string | null;
  daysWorked: number;
  paidSeconds: number;
  /** An estimate. Null = no rate. */
  grossCentavos: number | null;
  daysWithoutRate: number;
  rates: Rate[];
  days: PayDayView[];
}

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
    peopleWithoutRate: number;
  };
  /** Why it can't be locked yet, in plain words. Empty = it can. */
  problems: string[];
  /** Nobody has any hours or pay, so locking asks first. */
  isEmpty: boolean;
  /** Sent back when locking, so nobody locks numbers they haven't seen. */
  fingerprint: string;
  changedSince: ChangedDay[];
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

const totalsOf = (people: PayLine[]): PeriodView['totals'] => ({
  daysWorked: people.reduce((n, p) => n + p.daysWorked, 0),
  paidSeconds: people.reduce((n, p) => n + p.paidSeconds, 0),
  grossCentavos: people.reduce((n, p) => n + (p.grossCentavos ?? 0), 0),
  peopleWithoutRate: people.filter((p) => p.daysWithoutRate > 0).length,
});

const isEmpty = (people: PayLine[]) =>
  people.every((p) => !p.daysWorked && !p.paidSeconds && !p.grossCentavos);

const CHANGED = 'The numbers changed since you opened this page. Check them again.';

/** Never logs names, rates or amounts. */
@Injectable()
export class PayService {
  constructor(private prisma: PrismaService) {}

  /** Not a 403: the website signs people out on some of those. */
  private async assertOn(tenantId: string) {
    if (!(await payPlace(this.prisma, tenantId)).isOn)
      throw new NotFoundException('Staff pay is not on for this place');
  }

  // ── Pay periods ──

  async overview(tenantId: string) {
    await this.assertOn(tenantId);
    const [setting, records] = await Promise.all([
      this.setting(tenantId),
      this.records(tenantId),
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

  private async setting(tenantId: string): Promise<PeriodSetting> {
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

  /**
   * Periods with a record, one each, by its last version. A reopened one stays until it is locked again
   * or a locked period with other dates has taken its days.
   */
  private taken(records: StoredRecord[]): PeriodItem[] {
    const locked = records.filter((r) => r.status === 'APPROVED');
    const reopened: StoredRecord[] = [];
    for (const r of records)
      if (
        r.status === 'REOPENED' &&
        ![...locked, ...reopened].some((other) => overlaps(other, r))
      )
        reopened.push(r);
    return [...locked, ...reopened].map(({ from, to, status }) => ({
      from,
      to,
      status,
    }));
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
      : this.draft(tenantId, period);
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
    }));
    return {
      from,
      to,
      record: viewOfRecord(record),
      versions: await this.versions(tenantId, record),
      people,
      totals: totalsOf(people),
      problems: [],
      isEmpty: isEmpty(people),
      fingerprint: '',
      changedSince:
        record.status === 'APPROVED'
          ? await this.changedSince(tenantId, record, people)
          : [],
    };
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

  private async draft(tenantId: string, period: Period): Promise<PeriodView> {
    const { from, to } = period;
    const [hours, rates, accepted, setting, records] = await Promise.all([
      readHours(this.prisma, tenantId, { from, to }),
      this.prisma.payRate.findMany({ where: { tenantId } }),
      this.prisma.payAcceptedDay.findMany({
        where: { tenantId, date: { gte: from, lte: to } },
      }),
      this.setting(tenantId),
      this.records(tenantId),
    ]);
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
    const people: PayLine[] = hours.people.map((p) => {
      const days = daysOf.get(p.memberId) ?? [];
      const own = ratesIn(
        rates.filter((r) => r.memberId === p.memberId),
        from,
        to,
      );
      const { days: daysWorked, ...sums } = estimate(
        days.map((d) => ({ ...d, missingTapOut: d.missingTapOut || d.inNow })),
        own,
      );
      return { ...p, daysWorked, ...sums, rates: own, days };
    });
    return {
      from,
      to,
      record: null,
      versions: records
        .filter((r) => r.from === from && r.to === to)
        .map(viewOfRecord),
      people,
      totals: totalsOf(people),
      problems: this.problems(period, setting, records, people),
      isEmpty: isEmpty(people),
      fingerprint: createHash('sha256')
        .update(JSON.stringify(people))
        .digest('hex'),
      changedSince: [],
    };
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
        `Still in now: ${inNow.map((p) => p.name).join(', ')}. Lock it after they tap out.`,
      );
    const missing = people
      .flatMap((p) => p.days)
      .filter((d) => d.missingTapOut && !d.accepted).length;
    if (missing)
      problems.push(
        `${missing} missing tap ${missing === 1 ? 'out' : 'outs'} to fix or accept.`,
      );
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
    const before = await this.prisma.eventCorrection.count(corrections());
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
      if ((await tx.eventCorrection.count(corrections())) !== before)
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
          lines: {
            createMany: {
              data: draft.people.map((p) => ({
                ...p,
                rates: p.rates as unknown as Prisma.InputJsonValue,
                days: p.days as unknown as Prisma.InputJsonValue,
              })),
            },
          },
        },
        select: { id: true },
      });
      return record.id;
    });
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
    const { count } = await this.prisma.payRecord.updateMany({
      where: { id, tenantId, status: 'APPROVED' },
      data: {
        status: 'REOPENED',
        reopenedAt: new Date(),
        reopenedById: userId,
        reopenedByName: await this.nameOf(userId),
        reopenReason: reason,
      },
    });
    if (!count) throw new ConflictException('This period is already reopened');
    return this.draft(tenantId, this.dates(record));
  }

  // ── Rates ──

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
        `The rate can be at most ₱${(HIGHEST_RATE[unit] / 100).toLocaleString('en-US')} per ${unit === 'HOUR' ? 'hour' : 'day'}`,
      );
    const person = await this.prisma.gymMemberProfile.findFirst({
      where: { userId: memberId, tenantId },
      select: { isStaff: true },
    });
    const { isPaid } = await payPlace(this.prisma, tenantId);
    if (!person || !isPaid(person))
      throw new NotFoundException('Person not found');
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

  private async nameOf(userId: string): Promise<string> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { firstName: true, lastName: true },
    });
    return `${user?.firstName ?? ''} ${user?.lastName ?? ''}`.trim() || 'Unknown';
  }
}
