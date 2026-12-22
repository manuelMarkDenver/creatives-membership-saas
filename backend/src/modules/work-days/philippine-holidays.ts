/**
 * The nationwide Philippine holidays of 2026 and 2027, as data. A place can add its own days or leave one out.
 *
 * Where it comes from:
 * - A proclamation of the President says each year which days they are, and of what kind.
 * - Read on 2026-12-22 as full text on lawphil.net, the law library of the Arellano Law Foundation. The Official
 *   Gazette itself (officialgazette.gov.ph) refuses programs, so nobody has compared it with the signed paper
 *   yet: do that in a browser before confirming the list.
 * - Lawphil's copy of the 2027 list misses the heading above Chinese New Year, Black Saturday, All Souls' Day and
 *   Christmas Eve, so there they seem to be working days. They are "Additional Special (Non-Working) Days": the
 *   proclamation's own reasons say so, and so do GMA News and the Inquirer, which printed the list with it.
 *
 * How to keep this right:
 * - The two Eid days are declared a week or so ahead, each by its own proclamation. Until then they are in
 *   `HOLIDAYS_TO_COME`, without a date, because a guess would pay someone wrongly.
 * - A later proclamation can move or add a day. Check for new ones at least every month.
 */
export type HolidayKind = 'REGULAR' | 'SPECIAL' | 'SPECIAL_WORKING';

export interface PhilippineHoliday {
  /** YYYY-MM-DD */
  date: string;
  name: string;
  /** SPECIAL = special (non-working) day. SPECIAL_WORKING pays like any other day. */
  kind: HolidayKind;
  /** The proclamation, by number. */
  issuance: string;
  source: string;
}

export interface HolidayToCome {
  year: number;
  name: string;
  kind: HolidayKind;
  /** The law that makes it a holiday every year. */
  law: string;
  source: string;
}

/** The day the sources below were last opened and compared. */
export const HOLIDAYS_CHECKED_ON = '2026-12-22';
export const HOLIDAY_YEARS = [2026, 2027];

const LAWPHIL = 'https://lawphil.net/executive/proc';
const P1006 = { issuance: 'Proclamation No. 1006 (Sep 3, 2025)', source: `${LAWPHIL}/proc2025/proc_1006_2025.html` };
const P1189 = { issuance: 'Proclamation No. 1189 (Mar 12, 2026)', source: `${LAWPHIL}/proc2026/proc_1189_2026.html` };
const P1264 = { issuance: 'Proclamation No. 1264 (May 21, 2026)', source: `${LAWPHIL}/proc2026/proc_1264_2026.html` };
const P1427 = { issuance: 'Proclamation No. 1427 (Sep 8, 2026)', source: `${LAWPHIL}/proc2026/proc_1427_2026.html` };
const P1447 = { issuance: 'Proclamation No. 1447 (Sep 17, 2026)', source: `${LAWPHIL}/proc2026/proc_1447_2026.html` };

const regular = 'REGULAR' as const;
const special = 'SPECIAL' as const;
const working = 'SPECIAL_WORKING' as const;

export const PHILIPPINE_HOLIDAYS: PhilippineHoliday[] = [
  { date: '2026-01-01', name: "New Year's Day", kind: regular, ...P1006 },
  { date: '2026-02-17', name: 'Chinese New Year', kind: special, ...P1006 },
  { date: '2026-02-25', name: 'EDSA People Power Revolution Anniversary', kind: working, ...P1006 },
  { date: '2026-03-20', name: "Eid'l Fitr", kind: regular, ...P1189 },
  { date: '2026-04-02', name: 'Maundy Thursday', kind: regular, ...P1006 },
  { date: '2026-04-03', name: 'Good Friday', kind: regular, ...P1006 },
  { date: '2026-04-04', name: 'Black Saturday', kind: special, ...P1006 },
  { date: '2026-04-09', name: 'Araw ng Kagitingan', kind: regular, ...P1006 },
  { date: '2026-05-01', name: 'Labor Day', kind: regular, ...P1006 },
  { date: '2026-05-27', name: "Eid'l Adha", kind: regular, ...P1264 },
  { date: '2026-06-12', name: 'Independence Day', kind: regular, ...P1006 },
  { date: '2026-08-21', name: 'Ninoy Aquino Day', kind: special, ...P1006 },
  { date: '2026-08-31', name: 'National Heroes Day', kind: regular, ...P1006 },
  { date: '2026-11-01', name: "All Saints' Day", kind: special, ...P1006 },
  { date: '2026-11-02', name: "All Souls' Day", kind: special, ...P1006 },
  { date: '2026-11-30', name: 'Bonifacio Day', kind: regular, ...P1006 },
  { date: '2026-12-08', name: 'Feast of the Immaculate Conception of Mary', kind: special, ...P1006 },
  { date: '2026-12-24', name: 'Christmas Eve', kind: special, ...P1006 },
  { date: '2026-12-25', name: 'Christmas Day', kind: regular, ...P1006 },
  { date: '2026-12-30', name: 'Rizal Day', kind: regular, ...P1006 },
  { date: '2026-12-31', name: 'Last Day of the Year', kind: special, ...P1006 },

  { date: '2027-01-01', name: "New Year's Day", kind: regular, ...P1427 },
  { date: '2027-02-06', name: 'Chinese New Year', kind: special, ...P1427 },
  { date: '2027-02-25', name: 'EDSA People Power Revolution Anniversary', kind: working, ...P1427 },
  { date: '2027-03-25', name: 'Maundy Thursday', kind: regular, ...P1427 },
  { date: '2027-03-26', name: 'Good Friday', kind: regular, ...P1427 },
  { date: '2027-03-27', name: 'Black Saturday', kind: special, ...P1427 },
  { date: '2027-04-09', name: 'Araw ng Kagitingan', kind: regular, ...P1427 },
  { date: '2027-05-01', name: 'Labor Day', kind: regular, ...P1427 },
  { date: '2027-06-12', name: 'Independence Day', kind: regular, ...P1427 },
  { date: '2027-08-21', name: 'Ninoy Aquino Day', kind: special, ...P1427 },
  { date: '2027-08-30', name: 'National Heroes Day', kind: regular, ...P1427 },
  { date: '2027-11-01', name: "All Saints' Day", kind: special, ...P1427 },
  { date: '2027-11-02', name: "All Souls' Day", kind: special, ...P1427 },
  { date: '2027-11-30', name: 'Bonifacio Day', kind: regular, ...P1427 },
  { date: '2027-12-08', name: 'Feast of the Immaculate Conception of Mary', kind: special, ...P1427 },
  { date: '2027-12-24', name: 'Christmas Eve', kind: special, ...P1427 },
  { date: '2027-12-25', name: 'Christmas Day', kind: regular, ...P1427 },
  { date: '2027-12-30', name: 'Rizal Day', kind: regular, ...P1427 },
  { date: '2027-12-31', name: 'Last Day of the Year', kind: special, ...P1427 },
];

/** Holidays by law whose day hasn't been announced yet. */
export const HOLIDAYS_TO_COME: HolidayToCome[] = [
  { year: 2027, name: "Eid'l Fitr", kind: regular, law: 'Republic Act No. 9177', source: P1427.source },
  {
    year: 2027,
    name: "Eid'l Adha",
    kind: regular,
    law: 'Republic Act No. 9849',
    source: 'https://lawphil.net/statutes/repacts/ra2009/ra_9849_2009.html',
  },
];

/**
 * NOT nationwide, so never use these for every place: special (non-working) days for Metro Manila only. Cities,
 * towns and provinces have their own too, by separate proclamations, and those are not listed here.
 */
export const METRO_MANILA_DAYS: PhilippineHoliday[] = ['2026-11-16', '2026-11-17', '2026-11-18'].map((date) => ({
  date,
  name: '49th ASEAN Summit',
  kind: special,
  ...P1447,
}));

/** The nationwide holidays of a year. Null = the list doesn't have that year, which is not the same as none. */
export const philippineHolidays = (year: number): PhilippineHoliday[] | null =>
  HOLIDAY_YEARS.includes(year) ? PHILIPPINE_HOLIDAYS.filter((h) => h.date.startsWith(`${year}-`)) : null;
