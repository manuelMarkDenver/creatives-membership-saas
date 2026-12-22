import type { HolidayDay } from '../work-days/holidays';

const DAY = 24 * 3600e3;
const plus = (date: string, days: number) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Regular holidays by law, each on a day that a proclamation names a week or so ahead. */
const EIDS = [
  { key: 'fitr', name: "Eid'l Fitr", is: /fitr/i, islamic: '10/1' }, // 1 Shawwal
  { key: 'adha', name: "Eid'l Adha", is: /adha/i, islamic: '12/10' }, // 10 Dhu al-Hijjah
];
/** From four weeks before. */
const AHEAD = 28;
/** The moon can make it a day or so later than the calendar says. */
const LATE = 3;
/** A day on a list this close is that Eid. Some years have the same one twice, about 354 days apart. */
const NEAR = 15;

const ISLAMIC = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { timeZone: 'UTC', month: 'numeric', day: 'numeric' });
const hasCalendar = ISLAMIC.resolvedOptions().calendar === 'islamic-umalqura';

export interface Eid {
  key: string;
  name: string;
  is: RegExp;
  /**
   * What the calendar of Saudi Arabia expects, built into Node. Only for knowing when to remind: the real day
   * can differ, so it is never shown and never put on a list. Null: this Node doesn't have that calendar.
   */
  expected: string | null;
}

const years = new Map<number, Eid[]>();
export function eidsOf(year: number): Eid[] {
  let eids = years.get(year);
  if (!eids) {
    eids = [];
    for (let at = Date.UTC(year, 0, 1); hasCalendar && at < Date.UTC(year + 1, 0, 1); at += DAY) {
      const parts = Object.fromEntries(ISLAMIC.formatToParts(at).map((p) => [p.type, p.value]));
      const eid = EIDS.find((e) => e.islamic === `${parts.month}/${parts.day}`);
      if (eid) eids.push({ ...eid, expected: new Date(at).toISOString().slice(0, 10) });
    }
    if (!hasCalendar) eids = EIDS.map((e) => ({ ...e, expected: null }));
    years.set(year, eids);
  }
  return eids;
}

const isOn = (eid: Eid, days: HolidayDay[]) =>
  days.some((d) => eid.is.test(d.name) && (!eid.expected || Math.abs(Date.parse(d.date) - Date.parse(eid.expected)) <= NEAR * DAY));

/** The Eid days a list doesn't have: still to be announced, or already past. */
export function missingEids(year: number, days: HolidayDay[], today: string) {
  return eidsOf(year)
    .filter((e) => !isOn(e, days))
    .map((e) => ({ ...e, isPast: !!e.expected && today > plus(e.expected, LATE), isSoon: !!e.expected && today >= plus(e.expected, -AHEAD) }));
}

/** "March", or "February or March" when it is that close. Never a day. */
export function aroundMonth(expected: string): string {
  const names = [plus(expected, -LATE), plus(expected, LATE)].map((d) => MONTHS[Number(d.slice(5, 7)) - 1]);
  return [...new Set(names)].join(' or ');
}
