/**
 * Work schedules, the place's own holidays, leave, and what each day of each worker looked like. The plan is made
 * first and the taps follow it (demo-shifts.ts), so Hours, leave and Staff pay always tell the same story.
 *
 * Who does what goes by a worker's place in the list and by their own working days: some of it in the last few,
 * so it shows on Hours on any date, and the same kinds again in the last pay period that is over, so there is a
 * locked period with everything. In the first days of a new period the current one can't have them yet.
 */
import type { HolidayKind, Prisma } from '@prisma/client';
import { localDateOf } from '../access/hours-report';
import { addDays, DEFAULT_SETTING, periodOf } from '../pay/pay-periods';
import { holidaysBetween, isDayOff as isFree, type HolidayDay } from '../work-days/holidays';
import { DEFAULT_GRACE, FIRST_DAY, timesOn, weekdayOf, type Week, type WorkHours } from '../work-days/schedule-rules';
import { clearDemoRequests, resetDemoRequests } from './demo-leave';
import type { SamplePlace } from './demo-people';
import type { WorkerPerson } from './demo-shifts';

type Tx = Prisma.TransactionClient;
const MIN = 60 * 1000;

/** What happened on a working day. "fixed" = the tap out was forgotten and added later on Hours. */
export type DayStory = 'normal' | 'late' | 'early' | 'absent' | 'forgot' | 'fixed' | 'overtime' | 'morning-only';

export interface WorkedDay {
  person: WorkerPerson;
  date: string;
  startsAt: Date;
  /** Minutes from start to end, and the unpaid break in it. */
  span: number;
  breakMinutes: number;
  story: DayStory;
  /** Long enough ago that small things may vary. */
  isOld: boolean;
}

const hours = (start: string, end: string): WorkHours => ({ start, end, breakMinutes: 60 });
/** `days`: Sunday first. */
const week = (h: WorkHours, days: string): Week => [...days].map((d) => (d === '1' ? h : null));

type ScheduleKey = 'usual' | 'late' | 'night';
interface PlaceKind {
  schedules: { key: ScheduleKey; name: string; week: Week }[];
  /** By place in the list of people with fixed hours. */
  who: ScheduleKey[];
  holidays: [past: string, upcoming: string];
}
const OFFICE: PlaceKind = {
  schedules: [
    { key: 'usual', name: 'Office hours', week: week(hours('08:00', '17:00'), '0111110') },
    { key: 'late', name: 'Late shift', week: week(hours('10:00', '19:00'), '0111110') },
  ],
  who: ['usual', 'usual', 'usual', 'usual', 'late'],
  holidays: ['Office anniversary', 'Team building day'],
};
const GYM: PlaceKind = {
  schedules: [
    { key: 'usual', name: 'Opening shift', week: week(hours('05:30', '14:30'), '0111111') },
    { key: 'late', name: 'Closing shift', week: week(hours('12:30', '21:30'), '1011111') },
    { key: 'night', name: 'Night shift', week: week(hours('22:00', '06:00'), '0111111') },
  ],
  who: ['usual', 'late', 'usual', 'late', 'night'],
  holidays: ['Gym anniversary', 'Equipment check day'],
};

const LEAVE_KINDS = [
  { key: 'incentive', name: 'Service incentive leave', paid: true, daysPerYear: 5, askAfterwards: false },
  { key: 'sick', name: 'Sick leave', paid: true, daysPerYear: 5, askAfterwards: true },
  { key: 'unpaid', name: 'Unpaid leave', paid: false, daysPerYear: null, askAfterwards: false },
] as const;
type LeaveKey = (typeof LEAVE_KINDS)[number]['key'];
export interface PlannedLeave {
  memberId: string;
  kind: LeaveKey;
  dates: string[];
  half: boolean;
  note: string;
}

type Holidays = Map<string, Pick<HolidayDay, 'kind'>[]>;

export interface WorkPlanOptions {
  people: WorkerPerson[];
  weekOf: (fixedIndex: number) => { key: ScheduleKey; week: Week };
  holidays: Holidays;
  isGym: boolean;
  from: string;
  /** First day of the pay period that isn't locked yet. A tap out can only be missing from here on. */
  openFrom: string;
  now: Date;
}

/** Everyone with fixed hours: their working days up to now, and their leave. */
export function planWork(o: WorkPlanOptions): { days: WorkedDay[]; leaves: PlannedLeave[] } {
  const today = localDateOf(o.now);
  const days: WorkedDay[] = [];
  const leaves: PlannedLeave[] = [];
  const freeOn = (date: string) => (o.holidays.get(date) ?? []).filter(isFree);

  for (const [n, person] of o.people.filter((p) => !p.flexible).entries()) {
    const { key, week } = o.weekOf(n);
    const timesOf = (date: string, anyDay = false) => {
      const own = week[weekdayOf(date)] ?? (anyDay ? week.find(Boolean)! : null);
      return own && timesOn({ startsOn: FIRST_DAY, days: Array<WorkHours>(7).fill(own), graceMinutes: DEFAULT_GRACE }, date);
    };
    const isExpected = (date: string) => !!timesOf(date) && !freeOn(date).length;
    const past: string[] = []; // newest first, only shifts that are over
    for (let d = addDays(today, -1); d >= o.from; d = addDays(d, -1))
      if (isExpected(d) && timesOf(d)!.endsAt <= o.now) past.push(d);

    const give = (kind: LeaveKey, dates: (string | undefined)[], note: string, half = false) => {
      const found = dates.filter((d): d is string => !!d).sort();
      if (found.length) leaves.push({ memberId: person.memberId, kind, dates: found, half, note });
      return found;
    };
    const lastOver = periodBefore(o.openFrom);
    const over = past.filter((d) => d >= lastOver && d < o.openFrom);
    const away = new Set<string>();
    const off = (dates: string[]) => dates.forEach((d) => away.add(d));
    const halves = new Set<string>();
    const half = (dates: string[]) => dates.forEach((d) => halves.add(d));
    if (n === 0) off(give('incentive', [over[5], over[6]], 'Family trip'));
    if (n === 1) off(give('sick', [past[2]], 'Fever'));
    if (n === 2) off(give('unpaid', [over[4]], 'Moving house'));
    if (n === 3) {
      // Paid by the hour, so paid leave is a line of its own: a salary has it already
      off(give('sick', [past[2]], 'Fever'));
      half(give('incentive', [over[6]], 'School event', true));
      let next = addDays(today, 9);
      while (!isExpected(next)) next = addDays(next, 1);
      give('incentive', [next], 'Birthday');
    }
    if (n === 4) {
      off(give('incentive', [over[7]], 'Family trip'));
      half(give('sick', [past[1]], 'Dentist', true));
    }

    const isWorked = (d: string) => !away.has(d) && !halves.has(d);
    const [recent, before] = [past.filter(isWorked), over.filter(isWorked)];
    const stories = new Map<string, DayStory>([...halves].map((d) => [d, 'morning-only']));
    // The first one told about a day wins
    const tell = (date: string | undefined, story: DayStory) => {
      if (date && !stories.has(date)) stories.set(date, story);
    };
    if (n === 0) [tell(recent[0], 'late'), tell(recent[2], 'overtime'), tell(before[2], 'late'), tell(before[3], 'overtime'), tell(before[7], 'overtime')];
    if (n === 1) {
      tell(recent[0] >= o.openFrom ? recent[0] : undefined, 'forgot');
      // On a salary, so it is taken off on the payslip
      [tell(recent[2], 'absent'), tell(before[4], 'overtime'), tell(before[6], 'absent')];
    }
    if (n === 2) {
      tell(recent[1], 'early');
      tell(before.find((d) => !stories.has(d)), 'fixed');
      [tell(recent[3], 'overtime'), tell(before[5], 'late')];
    }
    if (n === 3) [tell(recent[1], 'absent'), tell(recent[2], 'overtime'), tell(before[4], 'absent'), tell(before[2], 'overtime')];
    if (n === 4) [tell(recent[0], 'late'), tell(before[3], 'overtime'), tell(before[5], 'early')];

    // A gym stays open on special days with one at the desk, and the guard is there every night
    const onHoliday = (date: string) => {
      const free = freeOn(date);
      return o.isGym && free.length > 0 && (key === 'night' || (n === 1 && free.every((h) => h.kind === 'SPECIAL')));
    };
    // Once somebody came on their rest day
    let restDay: string | null = null;
    if (o.isGym && n === 2)
      for (let d = addDays(today, -8); !restDay && d >= o.from; d = addDays(d, -1)) if (!timesOf(d) && !freeOn(d).length) restDay = d;

    for (let date = o.from; date <= today; date = addDays(date, 1)) {
      if (away.has(date)) continue;
      const comes = isExpected(date) || (!!timesOf(date) && onHoliday(date)) || date === restDay;
      if (!comes) continue;
      const times = timesOf(date, true)!;
      // A night that began in a period that is over: with someone still in, it couldn't be locked
      if (date < o.openFrom && times.endsAt > o.now) continue;
      const story = stories.get(date) ?? 'normal';
      if (story === 'absent') continue;
      days.push({
        person, date, startsAt: times.startsAt, span: (times.endsAt.getTime() - times.startsAt.getTime()) / MIN,
        breakMinutes: times.breakMinutes, story, isOld: !!past[7] && date < past[7],
      });
    }
  }
  return { days, leaves };
}

/** The first day of the pay period that ended the day before `date`. */
function periodBefore(date: string): string {
  return periodOf(DEFAULT_SETTING, addDays(date, -1))!.from;
}

/** Month-days nobody works at a place without schedules or a holiday list. */
const DAYS_OFF = ['01-01', '05-01', '06-12', '11-01', '11-30', '12-08', '12-25', '12-30', '12-31'];

/** For a demo place without sample pay: office hours for everyone, and nothing is saved. */
export function plainWork(people: WorkerPerson[], from: string, openFrom: string, now: Date) {
  const holidays: Holidays = new Map();
  for (let d = addDays(from, -1); d <= addDays(localDateOf(now), 40); d = addDays(d, 1))
    if (DAYS_OFF.includes(d.slice(5))) holidays.set(d, [{ kind: 'REGULAR' }]);
  const isFreeDay = (date: string) => holidays.has(date);
  const { days } = planWork({ people, weekOf: () => OFFICE.schedules[0], holidays, isGym: false, from, openFrom, now });
  return { days, isFreeDay };
}

/** Makes schedules, own holidays and leave again, and gives the days they worked. */
export async function resetDemoWork(
  tx: Tx,
  place: SamplePlace,
  people: WorkerPerson[],
  { from, openFrom, now }: { from: string; openFrom: string; now: Date },
) {
  const { tenantId, isGym } = place;
  const kind = isGym ? GYM : OFFICE;
  const today = localDateOf(now);
  const by = { createdById: place.owner?.id ?? null, createdByName: place.owner?.name ?? 'Sample' };

  await clearDemoRequests(tx, tenantId);
  await tx.leave.deleteMany({ where: { tenantId } });
  await tx.leaveKind.deleteMany({ where: { tenantId } });
  await tx.placeHoliday.deleteMany({ where: { tenantId } });
  await tx.workScheduleUse.deleteMany({ where: { tenantId } });
  await tx.workSchedule.deleteMany({ where: { tenantId } });

  // Its own holidays: one that was, and one that comes. On an ordinary weekday, so it never doubles an official one.
  const official = await holidaysBetween(tx, tenantId, addDays(today, -90), addDays(today, 90));
  const ordinary = (start: string, step: 1 | -1) => {
    let d = start;
    while ([0, 1, 6].includes(weekdayOf(d)) || official.has(d)) d = addDays(d, step);
    return d;
  };
  const own: { date: string; name: string; kind: HolidayKind }[] = [
    { date: ordinary(addDays(today, -22), -1), name: kind.holidays[0], kind: 'SPECIAL' },
    { date: ordinary(addDays(today, 20), 1), name: kind.holidays[1], kind: 'SPECIAL' },
  ];
  await tx.placeHoliday.createMany({ data: own.map((h) => ({ tenantId, ...h, ...by })) });
  const holidays: Holidays = new Map(official);
  for (const h of own) holidays.set(h.date, [h]);

  const ids = new Map<ScheduleKey, string>();
  for (const [i, s] of kind.schedules.entries()) {
    const { id } = await tx.workSchedule.create({
      data: {
        tenantId, name: s.name, createdAt: new Date(now.getTime() + i),
        versions: { create: { startsOn: FIRST_DAY, days: s.week as unknown as Prisma.InputJsonArray, graceMinutes: DEFAULT_GRACE, ...by } },
      },
      select: { id: true },
    });
    ids.set(s.key, id);
  }
  const keyOf = (n: number) => kind.who[n] ?? 'usual';
  const fixed = people.filter((p) => !p.flexible);
  // From the first day with taps on: before it everyone would be absent
  await tx.workScheduleUse.createMany({
    data: [
      { tenantId, memberId: null, scheduleId: ids.get('usual')!, startsOn: from, ...by },
      ...fixed.flatMap((p, n) => (keyOf(n) === 'usual' ? [] : [{ tenantId, memberId: p.memberId, scheduleId: ids.get(keyOf(n))!, startsOn: from, ...by }])),
    ],
  });

  const plan = planWork({
    people, holidays, isGym, from, openFrom, now,
    weekOf: (n) => kind.schedules.find((s) => s.key === keyOf(n))!,
  });

  const kinds = new Map<LeaveKey, { id: string; paid: boolean }>();
  for (const [i, { key, ...data }] of LEAVE_KINDS.entries()) {
    const { id } = await tx.leaveKind.create({ data: { tenantId, ...data, createdAt: new Date(now.getTime() + i) }, select: { id: true } });
    kinds.set(key, { id, paid: data.paid });
  }
  const upcoming: { id: string; memberId: string; kindId: string; from: string; to: string; days: number; note: string }[] = [];
  for (const l of plan.leaves) {
    const share = l.half ? 0.5 : 1;
    const asked = new Date(Math.min(now.getTime(), Date.parse(`${addDays(l.dates[0], -2)}T02:15:00Z`)));
    const { id } = await tx.leave.create({
      data: {
        tenantId, memberId: l.memberId, kindId: kinds.get(l.kind)!.id, paid: kinds.get(l.kind)!.paid, from: l.dates[0], to: l.dates.at(-1)!,
        half: l.half, dayCount: l.dates.length * share, note: l.note, createdAt: asked, ...by,
        days: { create: l.dates.map((date) => ({ date, memberId: l.memberId, share })) },
      },
      select: { id: true },
    });
    if (l.dates[0] > today)
      upcoming.push({ id, memberId: l.memberId, kindId: kinds.get(l.kind)!.id, from: l.dates[0], to: l.dates.at(-1)!, days: l.dates.length * share, note: l.note });
  }
  const isFreeDay = (date: string) => (holidays.get(date) ?? []).some(isFree);
  await resetDemoRequests(tx, {
    tenantId, now, by, upcoming,
    kinds: { incentive: kinds.get('incentive')!.id, sick: kinds.get('sick')!.id },
    people: fixed.map((p, n) => {
      const { week } = kind.schedules.find((s) => s.key === keyOf(n))!;
      return { memberId: p.memberId, isWorkingDay: (date: string) => !!week[weekdayOf(date)] && !isFreeDay(date) };
    }),
  });
  return { days: plan.days, isFreeDay };
}
