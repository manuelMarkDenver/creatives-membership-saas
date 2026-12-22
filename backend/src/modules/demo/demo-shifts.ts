/**
 * Made-up taps of people at work and of members on a visit, for demo places. Pure, like demo-history.ts:
 * seeded random, clock passed in, nothing after `now`.
 */
import { localDayStart } from '../access/hours-report';
import { addDays } from '../pay/pay-periods';
import { DemoActivity, DemoEvent, DemoPerson, isWeekend, seededRandom } from './demo-history';

const MIN = 60 * 1000;

/** Month-days nobody works: the regular Philippine ones with a fixed date, and usual office closures. */
const DAYS_OFF = ['01-01', '05-01', '06-12', '11-01', '11-30', '12-08', '12-25', '12-30', '12-31'];
export const isDayOff = (date: string) => isWeekend(date) || DAYS_OFF.includes(date.slice(5));

export interface WorkerPerson extends DemoPerson {
  /** Comes and goes as they like. */
  flexible: boolean;
}

export interface ShiftOptions {
  people: WorkerPerson[];
  /** The place's staff breaks. */
  breaks: DemoActivity[];
  from: string;
  to: string;
  now: Date;
  seed: number;
  /** One tap out is forgotten on a past day on or after this one, if there is such a day. */
  forgetFrom: string;
}

const eventMaker = (events: DemoEvent[], person: DemoPerson, date: string) => {
  const base = { gymId: person.branchId, cardUid: person.cardUid, memberId: person.memberId };
  const at = (minutes: number) => new Date(localDayStart(date).getTime() + minutes * MIN);
  return {
    tap: (minutes: number) =>
      events.push({ ...base, type: 'ACCESS_ALLOW', createdAt: at(minutes), meta: { source: 'demo' } }),
    pause: (a: DemoActivity, start: number, end: number) => {
      const meta = { source: 'demo', activityId: a.id, activityCode: a.code, activityName: a.name };
      events.push({ ...base, type: 'ACTIVITY_START', createdAt: at(start), meta });
      events.push({ ...base, type: 'ACTIVITY_END', createdAt: at(end), meta });
    },
  };
};

const upTo = (events: DemoEvent[], now: Date) =>
  events
    .filter((e) => e.createdAt.getTime() <= now.getTime())
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

/** Office days: in around 8, lunch, sometimes coffee or an errand outside, out after 5. */
export function generateShifts(o: ShiftOptions): DemoEvent[] {
  const rnd = seededRandom(o.seed);
  const between = (lo: number, hi: number) => Math.round(lo + rnd() * (hi - lo));
  const find = (code: string) => o.breaks.find((b) => b.code === code);
  const lunch = find('staff-lunch');
  const coffee = find('staff-coffee-break');
  const outside = find('staff-work-outside');
  const today = new Date(o.now.getTime() + 8 * 60 * MIN).toISOString().slice(0, 10);

  const days: string[] = [];
  for (let d = o.from; d <= o.to; d = addDays(d, 1)) if (!isDayOff(d)) days.push(d);
  // Someone with fixed hours: for the others a missing tap out is never a problem.
  const fixed = o.people.filter((p) => !p.flexible);
  const forgetDay = days.filter((d) => d >= o.forgetFrom && d < today).pop();
  const forgetter = fixed.length ? fixed[Math.floor(rnd() * fixed.length)] : undefined;

  const events: DemoEvent[] = [];
  for (const date of days)
    for (const person of o.people) {
      const { tap, pause } = eventMaker(events, person, date);
      const forgets = date === forgetDay && person === forgetter;
      if (person.flexible) {
        if (rnd() < 0.35) continue;
        const start = between(9 * 60, 11 * 60);
        tap(start);
        tap(start + between(150, 420));
        continue;
      }
      if (rnd() < 0.04 && !forgets) continue; // absent
      const start = rnd() < 0.12 ? between(8 * 60 + 5, 8 * 60 + 35) : between(7 * 60 + 35, 8 * 60);
      const end = between(17 * 60, 17 * 60 + 40);
      tap(start);
      if (coffee && rnd() < 0.4) {
        const s = between(9 * 60 + 45, 10 * 60 + 30);
        pause(coffee, s, s + between(8, 17));
      }
      if (lunch) {
        const s = between(12 * 60, 12 * 60 + 10);
        pause(lunch, s, s + between(58, 66));
      }
      if (outside && rnd() < 0.1) {
        const s = between(14 * 60, 14 * 60 + 45);
        pause(outside, s, s + between(40, 100));
      }
      if (!forgets) tap(end);
    }
  return upTo(events, o.now);
}

/** Gym visits: about three a week, an hour or so, mornings and evenings the busiest. */
export function generateVisits(o: { people: DemoPerson[]; from: string; to: string; now: Date; seed: number }): DemoEvent[] {
  const rnd = seededRandom(o.seed);
  const between = (lo: number, hi: number) => Math.round(lo + rnd() * (hi - lo));
  const events: DemoEvent[] = [];
  for (let date = o.from; date <= o.to; date = addDays(date, 1))
    for (const person of o.people) {
      if (rnd() >= (isWeekend(date) ? 0.3 : 0.42)) continue;
      const part = rnd();
      const start =
        part < 0.35 ? between(6 * 60, 9 * 60) : part < 0.5 ? between(10 * 60, 15 * 60) : between(16 * 60 + 30, 19 * 60 + 30);
      const { tap } = eventMaker(events, person, date);
      tap(start);
      tap(start + between(45, 110));
    }
  return upTo(events, o.now);
}
