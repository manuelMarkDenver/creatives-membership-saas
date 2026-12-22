import type { HoursReport, HoursRow } from './hours.service';

/**
 * Dashboard for places that track who is in, not money (office, home...). Built from the same
 * Hours report as the Hours page, so corrections (EventCorrection) count here too.
 */

export const MISSING_TAP_OUT_DAYS = 7;

export interface PresencePerson {
  memberId: string;
  name: string;
  nickname: string | null;
  isStaff: boolean;
}

export interface PresenceDashboard {
  timezone: string;
  /** Today, local (YYYY-MM-DD). */
  date: string;
  /** First day of "this week" (Monday, local). */
  weekFrom: string;
  /** First day looked at for missing tap outs. */
  missingFrom: string;
  /** The place's names for IN / OUT. */
  labels: { in: string; out: string };
  /** In right now: today's last tap was an IN (or last night's, on a shift past midnight). */
  inNow: (PresencePerson & {
    /** Their last IN today. */
    since: string;
    /** The activity they are in now (started, not ended), or null. */
    activity: { name: string; since: string } | null;
  })[];
  /** Everyone who tapped today. */
  today: (PresencePerson & {
    firstIn: string | null;
    lastOut: string | null;
    totalSeconds: number;
    isIn: boolean;
  })[];
  /** Closed hours per person, Monday to today. */
  week: (PresencePerson & { totalSeconds: number; days: number })[];
  /** Earlier days (not today) that end on an IN. */
  missingTapOuts: (PresencePerson & { date: string })[];
}

/** YYYY-MM-DD plus n days. */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week of `date` (YYYY-MM-DD). */
export function mondayOf(date: string): string {
  const day = new Date(`${date}T00:00:00.000Z`).getUTCDay(); // 0 = Sunday
  return addDays(date, -((day + 6) % 7));
}

/** The range the dashboard needs from the Hours report: this week and the missing tap out days. */
export function presenceRange(today: string): { from: string; to: string } {
  const weekFrom = mondayOf(today);
  const missingFrom = addDays(today, -(MISSING_TAP_OUT_DAYS - 1));
  return { from: weekFrom < missingFrom ? weekFrom : missingFrom, to: today };
}

const person = (r: HoursRow): PresencePerson => ({
  memberId: r.memberId,
  name: r.name,
  nickname: r.nickname,
  isStaff: r.isStaff,
});
const byName = (a: PresencePerson, b: PresencePerson) =>
  a.name.localeCompare(b.name);

export function buildPresenceDashboard(
  report: HoursReport,
  today: string,
): PresenceDashboard {
  const weekFrom = mondayOf(today);
  const missingFrom = addDays(today, -(MISSING_TAP_OUT_DAYS - 1));
  const todays = report.rows.filter((r) => r.date === today && r.tapCount > 0);

  // Someone on a night shift is in since yesterday.
  const inNow = report.rows
    .filter((r) => (r.date === today && r.missingTapOut) || r.atWork)
    .map((r) => {
      const lastIn = [...r.taps].reverse().find((t) => t.direction === 'IN');
      const open = r.activityPeriods.find((p) => p.end === null);
      return {
        ...person(r),
        since: lastIn?.at ?? (r.firstIn as string),
        activity: open ? { name: open.name, since: open.start } : null,
      };
    })
    .sort(byName);

  const todayRows = todays
    .map((r) => ({
      ...person(r),
      firstIn: r.firstIn,
      lastOut: r.lastOut,
      totalSeconds: r.totalSeconds,
      isIn: r.missingTapOut,
    }))
    .sort(
      (a, b) =>
        (a.firstIn ?? '').localeCompare(b.firstIn ?? '') || byName(a, b),
    );

  const week = new Map<
    string,
    PresencePerson & { totalSeconds: number; days: number }
  >();
  for (const r of report.rows) {
    if (r.date < weekFrom || r.date > today || r.tapCount === 0) continue;
    const w = week.get(r.memberId) ?? {
      ...person(r),
      totalSeconds: 0,
      days: 0,
    };
    w.totalSeconds += r.totalSeconds;
    w.days += 1;
    week.set(r.memberId, w);
  }

  const missingTapOuts = report.rows
    .filter((r) => r.missingTapOut && !r.atWork && r.date < today && r.date >= missingFrom)
    .map((r) => ({ ...person(r), date: r.date }))
    .sort((a, b) => b.date.localeCompare(a.date) || byName(a, b));

  return {
    timezone: report.timezone,
    date: today,
    weekFrom,
    missingFrom,
    labels: report.labels,
    inNow,
    today: todayRows,
    week: [...week.values()].sort(
      (a, b) => b.totalSeconds - a.totalSeconds || byName(a, b),
    ),
    missingTapOuts,
  };
}
