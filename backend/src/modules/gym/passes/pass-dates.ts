import {
  HOURS_UTC_OFFSET_MINUTES,
  localDateOf,
} from '../../access/hours-report';

/**
 * THE rule for how long a pass lasts. A pass is stored as two dates (no time) and is good through
 * the whole of its end date, Manila time: it stops at midnight, not at the hour it was sold.
 *
 * Dates are kept the way Prisma reads a DATE column: midnight UTC of the calendar date.
 */
export const DAY_MS = 24 * 60 * 60 * 1000;
const OFFSET_MS = HOURS_UTC_OFFSET_MINUTES * 60 * 1000;

/** The Manila calendar date of an instant. */
export function passDate(at: Date | number = Date.now()): Date {
  return new Date(`${localDateOf(new Date(at))}T00:00:00.000Z`);
}

/** The last second of a calendar date in Manila. */
export function endOfPassDate(date: Date): Date {
  return new Date(date.getTime() + DAY_MS - OFFSET_MS - 1000);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

/** Is a pass with this end date still good today? */
export function isPassCurrent(
  endDate: Date,
  at: Date | number = Date.now(),
): boolean {
  return endDate.getTime() >= passDate(at).getTime();
}

/** Days left on a pass: 0 on its last day, negative once it is over. */
export function daysLeft(
  endDate: Date,
  at: Date | number = Date.now(),
): number {
  return Math.round((endDate.getTime() - passDate(at).getTime()) / DAY_MS);
}

/** A new period starts where the current pass ends, or today when there is none. */
export function nextPassStart(
  currentEnd: Date | null | undefined,
  at: Date | number = Date.now(),
): Date {
  return currentEnd && isPassCurrent(currentEnd, at)
    ? currentEnd
    : passDate(at);
}
