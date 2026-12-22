import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { PayPremiumSettings, Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { byWorkDay, type TappedStretch } from '../work-days/day-marks';
import { WorkDaysService, type WorkDay } from '../work-days/work-days.service';
import { Db, PayHours, PayStretch, readHours, todayInManila } from './pay-hours';
import { holdForLocking } from './pay-lock';
import { addDays, Period } from './pay-periods';
import { personPremiums, PremiumContext } from './pay-premiums';
import type { OvertimeTickDto, PremiumSettingsDto } from './pay.dto';
import {
  officialPercentages,
  percentageProblem,
  Percentages,
  WORKING_DAYS_PER_YEAR,
} from './premium-rates';
import type { PremiumRules } from './premiums';

const RULES = [
  'overtime', 'night', 'restDay', 'specialDay', 'regularHoliday', 'holidayNotWorked', 'paidLeave', 'late', 'absent',
] as const satisfies readonly (keyof PremiumRules)[];

/** To find the last working day before a holiday: longer than any row of holidays and rest days. */
const DAYS_BEFORE = 14;

export interface PremiumSettings {
  rules: PremiumRules;
  overtimeByItself: boolean;
  needsDayBefore: boolean;
  percentages: Partial<Percentages>;
  daysPerYear: number | null;
  /** With a number of days of the place's own. Null = one of ours, or not said. */
  covers: { restDays: boolean | null; specialDays: boolean | null; regularHolidays: boolean | null } | null;
}

export interface PremiumsOfPeriod {
  of: Map<string, PremiumContext>;
  notices: string[];
  /** The same again = nothing it goes by has changed. */
  digest: string;
}

const isOurs = (days: number | null) => WORKING_DAYS_PER_YEAR.some((w) => w.days === days);

export const settingsOf = (row: PayPremiumSettings | null): PremiumSettings => ({
  rules: Object.fromEntries(RULES.map((r) => [r, row?.[r] ?? false])) as unknown as PremiumRules,
  overtimeByItself: row?.overtimeByItself ?? false,
  needsDayBefore: row?.needsDayBefore ?? true,
  percentages: (row?.percentages ?? {}) as Partial<Percentages>,
  daysPerYear: row?.daysPerYear ?? null,
  covers:
    row?.daysPerYear && !isOurs(row.daysPerYear)
      ? { restDays: row.coversRestDays, specialDays: row.coversSpecialDays, regularHolidays: row.coversRegularHolidays }
      : null,
});

export const anyOn = ({ rules }: PremiumSettings) => RULES.some((r) => rules[r]);

/** What net pay leaves out, with these switches. */
export function leftOut({ rules }: PremiumSettings, hasTax: boolean): string {
  const holidays = rules.restDay || rules.specialDay || rules.regularHoliday || rules.holidayNotWorked;
  const out = [!hasTax && 'tax', !rules.overtime && 'overtime', !rules.night && 'night pay', !holidays && 'holiday pay', '13th month'];
  return `Not included: ${out.filter(Boolean).join(', ')}.`;
}

/** What overtime, holidays, leave and lateness do to pay at a place: its settings, ticks, and what they go by. */
@Injectable()
export class PayPremiumsService {
  constructor(
    private prisma: PrismaService,
    private workDays: WorkDaysService,
  ) {}

  async settings(tenantId: string, db: Db = this.prisma): Promise<PremiumSettings> {
    return settingsOf(await db.payPremiumSettings.findUnique({ where: { tenantId } }));
  }

  async view(tenantId: string) {
    const row = await this.prisma.payPremiumSettings.findUnique({ where: { tenantId } });
    const today = todayInManila();
    return {
      ...settingsOf(row),
      changed: row?.updatedByName ? { by: row.updatedByName, at: row.updatedAt.toISOString() } : null,
      /** The least each may be, in hundredths of a percent. */
      official: officialPercentages(today),
      workingDays: WORKING_DAYS_PER_YEAR,
    };
  }

  /** Changes only what is sent. Locked periods keep their numbers; the others follow. */
  async save(tenantId: string, by: { id: string; name: string }, dto: PremiumSettingsDto) {
    const now = await this.settings(tenantId);
    const percentages = { ...now.percentages };
    const today = todayInManila();
    for (const [key, value] of Object.entries(dto.percentages ?? {}) as [keyof Percentages, unknown][]) {
      const official = officialPercentages(today);
      if (!official || !Object.hasOwn(official, key)) throw new BadRequestException(`There is no percentage called ${String(key).slice(0, 40)}`);
      if (value === null) {
        delete percentages[key];
        continue;
      }
      const problem = percentageProblem(key, value as number, today);
      if (problem) throw new BadRequestException(problem);
      percentages[key] = value as number;
    }
    const daysPerYear = dto.daysPerYear === undefined ? now.daysPerYear : dto.daysPerYear;
    const covers = dto.covers === undefined ? now.covers : dto.covers;
    const keep = daysPerYear !== null && !isOurs(daysPerYear) ? covers : null;
    const data = {
      ...Object.fromEntries(RULES.map((r) => [r, dto.rules?.[r] ?? now.rules[r]])),
      overtimeByItself: dto.overtimeByItself ?? now.overtimeByItself,
      needsDayBefore: dto.needsDayBefore ?? now.needsDayBefore,
      percentages: percentages as Prisma.InputJsonObject,
      daysPerYear,
      coversRestDays: keep?.restDays ?? null,
      coversSpecialDays: keep?.specialDays ?? null,
      coversRegularHolidays: keep?.regularHolidays ?? null,
      updatedById: by.id,
      updatedByName: by.name,
    };
    await this.prisma.payPremiumSettings.upsert({ where: { tenantId }, create: { tenantId, ...data }, update: data });
    return this.view(tenantId);
  }

  /**
   * What the pay of a period needs to know per person. `hours`: the period's own, already read. Null when
   * everything is off, so nothing more is read then.
   */
  async forPeriod(
    tenantId: string,
    period: Period,
    hours: PayHours,
    { db = this.prisma, now = new Date() }: { db?: Db; now?: Date } = {},
  ): Promise<{ settings: PremiumSettings; premiums: PremiumsOfPeriod | null }> {
    const settings = await this.settings(tenantId, db);
    if (!anyOn(settings)) return { settings, premiums: null };
    const today = todayInManila();
    const to = period.to < today ? period.to : today;
    // With fixed hours only: for flexible hours nothing here counts
    const ids = hours.people.filter((p) => !p.flexible).map((p) => p.memberId);
    const first = addDays(period.from, -DAYS_BEFORE);
    const last = addDays(period.to, 1);
    const [before, after, days, ticks, lists] = await Promise.all([
      readHours(db, tenantId, { from: first, to: addDays(period.from, -1) }),
      readHours(db, tenantId, { from: last, to: last }),
      this.workDays.daysFor(tenantId, ids, first, last, { db, now }),
      db.payOvertimeTick.findMany({
        where: { tenantId, date: { gte: period.from, lte: period.to } },
        orderBy: { date: 'asc' },
      }),
      db.holidayList.findMany({ where: { status: 'CONFIRMED' }, distinct: ['year'], select: { year: true } }),
    ]);
    const daysOf = new Map<string, WorkDay[]>();
    for (const d of days) daysOf.set(d.memberId, [...(daysOf.get(d.memberId) ?? []), d]);
    const stretchesOf = new Map<string, Tapped[]>();
    for (const d of [...before.days, ...hours.days, ...after.days])
      stretchesOf.set(d.memberId, [...(stretchesOf.get(d.memberId) ?? []), ...d.stretches.map((s) => tapped(d.date, s))]);

    const of = new Map<string, PremiumContext>(
      ids.map((id) => {
        const own = daysOf.get(id) ?? [];
        const { work, missing } = datedWork(stretchesOf.get(id) ?? [], own);
        return [
          id,
          {
            to,
            work,
            days: own.map((d) => ({ ...d, missingTapOut: missing.has(d.date) })),
            ticks: ticks
              .filter((t) => t.memberId === id)
              .map((t) => ({ date: t.date, seconds: t.seconds, by: t.tickedByName, at: t.tickedAt.toISOString() })),
            rules: settings.rules,
            percentages: settings.percentages,
            overtimeByItself: settings.overtimeByItself,
            needsDayBefore: settings.needsDayBefore,
            daysPerYear: settings.daysPerYear,
            covers: settings.covers ?? undefined,
          },
        ];
      }),
    );
    return { settings, premiums: { of, notices: this.notices(settings, period.from, to, lists.map((l) => l.year)), digest: JSON.stringify([...of]) } };
  }

  private notices({ rules }: PremiumSettings, from: string, to: string, confirmed: number[]): string[] {
    if (!rules.specialDay && !rules.regularHoliday && !rules.holidayNotWorked) return [];
    const years = [...new Set([from, to].map((d) => Number(d.slice(0, 4))))].filter((y) => !confirmed.includes(y));
    return years.map((y) => `The holidays of ${y} are not confirmed yet, so their pay is missing here. Only days this place added itself count.`);
  }

  /** Says that the overtime of a shift counts, or takes that back. */
  async tick(tenantId: string, by: { id: string; name: string }, { memberId, date, ticked }: OvertimeTickDto) {
    return this.prisma.$transaction(
      async (tx) => {
        // Nothing is locked until this is done
        await holdForLocking(tx, tenantId);
        const locked = await tx.payRecord.count({
          where: { tenantId, status: 'APPROVED', from: { lte: date }, to: { gte: date } },
        });
        if (locked) throw new ConflictException('This period is locked. Reopen it to change overtime.');
        if (!ticked) {
          await tx.payOvertimeTick.deleteMany({ where: { tenantId, memberId, date } });
          return { ticked: false };
        }
        const day = { from: date, to: date };
        const { settings, premiums } = await this.forPeriod(tenantId, day, await readHours(tx, tenantId, day), { db: tx });
        if (!settings.rules.overtime) throw new ConflictException('Overtime is off. Switch it on first.');
        if (settings.overtimeByItself) throw new ConflictException('Overtime counts by itself here, so there is nothing to tick.');
        const context = premiums?.of.get(memberId);
        if (!context) throw new NotFoundException('Person not found');
        const seconds = possibleSeconds(context, date);
        if (!seconds) throw new ConflictException('There is no overtime on that day');
        const data = { seconds, tickedById: by.id, tickedByName: by.name, tickedAt: new Date() };
        await tx.payOvertimeTick.upsert({
          where: { tenantId_memberId_date: { tenantId, memberId, date } },
          create: { tenantId, memberId, date, ...data },
          update: data,
        });
        return { ticked: true };
      },
      { timeout: 20_000 },
    );
  }
}

/** Overtime goes by hours and schedule only: no rate is needed for it. */
function possibleSeconds(c: PremiumContext, date: string): number {
  const anyone = { rates: [], startsOn: null, endsOn: null, flexible: false };
  const found = personPremiums(c, anyone, date, 0, () => undefined, []).seconds.get(date);
  return found ?? 0;
}

type Tapped = TappedStretch & { paid: PayStretch['paid'] };
const tapped = (date: string, s: PayStretch): Tapped => ({
  date,
  start: new Date(s.startsAt),
  end: s.endsAt ? new Date(s.endsAt) : null,
  paid: s.paid,
});

/**
 * Paid time on the working day it belongs to, which is the day its marks are on: someone who comes to the 10 PM
 * shift at 12:30 AM is on the next day on Hours. And the days with a tap out missing.
 */
function datedWork(stretches: Tapped[], days: WorkDay[]) {
  const times = new Map(
    days.flatMap(({ date, schedule: s }) =>
      s ? [[date, { ...s, startsAt: new Date(s.startsAt), endsAt: new Date(s.endsAt) }] as const] : [],
    ),
  );
  const byDay = byWorkDay(stretches, (d) => times.get(d) ?? null, (d) => [addDays(d, -1), addDays(d, 1)]) as Map<string, Tapped[]>;
  const work: PremiumContext['work'] = [];
  const missing = new Set<string>();
  for (const [date, own] of byDay)
    for (const s of own) {
      if (!s.end) missing.add(date);
      for (const p of s.paid) work.push({ date, hoursDate: s.date, ...p });
    }
  return { work: work.sort((a, b) => a.startsAt.localeCompare(b.startsAt)), missing };
}
