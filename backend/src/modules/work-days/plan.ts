import { addDays } from '../pay/pay-periods';
import type { Db } from '../pay/pay-hours';
import { holidaysBetween, isDayOff, type HolidayDay } from './holidays';
import { employedFrom, employedTo, workPeople, type WorkPerson } from './reach';
import { countingOn, scheduleIdOn, timesOn, type ScheduleVersion, type WorkTimes } from './schedule-rules';

/** What someone's day should be, before looking at any tap. */
export interface PlannedDay {
  /** Null on a rest day, and without a schedule. */
  times: WorkTimes | null;
  /** Free by their schedule. False without a schedule: then nobody knows. */
  restDay: boolean;
  holidays: HolidayDay[];
}

/** Not employed on that day, or flexible hours: nothing is expected and nothing counts. */
const NOTHING: PlannedDay = { times: null, restDay: false, holidays: [] };

export const datesBetween = (from: string, to: string) => {
  const dates: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  return dates;
};

/** A day they are expected at work: not a rest day, and not a holiday nobody has to work. */
export const isWorkingDay = (day: PlannedDay) => !!day.times && !day.holidays.some(isDayOff);

export interface Plan {
  people: Map<string, WorkPerson>;
  dayOf: (memberId: string, date: string) => PlannedDay;
  /** Anyone has a schedule on any of these days. */
  hasSchedules: boolean;
}

export async function loadPlan(db: Db, tenantId: string, memberIds: string[], from: string, to: string): Promise<Plan> {
  const [people, uses, holidays] = await Promise.all([
    workPeople(db, tenantId, memberIds),
    db.workScheduleUse.findMany({
      where: { tenantId, startsOn: { lte: to }, OR: [{ memberId: null }, { memberId: { in: memberIds } }] },
    }),
    holidaysBetween(db, tenantId, from, to),
  ]);
  const ids = [...new Set(uses.flatMap((u) => u.scheduleId ?? []))];
  const rows = ids.length ? await db.workScheduleVersion.findMany({ where: { scheduleId: { in: ids } } }) : [];
  const versions = new Map<string, ScheduleVersion[]>(ids.map((id) => [id, []]));
  for (const { scheduleId, startsOn, days, graceMinutes } of rows)
    versions.get(scheduleId)!.push({ startsOn, days: days as unknown as ScheduleVersion['days'], graceMinutes });

  const usual = uses.filter((u) => !u.memberId);
  const byId = new Map(people.map((p) => [p.userId, p]));
  const own = new Map(people.map((p) => [p.userId, uses.filter((u) => u.memberId === p.userId)]));
  const dayOf = (memberId: string, date: string): PlannedDay => {
    const person = byId.get(memberId);
    if (!person || person.flexibleHours) return NOTHING;
    const [first, last] = [employedFrom(person), employedTo(person)];
    if ((first && date < first) || (last && date > last)) return NOTHING;
    const scheduleId = scheduleIdOn(own.get(memberId) ?? [], usual, date);
    const version = scheduleId ? countingOn(versions.get(scheduleId) ?? [], date) : null;
    const times = version && timesOn(version, date);
    return { times, restDay: !!version && !times, holidays: holidays.get(date) ?? [] };
  };
  return { people: byId, dayOf, hasSchedules: ids.length > 0 };
}
