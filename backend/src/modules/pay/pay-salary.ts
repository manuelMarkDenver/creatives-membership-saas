import type { PeriodSetting } from './pay-periods';
import { addDays, dayNumber, lastDayOf, monthsIn, Period } from './pay-periods';
import { Rate, rateOn, roundedShare } from './pay-money';
import { dayRange, monthName, pesos } from './pay-text';

/**
 * Fixed monthly pay, split over the pay periods of the calendar month.
 *
 * Every day of the month has a share of the salary, and the shares of a month are exactly 1:
 * - HALVES (periods twice a month, or monthly): the 1st to the 15th together are one half, the 16th to the
 *   end the other. So both paydays are half the salary in every month, February too.
 *     20,000 a month: 10,000 and 10,000.
 * - DAYS (weekly, every 2 weeks, own dates): every calendar day is the same share, and a period that crosses
 *   two months takes its days from each.
 *     31,000 a month, week of Nov 30 to Dec 6: 1/30 of November (1,033.33) + 6/31 of December (6,000.00).
 *
 * - Someone who starts or leaves inside a month gets the shares of the calendar days they were employed.
 *     20,000 a month from Dec 8: 8 of the 15 days of the first half = 5,333.33, then the full 10,000.
 * - A rate that changes inside a month: each day has the rate in force on it.
 *     20,000, then 30,000 from Dec 11: 10/15 of 10,000 + 5/15 of 15,000 = 11,666.67, then 15,000.
 * - Rounding is on the running total since the 1st, and a period gets the difference. So the periods of a
 *   month always add up to it exactly, wherever they are cut.
 *     10,000.01: 5,000.01 and 5,000.00.
 * - A month keeps the split its first locked period had (`splits`), so changing the setting halfway through
 *   a month doesn't lose or repeat days.
 */
export type MonthSplit = 'HALVES' | 'DAYS';

export const splitOf = ({ schedule }: PeriodSetting): MonthSplit =>
  schedule === 'TWICE_A_MONTH' || schedule === 'MONTHLY' ? 'HALVES' : 'DAYS';

/** Days someone was employed. Null = no start or end known. */
export interface Employment {
  startsOn: string | null;
  endsOn: string | null;
}

export const employedOn = (e: Employment, date: string) =>
  (!e.startsOn || e.startsOn <= date) && (!e.endsOn || date <= e.endsOn);

export interface Salary {
  /** Null = no day of this period has a monthly rate. */
  centavos: number | null;
  /** How it was worked out, in plain words. */
  how: string[];
}

/** A day's share, as a whole number out of `whole`. */
function sharesOf(month: string, split: MonthSplit) {
  const days = Number(lastDayOf(month).slice(8));
  const second = days - 15;
  return split === 'DAYS'
    ? { whole: days, of: () => 1 }
    : { whole: 30 * second, of: (day: number) => (day <= 15 ? second : 15) };
}

/** What counts on a day: the monthly rate in force, when they were employed. */
function monthlyOn(rates: Rate[], e: Employment, date: string): Rate | null {
  const rate = employedOn(e, date) ? rateOn(rates, date) : null;
  return rate?.unit === 'MONTH' ? rate : null;
}

export function salaryIn(
  period: Period,
  rates: Rate[],
  employment: Employment,
  splitFor: (month: string) => MonthSplit,
): Salary {
  let centavos: number | null = null;
  const how: string[] = [];
  for (const month of monthsIn(period)) {
    const split = splitFor(month);
    const { whole, of } = sharesOf(month, split);
    const first = `${month}-01`;
    const last = lastDayOf(month);
    const from = period.from > first ? period.from : first;
    const to = period.to < last ? period.to : last;
    /** The month's running total, times `whole`: to the day before the period, and to its last day. */
    let before = 0;
    let until = 0;
    const stretches: { rate: Rate; from: string; to: string }[] = [];
    for (let date = first; date <= to; date = addDays(date, 1)) {
      const rate = monthlyOn(rates, employment, date);
      const part = rate ? rate.centavos * of(Number(date.slice(8))) : 0;
      until += part;
      if (date < from) before += part;
      if (!rate || date < from) continue;
      const open = stretches.at(-1);
      if (open?.rate === rate && addDays(open.to, 1) === date) open.to = date;
      else stretches.push({ rate, from: date, to: date });
    }
    if (!stretches.length) continue;
    centavos =
      (centavos ?? 0) + roundedShare(until, whole) - roundedShare(before, whole);
    for (const s of stretches) how.push(stretchText(s, month, split));
  }
  return { centavos, how };
}

function stretchText(
  { rate, from, to }: { rate: Rate; from: string; to: string },
  month: string,
  split: MonthSplit,
): string {
  const salary = `${pesos(rate.centavos)} a month`;
  const last = lastDayOf(month);
  const days = dayNumber(to) - dayNumber(from) + 1;
  if (from === `${month}-01` && to === last)
    return `${salary}: all of ${monthName(month)}`;
  if (split === 'DAYS')
    return `${salary}: ${days} of the ${Number(last.slice(8))} days of ${monthName(month)} (${dayRange(from, to)})`;
  const halves = [
    { from: `${month}-01`, to: `${month}-15` },
    { from: `${month}-16`, to: last },
  ].flatMap((h) => {
    const a = from > h.from ? from : h.from;
    const b = to < h.to ? to : h.to;
    if (a > b) return [];
    const all = dayNumber(h.to) - dayNumber(h.from) + 1;
    const own = dayNumber(b) - dayNumber(a) + 1;
    return own === all
      ? ['half']
      : [`${own} of the ${all} days of a half (${dayRange(a, b)})`];
  });
  return `${salary}: ${halves.join(', and ')}`;
}

/** The monthly salary in force on a day; null when they are paid by the hour or day, or not at all. */
export const salaryOn = (rates: Rate[], date: string): number | null => {
  const rate = rateOn(rates, date);
  return rate?.unit === 'MONTH' ? rate.centavos : null;
};
