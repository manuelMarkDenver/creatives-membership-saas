import { BadRequestException } from '@nestjs/common';
import { localDayStart } from '../access/hours-report';
import { SHIFT_MAX_MS } from '../access/shift-days';
import { addDays, isDay } from '../pay/pay-periods';

/**
 * Work schedules without the database: what a week looks like, and which version counts on a day.
 *
 * A schedule has versions, each from a day on. The place's usual schedule and a person's own are "uses",
 * each from a day on too. A day in the past therefore always reads the same, whatever is changed for later.
 */
export interface WorkHours {
  /** HH:MM in Manila. An end that isn't after the start is on the next day. */
  start: string;
  end: string;
  /** Unpaid. */
  breakMinutes: number;
}
/** Seven, Sunday first. Null = rest day. */
export type Week = (WorkHours | null)[];

export interface ScheduleVersion {
  startsOn: string;
  days: Week;
  graceMinutes: number;
}

export interface ScheduleUse {
  startsOn: string;
  scheduleId: string | null;
  followsUsual: boolean;
}

/** The first version counts from the start: when a schedule is used is decided by its uses. */
export const FIRST_DAY = '2000-01-01';
export const DEFAULT_GRACE = 5;

const MINUTE = 60_000;
const DAY = 24 * 60;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const minuteOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
export const spanOf = ({ start, end }: Pick<WorkHours, 'start' | 'end'>) =>
  minuteOf(end) - minuteOf(start) + (end > start ? 0 : DAY);
export const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** Checks what someone typed. Throws with a sentence they can use. */
export function readWeek(value: unknown): Week {
  if (!Array.isArray(value) || value.length !== 7) throw new BadRequestException('A week has seven days');
  const week = value.map((day: unknown, i): WorkHours | null => {
    if (day === null) return null;
    const { start, end, breakMinutes } = (day ?? {}) as Partial<WorkHours>;
    const wrong = (text: string) => new BadRequestException(`${NAMES[i]}: ${text}`);
    if (typeof start !== 'string' || typeof end !== 'string' || !TIME.test(start) || !TIME.test(end))
      throw wrong('type a start and an end time');
    if (start === end) throw wrong('the start and the end are the same');
    const span = spanOf({ start, end });
    // Longer than that, a tap out the next morning isn't taken as the end of the shift (shift-days.ts)
    if (end < start && span * MINUTE > SHIFT_MAX_MS) throw wrong('a shift past midnight can be at most 13 hours');
    if (typeof breakMinutes !== 'number' || !Number.isInteger(breakMinutes) || breakMinutes < 0)
      throw wrong('type the break in whole minutes');
    if (breakMinutes >= span) throw wrong('the break is longer than the work');
    return { start, end, breakMinutes };
  });
  if (week.every((d) => !d)) throw new BadRequestException('Pick at least one working day');
  week.forEach((d, i) => {
    const next = week[(i + 1) % 7];
    if (d && next && minuteOf(d.start) + spanOf(d) > DAY + minuteOf(next.start))
      throw new BadRequestException(`${NAMES[i]} ends after ${NAMES[(i + 1) % 7]} starts`);
  });
  return week;
}

/** Of things that start on a day, the one that counts on `date`. */
export function countingOn<T extends { startsOn: string }>(items: T[], date: string): T | null {
  let found: T | null = null;
  for (const i of items) if (i.startsOn <= date && (!found || i.startsOn > found.startsOn)) found = i;
  return found;
}

/** The schedule someone has on a day: their own, else the place's usual one. Null = none. */
export function scheduleIdOn(own: ScheduleUse[], usual: ScheduleUse[], date: string): string | null {
  const mine = countingOn(own, date);
  if (mine && !mine.followsUsual) return mine.scheduleId;
  return countingOn(usual, date)?.scheduleId ?? null;
}

export interface WorkTimes {
  startsAt: Date;
  endsAt: Date;
  breakMinutes: number;
  graceMinutes: number;
  /** Without the break. */
  workMinutes: number;
}

/** The times of one day. Null = rest day. */
export function timesOn(version: ScheduleVersion, date: string): WorkTimes | null {
  const hours = version.days[weekdayOf(date)];
  if (!hours) return null;
  const span = spanOf(hours);
  const startsAt = new Date(localDayStart(date).getTime() + minuteOf(hours.start) * MINUTE);
  return {
    startsAt,
    endsAt: new Date(startsAt.getTime() + span * MINUTE),
    breakMinutes: hours.breakMinutes,
    graceMinutes: version.graceMinutes,
    workMinutes: span - hours.breakMinutes,
  };
}

/** A day somebody picked. `ahead`: how many days after today it may be at most. */
export function readDay(value: string, today: string, ahead = 366): string {
  if (!isDay(value) || value < '2020-01-01') throw new BadRequestException('Pick a real day');
  if (value > addDays(today, ahead)) throw new BadRequestException('That day is too far ahead');
  return value;
}
