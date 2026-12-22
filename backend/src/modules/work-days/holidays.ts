import { BadRequestException } from '@nestjs/common';
import { HolidayKind, type HolidayList, type PlaceHoliday } from '@prisma/client';
import type { Db } from '../pay/pay-hours';
import { isDay } from '../pay/pay-periods';

export interface HolidayDay {
  date: string;
  name: string;
  kind: HolidayKind;
}

/** Nobody has to work on these, unless the place leaves them out. */
export const isDayOff = (h: Pick<HolidayDay, 'kind'>) => h.kind !== HolidayKind.SPECIAL_WORKING;

const MAX_DAYS = 60;
export const sameDay = (a: Pick<HolidayDay, 'date' | 'name'>, b: Pick<HolidayDay, 'date' | 'name'>) =>
  a.date === b.date && a.name.toLowerCase() === b.name.toLowerCase();
export const byDate = (a: HolidayDay, b: HolidayDay) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name);

export function readHoliday(value: unknown, year?: number): HolidayDay {
  const { date, name, kind } = (value ?? {}) as Partial<HolidayDay>;
  if (typeof date !== 'string' || !isDay(date) || date < '2020') throw new BadRequestException('Pick a real day');
  if (year && !date.startsWith(`${year}-`)) throw new BadRequestException(`${date} is not in ${year}`);
  const text = typeof name === 'string' ? name.trim() : '';
  if (!text || text.length > 100) throw new BadRequestException(`Type a name for ${date}, of at most 100 characters`);
  if (!kind || !(kind in HolidayKind)) throw new BadRequestException(`Pick what kind of day ${text} is`);
  return { date, name: text, kind };
}

export function readHolidays(value: unknown[], year: number): HolidayDay[] {
  if (value.length > MAX_DAYS) throw new BadRequestException(`At most ${MAX_DAYS} days`);
  const days = value.map((d) => readHoliday(d, year)).sort(byDate);
  const twice = days.find((d, i) => days.findIndex((x) => sameDay(x, d)) !== i);
  if (twice) throw new BadRequestException(`${twice.name} is on the list twice`);
  return days;
}

export const daysOf = (list: Pick<HolidayList, 'days'>) => list.days as unknown as HolidayDay[];

/** Of each year, the list that was confirmed last. */
export function countingLists(lists: HolidayList[]): Map<number, HolidayList> {
  const byYear = new Map<number, HolidayList>();
  for (const l of lists) {
    const other = byYear.get(l.year);
    if (l.status === 'CONFIRMED' && (!other || Number(l.confirmedAt) > Number(other.confirmedAt))) byYear.set(l.year, l);
  }
  return byYear;
}

/** The list as one place has it: without the days it leaves out, with its own. */
export function forPlace(official: HolidayDay[], own: Pick<PlaceHoliday, 'date' | 'name' | 'kind'>[]): HolidayDay[] {
  const out = own.filter((o) => !o.kind);
  return [
    ...official.filter((h) => !out.some((o) => sameDay(o, h))),
    ...own.flatMap(({ date, name, kind }) => (kind ? [{ date, name, kind }] : [])),
  ].sort(byDate);
}

/** The holidays that count at a place, by date. A year without a confirmed list only has the place's own. */
export async function holidaysBetween(db: Db, tenantId: string, from: string, to: string): Promise<Map<string, HolidayDay[]>> {
  const [lists, own] = await Promise.all([
    db.holidayList.findMany({
      where: { status: 'CONFIRMED', year: { gte: Number(from.slice(0, 4)), lte: Number(to.slice(0, 4)) } },
    }),
    db.placeHoliday.findMany({ where: { tenantId, removedAt: null, date: { gte: from, lte: to } } }),
  ]);
  const official = [...countingLists(lists).values()].flatMap(daysOf).filter((h) => h.date >= from && h.date <= to);
  const days = new Map<string, HolidayDay[]>();
  for (const h of forPlace(official, own)) days.set(h.date, [...(days.get(h.date) ?? []), h]);
  return days;
}
