import { Role } from '@prisma/client';

/** Enough of a place for the website to show its name and kind. */
const BASICS = ['id', 'name', 'slug', 'category', 'status', 'placeType', 'placeConfig', 'isDemo'];

/** An accountant sees Hours and Staff pay, so not the place's settings, billing or email addresses either. */
export function placeForLogin<T extends object | null | undefined>(role: Role | string | null, place: T): T {
  if (role !== Role.ACCOUNTANT || !place) return place;
  return Object.fromEntries(Object.entries(place).filter(([key]) => BASICS.includes(key))) as T;
}
