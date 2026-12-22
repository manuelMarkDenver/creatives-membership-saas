import type { HolidayDay } from '../work-days/holidays';
import { sameDay } from '../work-days/holidays';
import { philippineHolidays } from '../work-days/philippine-holidays';

/** WARN: a person has to look at the whole list. TO_COME: not announced yet, which is no mistake. */
export interface Check {
  state: 'OK' | 'WARN' | 'TO_COME';
  text: string;
}

const iso = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
const plus = (date: string, days: number) => new Date(Date.parse(date) + days * 24 * 3600e3).toISOString().slice(0, 10);

/** Easter Sunday of the Gregorian calendar (Meeus, Jones and Butcher). */
export function easter(year: number): string {
  const a = year % 19;
  const [b, c] = [Math.floor(year / 100), year % 100];
  const [d, e] = [Math.floor(b / 4), b % 4];
  const g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30;
  const [i, k] = [Math.floor(c / 4), c % 4];
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return iso(year, Math.floor(n / 31), (n % 31) + 1);
}

export function lastMondayOfAugust(year: number): string {
  const last = new Date(Date.UTC(year, 7, 31));
  return iso(year, 8, 31 - ((last.getUTCDay() + 6) % 7));
}

type Rule = [name: string, is: RegExp, date: (year: number) => string];
const on = (month: number, day: number) => (year: number) => iso(year, month, day);
/** Regular holidays every year on the same date: Republic Act No. 9492. */
const SAME_DATE: Rule[] = [
  ["New Year's Day", /^new year'?s day$/, on(1, 1)],
  ['Araw ng Kagitingan', /kagitingan|day of valor|bataan/, on(4, 9)],
  ['Labor Day', /^labor day$/, on(5, 1)],
  ['Independence Day', /^independence day$/, on(6, 12)],
  ['Bonifacio Day', /bonifacio/, on(11, 30)],
  ['Christmas Day', /^christmas day$/, on(12, 25)],
  ['Rizal Day', /rizal/, on(12, 30)],
];
const HEROES: Rule = ['National Heroes Day', /national heroes/, lastMondayOfAugust];
const HOLY: Rule[] = [
  ['Maundy Thursday', /maundy thursday/, (y) => plus(easter(y), -3)],
  ['Good Friday', /good friday/, (y) => plus(easter(y), -2)],
];
/** Special, so not in the law, but always the day before Easter. */
const BLACK_SATURDAY: Rule = ['Black Saturday', /black saturday/, (y) => plus(easter(y), -1)];
/** Declared each year by a proclamation of its own, a week or so ahead. */
const EID: [string, RegExp][] = [
  ["Eid'l Fitr", /fitr/],
  ["Eid'l Adha", /adha/],
];

const plain = (name: string) => name.toLowerCase().replace(/[’‘`]/g, "'").trim();
const list = (names: string[]) => [...new Set(names)].slice(0, 4).join(', ') + (new Set(names).size > 4 ? ' and more' : '');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Mar 10" */
export const shortDay = (date: string) => `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8))}`;

/**
 * What can be checked about a year's list without a person: against the law, the calendar and the proclamations
 * we have read. Each of these can fail, and then the list can't be approved without looking at every day.
 */
export function checkHolidays(year: number, days: HolidayDay[], issuance: string): Check[] {
  const check = (good: string, wrong: string[], bad: string): Check =>
    wrong.length ? { state: 'WARN', text: `${bad}: ${list(wrong)}` } : { state: 'OK', text: good };
  const find = ([, is]: Rule | [string, RegExp]) => days.filter((d) => is.test(plain(d.name)));
  /** There, but on another day than the rule says. */
  const misplaced = (rules: Rule[]) =>
    rules.flatMap((r) => find(r).filter((d) => d.date !== r[2](year)).map((d) => `${d.name} should be ${shortDay(r[2](year))}`));

  const byLaw = [...SAME_DATE, HEROES, ...HOLY];
  const known = philippineHolidays(year);
  const eid = EID.map(([name, is]) => ({ name, found: find([name, is]) }));
  const toCome = eid.filter((e) => !e.found.length).map((e) => e.name);
  const isIn = (d: HolidayDay, all: HolidayDay[]) => all.some((x) => sameDay(x, d) && x.kind === d.kind);

  const checks = [
    check(
      'All 10 regular holidays of the law are there',
      [
        ...byLaw.filter((r) => !find(r).some((d) => d.kind === 'REGULAR')).map(([name]) => name),
        ...eid.flatMap((e) => e.found.filter((d) => d.kind !== 'REGULAR').map((d) => d.name)),
      ],
      'Missing, or not a regular holiday',
    ),
    check('Holidays with a fixed date are on it', misplaced(SAME_DATE), 'Not on the usual date'),
    check('National Heroes Day is the last Monday of August', misplaced([HEROES]), 'Wrong day'),
    check('Holy Week fits Easter', misplaced([...HOLY, BLACK_SATURDAY]), 'Holy Week does not fit Easter'),
    check(
      `No day is there twice, and all are in ${year}`,
      [
        ...days.filter((d, i) => days.findIndex((x) => plain(x.name) === plain(d.name)) !== i).map((d) => `${d.name} twice`),
        ...days.filter((d) => !d.date.startsWith(`${year}-`)).map((d) => `${d.name} is not in ${year}`),
      ],
      'Look at these',
    ),
    !known
      ? ({ state: 'WARN', text: `We have not read the proclamations of ${year}, so compare every day yourself` } as const)
      : check(
          'Every day comes from a proclamation we read, and none is left out',
          [
            ...days
              .filter((d) => {
                const from = known.find((k) => sameDay(k, d) && k.kind === d.kind);
                return !from?.issuance || !issuance.includes(from.issuance);
              })
              .map((d) => d.name),
            ...known.filter((k) => !isIn(k, days)).map((k) => `${k.name} (${shortDay(k.date)}) is missing`),
          ],
          'Different from the proclamations we read',
        ),
  ];
  return toCome.length ? [...checks, { state: 'TO_COME', text: `Still to be announced: ${toCome.join(', ')}` }] : checks;
}

export const missingEid = (days: HolidayDay[]) =>
  EID.filter(([, is]) => !days.some((d) => is.test(plain(d.name)))).map(([name]) => name);
