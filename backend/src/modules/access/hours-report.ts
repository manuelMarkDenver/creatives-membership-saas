/**
 * Hours report: turns raw ACCESS_ALLOW taps into one row per person per day.
 *
 * Rules (kept deliberately simple for the household trial / office time clock):
 * - Days are local days in HOURS_TIMEZONE, not UTC.
 * - Within one person's day, taps alternate IN, OUT, IN, OUT, starting with IN.
 * - Total time is the sum of closed IN -> OUT pairs; a trailing IN adds nothing.
 * - An odd number of taps in a day means a missing tap out.
 * - For people who work shifts a day can run past midnight: see shift-days.ts.
 *
 * Activities (Settings → Activities) are separate events, never IN/OUT taps:
 * - ACTIVITY START while IN opens an activity; the person stays IN, so its time is inside the total.
 * - It closes at its END, at the next activity START (a switch), or at the OUT tap.
 * - An activity still open at the end of the day adds nothing (like a trailing IN) and is flagged.
 * - START while OUT, or END with nothing open, is ignored.
 *
 * Staff breaks are activities with rules: whether the time is paid and how long it should last.
 * - Paid time is the total without the unpaid breaks. A break still open at the OUT tap ends there.
 * - After a trailing IN nothing counts yet, so an unpaid break there takes nothing off either.
 * - Too short or too long is only marked.
 */

import { SHIFT_MAX_MS, shiftDays } from './shift-days';

/** The Philippines has no daylight saving, so a fixed offset is exact. */
export const HOURS_TIMEZONE = 'Asia/Manila';
export const HOURS_UTC_OFFSET_MINUTES = 8 * 60;
export const HOURS_MAX_RANGE_DAYS = 62;

const OFFSET_MS = HOURS_UTC_OFFSET_MINUTES * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Why someone tapped out before the end of their shift. */
export const LEAVE_REASONS = ['SICK', 'EMERGENCY', 'PERSONAL'] as const;
export type LeaveReason = (typeof LEAVE_REASONS)[number];
/** null for anything unknown. */
export const leaveReasonOf = (value: unknown): LeaveReason | null => LEAVE_REASONS.find((r) => r === value) ?? null;

export type TapDirection = 'IN' | 'OUT';

/** Set on events that come through corrections (hours-corrections.ts); absent in plain reports. */
export interface HoursEditInfo {
  /** "e:<eventId>" (an original) or "c:<correctionId>" (added on the web): what a correction targets. */
  ref?: string;
  /** Its time was changed, or it was added on the web. */
  edited?: boolean;
  /** The time it really had; null = added on the web. Only set when edited. */
  originalAt?: string | null;
}

export interface HoursTapInput {
  memberId: string;
  at: Date;
  branchId: string;
  ref?: string;
  edited?: boolean;
  originalAt?: Date | null;
  leaveReason?: LeaveReason | null;
}

/** The rules of a staff break. A normal activity is paid and has no limits. */
export interface BreakRules {
  paid: boolean;
  minMinutes: number | null;
  maxMinutes: number | null;
}

export interface HoursActivityInput {
  memberId: string;
  at: Date;
  activityId: string;
  /** Name to show (the server passes the current name, falling back to the one in the event). */
  activityName: string;
  action: 'START' | 'END';
  ref?: string;
  edited?: boolean;
  rules?: BreakRules;
}

export interface HoursActivityPeriod {
  activityId: string;
  name: string;
  start: string;
  /** null = still open at the end of the day (adds no time). */
  end: string | null;
  seconds: number;
  paid: boolean;
  /** Outside the length the place set for it. null = fine, no limits, or not ended. */
  mark: 'SHORT' | 'LONG' | null;
  /** The START event (a correction target). */
  startRef?: string;
  /** The END event, when an END closed it (not an OUT tap or the next START). */
  endRef?: string;
  /** Its START or END was changed or added on the web. */
  edited?: boolean;
}

export interface HoursActivityTotal {
  activityId: string;
  name: string;
  seconds: number;
}

export interface HoursTap extends HoursEditInfo {
  at: string;
  direction: TapDirection;
  branchId: string;
}

export interface HoursDay {
  memberId: string;
  /** Local date, YYYY-MM-DD in HOURS_TIMEZONE. */
  date: string;
  firstIn: string | null;
  lastOut: string | null;
  totalSeconds: number;
  /** The part of totalSeconds that is paid: without the staff breaks that aren't. */
  paidSeconds: number;
  /** The rest of totalSeconds: the unpaid breaks in it. */
  unpaidSeconds: number;
  /** The day ended with someone leaving early, and why. */
  leaveReason: LeaveReason | null;
  tapCount: number;
  missingTapOut: boolean;
  taps: HoursTap[];
  /** Closed time per activity this day (inside totalSeconds). Empty when no activities were used. */
  activities: HoursActivityTotal[];
  activityPeriods: HoursActivityPeriod[];
  /** An activity was still open at the end of the day. */
  openActivity: boolean;
}

/** Local calendar date (YYYY-MM-DD) of an instant in HOURS_TIMEZONE. */
export function localDateOf(at: Date): string {
  return new Date(at.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}

/** UTC instant at which the given local date starts (00:00 in HOURS_TIMEZONE). */
export function localDayStart(date: string): Date {
  if (!DATE_RE.test(date)) throw new Error(`Invalid date: ${date}`);
  const utcMidnight = Date.parse(`${date}T00:00:00.000Z`);
  if (
    Number.isNaN(utcMidnight) ||
    new Date(utcMidnight).toISOString().slice(0, 10) !== date
  ) {
    throw new Error(`Invalid date: ${date}`);
  }
  return new Date(utcMidnight - OFFSET_MS);
}

/**
 * The [start, end) UTC window covering local dates from..to inclusive.
 * Throws if the dates are invalid, reversed, or longer than maxDays.
 */
export function rangeWindow(
  from: string,
  to: string,
  maxDays = HOURS_MAX_RANGE_DAYS,
): { start: Date; end: Date; days: number } {
  const start = localDayStart(from);
  const end = new Date(localDayStart(to).getTime() + DAY_MS);
  const days = Math.round((end.getTime() - start.getTime()) / DAY_MS);
  if (days < 1) throw new Error('"from" must be on or before "to"');
  if (days > maxDays) {
    throw new Error(`Date range is limited to ${maxDays} days`);
  }
  return { start, end, days };
}

/** Pairs one person's taps for one day (any order in; sorted by time). */
export function summariseDay(
  memberId: string,
  date: string,
  taps: HoursTapInput[],
  activityEvents: HoursActivityInput[] = [],
): HoursDay {
  const sorted = [...taps].sort((a, b) => a.at.getTime() - b.at.getTime());
  let totalMs = 0;
  let lastOut: string | null = null;
  const labelled: HoursTap[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const tap = sorted[i];
    const direction: TapDirection = i % 2 === 0 ? 'IN' : 'OUT';
    if (direction === 'OUT') {
      totalMs += tap.at.getTime() - sorted[i - 1].at.getTime();
      lastOut = tap.at.toISOString();
    }
    labelled.push({
      at: tap.at.toISOString(),
      direction,
      branchId: tap.branchId,
      ...(tap.ref !== undefined && { ref: tap.ref }),
      ...(tap.edited && {
        edited: true,
        originalAt: tap.originalAt ? tap.originalAt.toISOString() : null,
      }),
    });
  }
  const { periods, totals } = activityTime(labelled, activityEvents);
  const last = sorted.at(-1);
  const totalSeconds = Math.round(totalMs / 1000);
  const unpaidMs = periods
    .filter((p) => !p.paid && p.end && lastOut && p.end <= lastOut)
    .reduce((sum, p) => sum + Date.parse(p.end as string) - Date.parse(p.start), 0);
  const unpaidSeconds = Math.round(unpaidMs / 1000);
  return {
    memberId,
    date,
    firstIn: sorted.length ? sorted[0].at.toISOString() : null,
    lastOut,
    totalSeconds,
    paidSeconds: totalSeconds - unpaidSeconds,
    unpaidSeconds,
    leaveReason: sorted.length % 2 === 0 ? (last?.leaveReason ?? null) : null,
    tapCount: sorted.length,
    missingTapOut: sorted.length % 2 === 1,
    taps: labelled,
    activities: totals,
    activityPeriods: periods,
    openActivity: periods.some((p) => p.end === null),
  };
}

/** Compared in whole minutes, as shown, so a break that reads 15m is never marked as over 15. */
function markOf(seconds: number, rules?: BreakRules): HoursActivityPeriod['mark'] {
  const minutes = Math.round(seconds / 60);
  if (rules?.minMinutes && minutes < rules.minMinutes) return 'SHORT';
  if (rules?.maxMinutes && minutes > rules.maxMinutes) return 'LONG';
  return null;
}

/** Walks one person's day (IN/OUT taps already labelled) and cuts it into activity periods. */
function activityTime(
  taps: HoursTap[],
  events: HoursActivityInput[],
): { periods: HoursActivityPeriod[]; totals: HoursActivityTotal[] } {
  if (events.length === 0) return { periods: [], totals: [] };
  // Taps before activity events at the same instant: an IN and a START together means IN, then START.
  type Item = { ms: number; order: number; tap?: HoursTap; ev?: HoursActivityInput };
  const items: Item[] = [
    ...taps.map((tap) => ({ ms: Date.parse(tap.at), order: 0, tap })),
    ...events.map((ev) => ({ ms: ev.at.getTime(), order: 1, ev })),
  ].sort((a, b) => a.ms - b.ms || a.order - b.order);

  const periods: HoursActivityPeriod[] = [];
  let isIn = false;
  type Open = { activityId: string; name: string; startMs: number; start: HoursActivityInput };
  let open: Open | null = null;
  const refs = (start: HoursActivityInput, end?: HoursActivityInput) => ({
    ...(start.ref !== undefined && { startRef: start.ref }),
    ...(end?.ref !== undefined && { endRef: end.ref }),
    ...((start.edited || end?.edited) && { edited: true }),
  });
  const close = (endMs: number, end?: HoursActivityInput) => {
    if (!open) return;
    const seconds = Math.round((endMs - open.startMs) / 1000);
    periods.push({
      activityId: open.activityId,
      name: open.name,
      start: new Date(open.startMs).toISOString(),
      end: new Date(endMs).toISOString(),
      seconds,
      paid: open.start.rules?.paid ?? true,
      mark: markOf(seconds, open.start.rules),
      ...refs(open.start, end),
    });
    open = null;
  };

  for (const item of items) {
    if (item.tap) {
      isIn = item.tap.direction === 'IN';
      if (!isIn) close(item.ms);
      continue;
    }
    const ev = item.ev!;
    if (ev.action === 'START') {
      if (!isIn) continue;
      close(item.ms);
      open = { activityId: ev.activityId, name: ev.activityName, startMs: item.ms, start: ev };
    } else if (open) {
      close(item.ms, ev);
    }
  }
  if (open) {
    const still = open as Open;
    periods.push({
      activityId: still.activityId,
      name: still.name,
      start: new Date(still.startMs).toISOString(),
      end: null,
      seconds: 0,
      paid: still.start.rules?.paid ?? true,
      mark: null,
      ...refs(still.start),
    });
  }

  const totals = new Map<string, HoursActivityTotal>();
  for (const p of periods) {
    const t = totals.get(p.activityId);
    if (t) t.seconds += p.seconds;
    else totals.set(p.activityId, { activityId: p.activityId, name: p.name, seconds: p.seconds });
  }
  return { periods, totals: [...totals.values()] };
}

/**
 * Groups taps by person and local day, then pairs each group.
 * Rows come back newest day first, then by memberId for a stable order.
 */
export function buildHoursDays(
  taps: HoursTapInput[],
  activityEvents: HoursActivityInput[] = [],
  worksShifts: (memberId: string) => boolean = () => false,
): HoursDay[] {
  const groups = new Map<string, HoursTapInput[]>();
  const shifts = new Map<string, HoursTapInput[]>();
  for (const tap of taps) {
    if (!worksShifts(tap.memberId)) continue;
    const list = shifts.get(tap.memberId);
    if (list) list.push(tap);
    else shifts.set(tap.memberId, [tap]);
  }
  for (const [memberId, own] of shifts) {
    for (const [date, list] of shiftDays(own).days) groups.set(`${memberId}|${date}`, list);
  }
  /** The day of an activity event: that of the shift it is in, else its own. */
  const dayOf = (ev: HoursActivityInput) => {
    const own = localDateOf(ev.at);
    if (!shifts.has(ev.memberId)) return own;
    const before = localDateOf(new Date(ev.at.getTime() - SHIFT_MAX_MS));
    const during = (date: string) => {
      const list = groups.get(`${ev.memberId}|${date}`);
      const inBefore = list?.filter((t) => t.at <= ev.at).length ?? 0;
      return inBefore % 2 === 1;
    };
    return before !== own && !during(own) && during(before) ? before : own;
  };
  for (const tap of taps) {
    if (shifts.has(tap.memberId)) continue;
    const key = `${tap.memberId}|${localDateOf(tap.at)}`;
    const list = groups.get(key);
    if (list) list.push(tap);
    else groups.set(key, [tap]);
  }
  // Activity events only matter on days with taps (a START needs an IN the same day).
  const activityGroups = new Map<string, HoursActivityInput[]>();
  for (const ev of activityEvents) {
    const key = `${ev.memberId}|${dayOf(ev)}`;
    if (!groups.has(key)) continue;
    const list = activityGroups.get(key);
    if (list) list.push(ev);
    else activityGroups.set(key, [ev]);
  }
  const days: HoursDay[] = [];
  for (const [key, list] of groups) {
    const [memberId, date] = key.split('|');
    days.push(summariseDay(memberId, date, list, activityGroups.get(key) ?? []));
  }
  return days.sort((a, b) =>
    a.date === b.date
      ? a.memberId.localeCompare(b.memberId)
      : b.date.localeCompare(a.date),
  );
}
