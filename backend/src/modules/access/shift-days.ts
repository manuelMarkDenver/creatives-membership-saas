import type { Prisma } from '@prisma/client';
import { resolvePlaceType } from '../place-types/place-types';
import { localDateOf } from './hours-report';

/**
 * Shifts that run past midnight. Normally every Manila day starts OUT. For people at work a tap within
 * SHIFT_MAX_MS of their last IN closes it, also on the next day, and the time counts on the day the
 * shift began. Coming back within SHIFT_BREAK_MS (a meal) goes on with the same shift.
 *
 * Only for staff, and for everyone at time-clock places. Not at homes: a forgotten tap out in the
 * evening would read as being up all night. The tablet has the same rules (src/access/activity-flow.ts).
 */
const HOUR = 60 * 60 * 1000;
export const SHIFT_MAX_MS = 13 * HOUR;
export const SHIFT_BREAK_MS = 3 * HOUR;
/** Earlier taps needed to tell an IN from an OUT when someone works night after night. */
export const SHIFT_LOOKBACK_DAYS = 14;

export const worksShifts = (placeType: string | null | undefined, isStaff: boolean) =>
  isStaff || resolvePlaceType(placeType).group === 'time-clock';

export interface ShiftTap {
  at: Date;
}

export interface ShiftState {
  isIn: boolean;
  /** Their last tap, and the day (YYYY-MM-DD) of the shift it belongs to. */
  last: { at: Date; date: string } | null;
}

/** The day each tap counts on. `taps`: one person's, any order. Within a day they alternate from IN. */
export function shiftDays<T extends ShiftTap>(taps: T[]): { days: Map<string, T[]>; state: ShiftState } {
  const days = new Map<string, T[]>();
  const state: ShiftState = { isIn: false, last: null };
  for (const tap of [...taps].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const own = localDateOf(tap.at);
    const { last } = state;
    const gap = last ? tap.at.getTime() - last.at.getTime() : Infinity;
    const closes = state.isIn && last && (gap <= SHIFT_MAX_MS || localDateOf(last.at) === own);
    const goesOn = !state.isIn && last && gap <= SHIFT_BREAK_MS;
    const date = last && (closes || goesOn) ? last.date : own;
    state.isIn = !closes;
    state.last = { at: tap.at, date };
    const list = days.get(date);
    if (list) list.push(tap);
    else days.set(date, [tap]);
  }
  return { days, state };
}

/** Whether someone whose last tap was an IN is still in at `now`, or only forgot to tap out. */
export const maybeStillIn = (lastIn: Date, now: Date, shifts: boolean): boolean =>
  localDateOf(lastIn) === localDateOf(now) || (shifts && now.getTime() - lastIn.getTime() <= SHIFT_MAX_MS);

/** The same for someone who works shifts, from their state. */
export function stillIn(state: ShiftState, now: Date): boolean {
  return state.isIn && !!state.last && maybeStillIn(state.last.at, now, true);
}

/** Whether someone who works shifts is in just before `at`, from the taps the server has. */
export async function isAtWork(
  db: Pick<Prisma.TransactionClient, 'event'>,
  tenantId: string,
  memberId: string,
  at: Date,
): Promise<boolean> {
  const taps = await db.event.findMany({
    where: {
      type: 'ACCESS_ALLOW',
      memberId,
      gym: { tenantId },
      createdAt: { gte: new Date(at.getTime() - SHIFT_LOOKBACK_DAYS * 24 * HOUR), lt: at },
    },
    select: { createdAt: true },
  });
  return stillIn(shiftDays(taps.map((t) => ({ at: t.createdAt }))).state, at);
}
