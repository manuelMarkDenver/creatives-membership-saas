import type { HolidayDay } from './holidays';

/**
 * STAND-IN until philippine-holidays.ts is there (the full 2026 and 2027 lists with their sources). It only
 * knows the holidays that are on the same date every year, so Holy Week, National Heroes Day, Eid, Chinese New
 * Year and the days a proclamation adds are missing. Same shape as that file; used only by suggestedDays() in
 * holidays.service.ts, to fill a new draft. Nothing counts until a super admin has compared and confirmed it.
 */
export type SourcedHoliday = HolidayDay & { issuance: string; source: string };

const FIXED: [string, string, HolidayDay['kind']][] = [
  ['01-01', "New Year's Day", 'REGULAR'],
  ['04-09', 'Araw ng Kagitingan', 'REGULAR'],
  ['05-01', 'Labor Day', 'REGULAR'],
  ['06-12', 'Independence Day', 'REGULAR'],
  ['08-21', 'Ninoy Aquino Day', 'SPECIAL'],
  ['11-01', "All Saints' Day", 'SPECIAL'],
  ['11-30', 'Bonifacio Day', 'REGULAR'],
  ['12-08', 'Feast of the Immaculate Conception of Mary', 'SPECIAL'],
  ['12-25', 'Christmas Day', 'REGULAR'],
  ['12-30', 'Rizal Day', 'REGULAR'],
  ['12-31', 'Last Day of the Year', 'SPECIAL'],
];

/** False: days are missing, and the page says so. */
export const IS_WHOLE_LIST = false;
export const HOLIDAYS_TO_COME: { year: number; name: string }[] = [];
export const philippineHolidays = (year: number): SourcedHoliday[] | null =>
  FIXED.map(([day, name, kind]) => ({ date: `${year}-${day}`, name, kind, issuance: '', source: '' }));
