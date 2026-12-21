/**
 * Hours report: turns raw ACCESS_ALLOW taps into one row per person per day.
 *
 * Rules (kept deliberately simple for the household trial / office time clock):
 * - Days are local days in HOURS_TIMEZONE, not UTC.
 * - Within one person's day, taps alternate IN, OUT, IN, OUT, starting with IN.
 * - Total time is the sum of closed IN -> OUT pairs; a trailing IN adds nothing.
 * - An odd number of taps in a day means a missing tap out.
 *
 * Activities (Settings → Activities) are separate events, never IN/OUT taps:
 * - ACTIVITY START while IN opens an activity; the person stays IN, so its time is inside the total.
 * - It closes at its END, at the next activity START (a switch), or at the OUT tap.
 * - An activity still open at the end of the day adds nothing (like a trailing IN) and is flagged.
 * - START while OUT, or END with nothing open, is ignored.
 */

/** The Philippines has no daylight saving, so a fixed offset is exact. */
export const HOURS_TIMEZONE = 'Asia/Manila';
export const HOURS_UTC_OFFSET_MINUTES = 8 * 60;
export const HOURS_MAX_RANGE_DAYS = 62;

const OFFSET_MS = HOURS_UTC_OFFSET_MINUTES * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type TapDirection = 'IN' | 'OUT';

export interface HoursTapInput {
  memberId: string;
  at: Date;
  branchId: string;
}

export interface HoursActivityInput {
  memberId: string;
  at: Date;
  activityId: string;
  /** Name to show (the server passes the current name, falling back to the one in the event). */
  activityName: string;
  action: 'START' | 'END';
}

export interface HoursActivityPeriod {
  activityId: string;
  name: string;
  start: string;
  /** null = still open at the end of the day (adds no time). */
  end: string | null;
  seconds: number;
}

export interface HoursActivityTotal {
  activityId: string;
  name: string;
  seconds: number;
}

export interface HoursTap {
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
    });
  }
  const { periods, totals } = activityTime(labelled, activityEvents);
  return {
    memberId,
    date,
    firstIn: sorted.length ? sorted[0].at.toISOString() : null,
    lastOut,
    totalSeconds: Math.round(totalMs / 1000),
    tapCount: sorted.length,
    missingTapOut: sorted.length % 2 === 1,
    taps: labelled,
    activities: totals,
    activityPeriods: periods,
    openActivity: periods.some((p) => p.end === null),
  };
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
  let open: { activityId: string; name: string; startMs: number } | null = null;
  const close = (endMs: number) => {
    if (!open) return;
    periods.push({
      activityId: open.activityId,
      name: open.name,
      start: new Date(open.startMs).toISOString(),
      end: new Date(endMs).toISOString(),
      seconds: Math.round((endMs - open.startMs) / 1000),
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
      open = { activityId: ev.activityId, name: ev.activityName, startMs: item.ms };
    } else if (open) {
      close(item.ms);
    }
  }
  if (open) {
    const still = open as { activityId: string; name: string; startMs: number };
    periods.push({
      activityId: still.activityId,
      name: still.name,
      start: new Date(still.startMs).toISOString(),
      end: null,
      seconds: 0,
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
): HoursDay[] {
  const groups = new Map<string, HoursTapInput[]>();
  for (const tap of taps) {
    const key = `${tap.memberId}|${localDateOf(tap.at)}`;
    const list = groups.get(key);
    if (list) list.push(tap);
    else groups.set(key, [tap]);
  }
  // Activity events only matter on days with taps (a START needs an IN the same day).
  const activityGroups = new Map<string, HoursActivityInput[]>();
  for (const ev of activityEvents) {
    const key = `${ev.memberId}|${localDateOf(ev.at)}`;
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
