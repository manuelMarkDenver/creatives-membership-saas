import { BadRequestException } from '@nestjs/common';
import {
  HOURS_UTC_OFFSET_MINUTES,
  localDateOf,
  localDayStart,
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

/**
 * The instants a date filter covers: whole Manila days, both ends included (`lt` is the midnight
 * after the last one). Takes a date ("2026-12-22") or any instant inside the wanted day.
 */
export function manilaDays(
  from?: string,
  to?: string,
): { gte?: Date; lt?: Date } {
  const dayStart = (value: string) => {
    try {
      return localDayStart(
        /^\d{4}-\d{2}-\d{2}$/.test(value)
          ? value
          : localDateOf(new Date(value)),
      );
    } catch {
      throw new BadRequestException(`Not a valid date: ${value}`);
    }
  };
  return {
    ...(from && { gte: dayStart(from) }),
    ...(to && { lt: new Date(dayStart(to).getTime() + DAY_MS) }),
  };
}
