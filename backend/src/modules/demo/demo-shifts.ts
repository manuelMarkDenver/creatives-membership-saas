/**
 * Made-up taps of people at work and of members on a visit, for demo places. Pure, like demo-history.ts:
 * seeded random, clock passed in, nothing after `now`. What kind of day it was is decided in demo-work.ts.
 */
import { localDayStart } from '../access/hours-report';
import { addDays } from '../pay/pay-periods';
import type { DemoActivity, DemoEvent, DemoPerson } from './demo-history';
import { seededRandom } from './demo-random';
import type { WorkedDay } from './demo-work';

const MIN = 60 * 1000;
const isWeekend = (date: string) => [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());

export interface WorkerPerson extends DemoPerson {
  /** Comes and goes as they like. */
  flexible: boolean;
}

export interface ShiftOptions {
  days: WorkedDay[];
  /** People who come when they like. */
  flexible: DemoPerson[];
  isFreeDay: (date: string) => boolean;
  /** The place's staff breaks. */
  breaks: DemoActivity[];
  /** What people do there besides breaks, such as a meeting. */
  activities: DemoActivity[];
  from: string;
  to: string;
  now: Date;
  seed: number;
}

/** A tap out that was forgotten and added later on Hours. */
export interface FixedTapOut {
  memberId: string;
  branchId: string;
  date: string;
  at: Date;
}

const eventMaker = (events: DemoEvent[], person: DemoPerson, start: Date) => {
  const base = { gymId: person.branchId, cardUid: person.cardUid, memberId: person.memberId };
  const at = (minutes: number) => new Date(start.getTime() + minutes * MIN);
  return {
    at,
    tap: (minutes: number) =>
      events.push({ ...base, type: 'ACCESS_ALLOW', createdAt: at(minutes), meta: { source: 'demo' } }),
    pause: (a: DemoActivity, from: number, to: number) => {
      const meta = { source: 'demo', activityId: a.id, activityCode: a.code, activityName: a.name };
      events.push({ ...base, type: 'ACTIVITY_START', createdAt: at(from), meta });
      events.push({ ...base, type: 'ACTIVITY_END', createdAt: at(to), meta });
    },
  };
};

const upTo = (events: DemoEvent[], now: Date) =>
  events
    .filter((e) => e.createdAt.getTime() <= now.getTime())
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

/** Working days: in a little before the start, lunch, sometimes coffee, a meeting or an errand, out after the end. */
export function generateShifts(o: ShiftOptions): { events: DemoEvent[]; fixed: FixedTapOut[] } {
  const rnd = seededRandom(o.seed);
  const between = (lo: number, hi: number) => Math.round(lo + rnd() * (hi - lo));
  const find = (code: string) => o.breaks.find((b) => b.code === code);
  const lunch = find('staff-lunch');
  const coffee = find('staff-coffee-break');
  const outside = find('staff-work-outside');
  const events: DemoEvent[] = [];
  const fixed: FixedTapOut[] = [];

  for (const { person, date, startsAt, span, breakMinutes, story, isOld } of o.days) {
    const { at, tap, pause } = eventMaker(events, person, startsAt);
    const isLate = story === 'late' || (isOld && story === 'normal' && rnd() < 0.04);
    const half = (span - breakMinutes) / 2;
    const came = isLate ? between(12, 34) : -between(1, 9);
    tap(came);
    if (coffee && rnd() < 0.4) {
      const s = between(105, 150);
      pause(coffee, s, s + between(8, 17));
    }
    if (story === 'morning-only') {
      tap(half + rnd() * 0.9);
      continue;
    }
    if (lunch) {
      const s = half + between(0, 6);
      // Whoever came early takes that much longer, so a normal day is 8 hours and no minutes of overtime
      pause(lunch, s, s + Math.max(breakMinutes, 58) + Math.max(0, -came) + between(0, 4));
    }
    if (story !== 'early') {
      const what = rnd();
      const s = half + breakMinutes + between(25, 60);
      if (o.activities.length && what < 0.3) pause(o.activities[Math.floor(rnd() * o.activities.length)], s, s + between(25, 60));
      else if (outside && what > 0.9) pause(outside, s, s + between(40, 85));
    }
    const out = story === 'early' ? span - between(55, 95) : span + (story === 'overtime' ? between(95, 150) : rnd() < 0.05 ? between(2, 14) : rnd() * 0.9);
    if (story === 'fixed') fixed.push({ memberId: person.memberId, branchId: person.branchId, date, at: at(span + 5) });
    else if (story !== 'forgot') tap(out);
  }

  for (let date = o.from; date <= o.to; date = addDays(date, 1))
    for (const person of o.flexible) {
      if (isWeekend(date) || o.isFreeDay(date) || rnd() < 0.35) continue;
      const { tap } = eventMaker(events, person, localDayStart(date));
      const start = between(9 * 60, 11 * 60);
      tap(start);
      tap(start + between(150, 420));
    }
  return { events: upTo(events, o.now), fixed };
}

export interface Visitor extends DemoPerson {
  /** Days their pass was good, first and last. Without any: always. */
  good?: { from: string; to: string }[];
}

/** How likely someone comes, Sunday first: busy on Monday, Wednesday and Saturday, quiet on Sunday. */
const VISITS = [0.12, 0.55, 0.36, 0.48, 0.34, 0.3, 0.5];

/** Gym visits: about three a week, an hour or so, mornings and evenings the busiest. */
export function generateVisits(o: { people: Visitor[]; from: string; to: string; now: Date; seed: number }): DemoEvent[] {
  const rnd = seededRandom(o.seed);
  const between = (lo: number, hi: number) => Math.round(lo + rnd() * (hi - lo));
  const events: DemoEvent[] = [];
  for (let date = o.from; date <= o.to; date = addDays(date, 1))
    for (const person of o.people) {
      if (person.good && !person.good.some((g) => g.from <= date && date <= g.to)) continue;
      if (rnd() >= VISITS[new Date(`${date}T00:00:00Z`).getUTCDay()]) continue;
      const part = rnd();
      const start =
        part < 0.35 ? between(6 * 60, 9 * 60) : part < 0.5 ? between(10 * 60, 15 * 60) : between(16 * 60 + 30, 19 * 60 + 30);
      const { tap } = eventMaker(events, person, localDayStart(date));
      tap(start);
      tap(start + between(45, 110));
    }
  return upTo(events, o.now);
}
