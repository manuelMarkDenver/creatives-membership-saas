import type { PayUnit } from '@prisma/client';

/** One million pesos: no single amount or rate is above it. */
export const HIGHEST_AMOUNT = 1_000_000_00;

/**
 * A share of an amount: `total` divided by `whole`, to the nearest centavo, half a centavo up. The only place
 * in this module that rounds money, besides the percentages in contributions.ts (the same way).
 */
export const roundedShare = (total: number, whole: number) =>
  Math.floor((2 * total + whole) / (2 * whole));

/**
 * Pay from the hours. Money is whole centavos.
 *
 * - Per hour: paid time to the second x the rate.
 * - Per day: one full rate for each day worked, however long. A day is worked when it has paid time, or
 *   when they tapped in and the tap out is missing (which the owner fixes or accepts before locking).
 *   A shift past midnight is one day: the one it began on.
 * - Each day uses the rate in force on that day, so a rate that starts inside a period counts from its
 *   start date, and the days before it keep the old one. They may differ in unit too.
 * - Per month: nothing here, however many days they worked. See pay-salary.ts.
 * - Days before someone's first rate add nothing and are counted in `daysWithoutRate`.
 * - Rounded once, here, on the person's total: half a centavo goes up. Totals of a place add up rounded
 *   lines, so they match what is on the page.
 */
export interface Rate {
  unit: PayUnit;
  centavos: number;
  startsOn: string;
}

export interface WorkedDay {
  date: string;
  paidSeconds: number;
  missingTapOut: boolean;
}

export interface Estimate {
  days: number;
  paidSeconds: number;
  /** Null = no rate for any day they worked. */
  grossCentavos: number | null;
  daysWithoutRate: number;
}

export const isWorked = (day: WorkedDay) =>
  day.paidSeconds > 0 || day.missingTapOut;

/** The rate in force on a day: the latest one that has started. */
export function rateOn<T extends Rate>(rates: T[], date: string): T | null {
  let found: T | null = null;
  for (const r of rates)
    if (r.startsOn <= date && (!found || r.startsOn > found.startsOn))
      found = r;
  return found;
}

/** The rates that count somewhere in a period: the one it starts with, and those that start in it. */
export const ratesIn = (rates: Rate[], from: string, to: string): Rate[] => {
  const first = rateOn(rates, from);
  return rates
    .filter((r) => r === first || (r.startsOn > from && r.startsOn <= to))
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn))
    .map(({ unit, centavos, startsOn }) => ({ unit, centavos, startsOn }));
};

export function estimate(days: WorkedDay[], rates: Rate[]): Estimate {
  const worked = days.filter(isWorked);
  let paidSeconds = 0;
  let daysWithoutRate = 0;
  /** In centavo-seconds per hour (centavos x 3600), so nothing is lost before the one rounding. */
  let exact = 0;
  for (const day of worked) {
    paidSeconds += day.paidSeconds;
    const rate = rateOn(rates, day.date);
    if (!rate) daysWithoutRate += 1;
    else if (rate.unit !== 'MONTH')
      exact += rate.centavos * (rate.unit === 'HOUR' ? day.paidSeconds : 3600);
  }
  // Someone with a rate who didn't work is 0, not unknown.
  const known = worked.length > daysWithoutRate || (!worked.length && rates.length > 0);
  return {
    days: worked.length,
    paidSeconds,
    grossCentavos: known ? roundedShare(exact, 3600) : null,
    daysWithoutRate,
  };
}
