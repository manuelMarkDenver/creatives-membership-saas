import type { PaySchedule } from '@prisma/client';

/** Pay periods. Days are plain Manila days, YYYY-MM-DD, so there are no hours or time zones here. */
export interface Period {
  from: string;
  to: string;
}

export interface PeriodSetting {
  schedule: PaySchedule;
  /** WEEKLY and TWO_WEEKS: any day a period starts on. Periods run on from it both ways. */
  firstDay: string | null;
}

export const DEFAULT_SETTING: PeriodSetting = {
  schedule: 'TWICE_A_MONTH',
  firstDay: null,
};

const DAY_MS = 24 * 60 * 60 * 1000;
export const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
const dateOf = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);

export const addDays = (date: string, days: number) =>
  dateOf(dayNumber(date) + days);

/** The last day of a month (YYYY-MM). */
export const lastDayOf = (month: string) => {
  const [year, m] = month.split('-').map(Number);
  return new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
};

/** The months (YYYY-MM) a period has days in. */
export function monthsIn({ from, to }: Period): string[] {
  const months: string[] = [];
  let month = from.slice(0, 7);
  while (month <= to.slice(0, 7)) {
    months.push(month);
    month = addDays(lastDayOf(month), 1).slice(0, 7);
  }
  return months;
}

export const daysIn = (p: Period) => dayNumber(p.to) - dayNumber(p.from) + 1;

/** A real day of the calendar: not 2026-02-30. */
export const isDay = (date: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  !Number.isNaN(dayNumber(date)) &&
  dateOf(dayNumber(date)) === date;

export const overlaps = (a: Period, b: Period) =>
  a.from <= b.to && b.from <= a.to;

/** The period a day is in. Null for own dates: the owner types those. */
export function periodOf(
  { schedule, firstDay }: PeriodSetting,
  date: string,
): Period | null {
  const month = date.slice(0, 7);
  const lastOfMonth = lastDayOf(month);
  switch (schedule) {
    case 'TWICE_A_MONTH':
      return date <= `${month}-15`
        ? { from: `${month}-01`, to: `${month}-15` }
        : { from: `${month}-16`, to: lastOfMonth };
    case 'MONTHLY':
      return { from: `${month}-01`, to: lastOfMonth };
    case 'WEEKLY':
    case 'TWO_WEEKS': {
      if (!firstDay) return null;
      const length = schedule === 'WEEKLY' ? 7 : 14;
      const since = dayNumber(date) - dayNumber(firstDay);
      const from = addDays(firstDay, Math.floor(since / length) * length);
      return { from, to: addDays(from, length - 1) };
    }
    case 'OWN_DATES':
      return null;
  }
}

/** The period today is in and the ones before it, newest first. */
export function recentPeriods(
  setting: PeriodSetting,
  today: string,
  count: number,
): Period[] {
  const periods: Period[] = [];
  let period = periodOf(setting, today);
  while (period && periods.length < count) {
    periods.push(period);
    period = periodOf(setting, addDays(period.from, -1));
  }
  return periods;
}

/**
 * What is left of a period without days that are already taken. After a change of setting a locked
 * period can cover the start of a new one: the rest can still be locked, and no day falls in between.
 */
export function without(period: Period, taken: Period[]): Period[] {
  let left = [period];
  for (const t of taken) {
    left = left.flatMap((p) => {
      if (!overlaps(p, t)) return [p];
      const parts: Period[] = [];
      if (p.from < t.from)
        parts.push({ from: p.from, to: addDays(t.from, -1) });
      if (p.to > t.to) parts.push({ from: addDays(t.to, 1), to: p.to });
      return parts;
    });
  }
  return left;
}
