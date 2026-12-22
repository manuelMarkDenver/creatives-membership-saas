/**
 * The Philippine percentages for overtime, night work, rest days and holidays, for employees of a private
 * business. They are minimums: a place can set higher ones, never lower.
 *
 * How to keep this right:
 * - Percentages are in hundredths of a percent (2500 = 25%), as in contributions.ts.
 * - A set counts from its `from` day to its `through` day. `through` is the last day someone checked for, NOT an
 *   end the law gives. Past it premiums.ts asks for an amount instead of guessing.
 * - To go on: look for a new DOLE labor advisory and handbook, then move `through` and `checkedOn`. If a number
 *   changed, close the old set and add a new one; never edit an old one, or days already paid change.
 *
 * How each source was read, on 2026-12-22:
 * - ORIGINAL: DOLE's own file, from its own website or as the Internet Archive saved it from there.
 * - LAW_TEXT: the full text of the law, rules or ruling on a law library's website, not on a government one.
 * - SECONDARY: news or a law or accounting firm telling what a document says. The document itself wasn't read.
 */
export type HowRead = 'ORIGINAL' | 'LAW_TEXT' | 'SECONDARY';

export interface Source {
  name: string;
  /** The document's own date, as far as it gives one. */
  date: string;
  url: string;
  read: HowRead;
}

export const SOURCES = {
  handbook: {
    name: "DOLE Handbook on Workers' Statutory Monetary Benefits, 2024 edition",
    date: '2024-09-11',
    url: 'https://nwpc.dole.gov.ph/wp-content/uploads/2024/11/Workers-Statutory-Monetary-Benefits-Handbook-2024-Edition.pdf',
    read: 'ORIGINAL',
  },
  /** Only for its examples in pesos, which the 2024 edition no longer has. */
  handbook2022: {
    name: "DOLE Handbook on Workers' Statutory Monetary Benefits, 2022 edition",
    date: '2022-02-22',
    url: 'https://web.archive.org/web/20220310070851/https://bwc.dole.gov.ph/images/Handbook/2022_02_22_Handbook_on_Workers_Statutory_Monetary_Benefits_2022_edition.pdf',
    read: 'ORIGINAL',
  },
  advisory2023: {
    name: 'DOLE Labor Advisory No. 27, series of 2022 (pay rules for 2023)',
    date: '2022-12-23',
    url: 'https://web.archive.org/web/20230330004604/https://www.dole.gov.ph/php_assets/uploads/2023/01/LA-No.-27-22-Payment-of-Wages-for-the-Regular-Holidays-and-Special-Non-WorkingDays-for-the-Year-2023.pdf',
    read: 'ORIGINAL',
  },
  advisory2026: {
    name: 'DOLE Labor Advisory No. 12, series of 2025 (pay rules for 2026), as Grant Thornton gives it',
    date: '2025',
    url: 'https://www.grantthornton.com.ph/technical-alerts/outsourcing-alert/2025/dole-labor-advisory-no-12-25/',
    read: 'SECONDARY',
  },
  advisory2027: {
    name: 'DOLE Labor Advisory No. 17, series of 2026 (pay rules for 2027), as GMA News gives it',
    date: '2026-09-30',
    url: 'https://www.gmanetwork.com/news/money/economy/1004230/dole-releases-2027-holiday-pay-rules/story/',
    read: 'SECONDARY',
  },
  laborCode: {
    name: 'Labor Code (PD 442), Book III, articles 82 to 95',
    date: '1974-05-01',
    url: 'https://lawphil.net/statutes/presdecs/pd1974/pd_442_1974.html',
    read: 'LAW_TEXT',
  },
  omnibus: {
    name: 'Omnibus Rules Implementing the Labor Code, Book III, rules I to V',
    date: 'not on the page',
    url: 'https://chanrobles.com/implementingrulesofthelaborcode3.html',
    read: 'LAW_TEXT',
  },
  asianTransmission: {
    name: 'Asian Transmission Corp. v. Court of Appeals, G.R. No. 144664 (two holidays on one day)',
    date: '2004-03-15',
    url: 'https://lawphil.net/judjuris/juri2004/mar2004/gr_144664_2004.html',
    read: 'LAW_TEXT',
  },
  wellington: {
    name: 'Wellington Investment v. Trajano, G.R. No. 114698 (what a monthly salary covers)',
    date: '1995-07-03',
    url: 'https://lawphil.net/judjuris/juri1995/jul1995/gr_114698_1995.html',
    read: 'LAW_TEXT',
  },
  leyteCooperative: {
    name: 'Leyte IV Electric Cooperative v. LEYECO IV Employees Union, G.R. No. 157775 (holiday pay not twice)',
    date: '2007-10-19',
    url: 'https://lawphil.net/judjuris/juri2007/oct2007/gr_157775_2007.html',
    read: 'LAW_TEXT',
  },
} satisfies Record<string, Source>;
type SourceKey = keyof typeof SOURCES;

/** All in hundredths of a percent. */
export interface Percentages {
  /** On top, for each hour of overtime on an ordinary day. */
  overtime: number;
  /** On top of that day's own rate, for overtime on a rest day, special day or regular holiday. */
  overtimeOnRestOrHoliday: number;
  /** On top of the rate of the hour, whatever it is, from 10 PM to 6 AM. */
  night: number;
  restDay: number;
  specialDay: number;
  /** A special day that is also the rest day: instead of the two above, not added to them. */
  specialRestDay: number;
  /** Two special days on one day, such as a city's own on a national one. 5000 makes it 150%. */
  twoSpecialDays: number;
  /** The same on a rest day: 9500 makes it 195%. */
  twoSpecialRestDay: number;
  /** A regular holiday, worked: on top of the day's pay. 10000 makes it 200%. */
  regularHoliday: number;
  /** Two regular holidays on one day, worked. 20000 makes it 300%. */
  twoRegularHolidays: number;
  /** A regular holiday that is also the rest day: on top of the holiday rate. 200% x 130% = 260%. */
  regularHolidayRestDay: number;
  /** A regular holiday without work, of a day's pay. Two on one day: twice this. */
  holidayNotWorked: number;
}

export interface PercentageRule {
  from: string;
  through: string;
  checkedOn: string;
  percentages: Percentages;
  sources: Record<keyof Percentages, SourceKey[]>;
}

/**
 * - Overtime: Labor Code art. 87; rule I, sections 8 and 9; rule IV, section 5.
 * - Night: art. 86; rule II, sections 2 to 5: 10% of the rate of that hour, overtime and holiday extras included.
 * - Rest and special days: art. 93; rule III, section 7.
 * - Two special days on one day: only in the handbook's table, pages 2 and 3, since the 2024 edition.
 * - Regular holidays: art. 94; rule IV, sections 3, 4 and 9. Two on one day: the handbook's table (300%, and 390%
 *   on a rest day) and its page 18 (200% without work); the Supreme Court agreed on the 200%.
 * - The 2026 and 2027 advisories were only read through others. They give the same numbers as the originals.
 */
export const PERCENTAGE_RULES: PercentageRule[] = [
  {
    from: '2025-01-01',
    through: '2027-12-31',
    checkedOn: '2026-12-22',
    percentages: {
      overtime: 25_00,
      overtimeOnRestOrHoliday: 30_00,
      night: 10_00,
      restDay: 30_00,
      specialDay: 30_00,
      specialRestDay: 50_00,
      twoSpecialDays: 50_00,
      twoSpecialRestDay: 95_00,
      regularHoliday: 100_00,
      twoRegularHolidays: 200_00,
      regularHolidayRestDay: 30_00,
      holidayNotWorked: 100_00,
    },
    sources: {
      overtime: ['handbook', 'laborCode', 'omnibus', 'advisory2026', 'advisory2027'],
      overtimeOnRestOrHoliday: ['handbook', 'advisory2023', 'laborCode', 'omnibus', 'advisory2026', 'advisory2027'],
      night: ['handbook', 'laborCode', 'omnibus'],
      restDay: ['handbook', 'laborCode', 'omnibus'],
      specialDay: ['handbook', 'advisory2023', 'laborCode', 'omnibus', 'advisory2026', 'advisory2027'],
      specialRestDay: ['handbook', 'advisory2023', 'laborCode', 'omnibus', 'advisory2026', 'advisory2027'],
      twoSpecialDays: ['handbook'],
      twoSpecialRestDay: ['handbook'],
      regularHoliday: ['handbook', 'advisory2023', 'laborCode', 'omnibus', 'advisory2026', 'advisory2027'],
      twoRegularHolidays: ['handbook'],
      regularHolidayRestDay: ['handbook', 'advisory2023', 'omnibus', 'advisory2026', 'advisory2027'],
      holidayNotWorked: ['handbook', 'advisory2023', 'omnibus', 'asianTransmission', 'advisory2026', 'advisory2027'],
    },
  },
];

/** The official percentages on a day. Null = nobody has checked that day. */
export const officialPercentages = (date: string): Percentages | null =>
  PERCENTAGE_RULES.find((r) => r.from <= date && date <= r.through)?.percentages ?? null;

/** What a place counts with: its own where it is higher. So a place never falls below the official ones. */
export function percentagesOn(date: string, own: Partial<Percentages> = {}): Percentages | null {
  const official = officialPercentages(date);
  if (!official) return null;
  const result = { ...official };
  for (const key of Object.keys(official) as (keyof Percentages)[])
    result[key] = Math.max(official[key], own[key] ?? 0);
  return result;
}

/** What is wrong with a percentage someone typed, or null. */
export function percentageProblem(key: keyof Percentages, value: number, date: string): string | null {
  if (!Number.isInteger(value) || value < 0 || value > 1000_00) return 'Type a percentage from 0 to 1000';
  const least = officialPercentages(date)?.[key];
  return least !== undefined && value < least ? `The least by law is ${least / 100}%` : null;
}

/** 10 PM to 6 AM: Labor Code art. 86. */
export const NIGHT_STARTS_HOUR = 22;
export const NIGHT_ENDS_HOUR = 6;
/** A normal working day: Labor Code art. 83. The handbook divides a day's pay by it to get an hour's. */
export const NORMAL_DAY_HOURS = 8;

/** Which days without work a monthly salary already pays for. Null = not known. */
export interface SalaryCovers {
  restDays: boolean | null;
  specialDays: boolean | null;
  regularHolidays: boolean | null;
}

/**
 * Working days per year, to get a day's pay from a monthly salary: salary x 12 / days. From the handbook, pages 9
 * to 11, which calls them suggestions. The law sets none for people paid above the minimum: it is what the place and its people agreed, and it
 * must be the same for everything (Trans-Asia v. NLRC, G.R. No. 118289,
 * December 13, 1999: https://lawphil.net/judjuris/juri1999/dec1999/gr_118289_1999.html).
 * - 365 = every day of the year is paid.
 * - 313 = 365 less 52 rest days. 261 = 365 less 104.
 * - 305 and 253 = the same, less 8 special days that aren't paid either.
 * - 395 = someone who works every single day, with the extras for that already in it. Extras can't be worked out
 *   from it, so it isn't on the list.
 * They count 12 regular holidays and 8 special days, as 2026 and 2027 have. With 6 special days, in the 2022 edition,
 * the last three were 307, 255 and 394.4, and older lists have 393.5: 313, 261 and 365 don't change with that.
 */
export const WORKING_DAYS_PER_YEAR: { days: number; meaning: string; covers: SalaryCovers }[] = [
  {
    days: 261,
    meaning: 'Works 5 days a week. The salary pays for holidays, not for the 2 rest days',
    covers: { restDays: false, specialDays: true, regularHolidays: true },
  },
  {
    days: 313,
    meaning: 'Works 6 days a week. The salary pays for holidays, not for the rest day',
    covers: { restDays: false, specialDays: true, regularHolidays: true },
  },
  {
    days: 365,
    meaning: 'The salary pays for every day of the year, rest days too',
    covers: { restDays: true, specialDays: true, regularHolidays: true },
  },
  {
    days: 253,
    meaning: 'As 261, but special days without work are not paid',
    covers: { restDays: false, specialDays: false, regularHolidays: true },
  },
  {
    days: 305,
    meaning: 'As 313, but special days without work are not paid',
    covers: { restDays: false, specialDays: false, regularHolidays: true },
  },
];

const UNKNOWN: SalaryCovers = { restDays: null, specialDays: null, regularHolidays: null };
/** What a salary covers with this many working days a year. A place's own number: not known, so it has to say. */
export const salaryCovers = (daysPerYear: number): SalaryCovers =>
  WORKING_DAYS_PER_YEAR.find((f) => f.days === daysPerYear)?.covers ?? UNKNOWN;

/**
 * Who the law leaves out, in short. Nothing here switches anything off: a place decides which rules it uses for
 * whom. Government staff, house helpers and close family the employer supports are left out of all of it.
 */
export const NOT_COVERED: { rules: string; who: string[]; sources: SourceKey[] }[] = [
  {
    rules: 'Overtime, rest days and special days',
    who: ['Managers and officers who decide', 'Field staff whose hours cannot be known', 'People paid by result at approved rates'],
    sources: ['handbook', 'laborCode', 'omnibus'],
  },
  {
    rules: 'Night pay',
    who: ['Shops and service places with 5 workers or fewer', 'Managers and officers who decide', 'Field staff and others nobody supervises'],
    sources: ['handbook', 'omnibus'],
  },
  {
    rules: 'Regular holidays, worked or not',
    who: ['Shops and service places with fewer than 10 workers', 'Managers and officers who decide', 'Field staff and others nobody supervises'],
    sources: ['handbook', 'laborCode', 'omnibus'],
  },
  {
    rules: 'Service incentive leave: 5 paid days a year after 1 year, unused days paid out at the end of the year',
    who: [
      'Any place with fewer than 10 workers',
      'Managers and officers who decide',
      'Field staff and others nobody supervises',
      'People who already have 5 or more days of paid vacation leave',
    ],
    sources: ['handbook', 'omnibus'],
  },
];
