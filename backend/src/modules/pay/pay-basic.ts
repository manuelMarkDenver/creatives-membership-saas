import type { LineDetail, PayDayView } from './pay-line';
import { estimate, type Rate } from './pay-money';
import type { Period } from './pay-periods';
import { MonthSplit, salaryIn } from './pay-salary';
import { basicForThirteenth } from './thirteenth-month';

/**
 * Basic pay of one line of a pay period, for the 13th month. What counts is in thirteenth-month.ts.
 *
 * The 13th month goes by the day pay was earned, so a period that crosses New Year is cut: the days to December 31
 * are worked out again from what is in the line, and the rest is the other part, so together they are the whole.
 */
export interface BasicLine extends Partial<LineDetail> {
  grossCentavos: number | null;
  daysWithoutRate: number;
  rates: Rate[];
  days: PayDayView[];
}

/** Null = not known. `partOfBasic`: the ids of additions this place counts as basic pay. */
export function basicPay(line: BasicLine, partOfBasic: Set<string>): number | null {
  // Locked before there was final pay: only pay by the hours
  const basic = line.basicCentavos === undefined ? line.grossCentavos : line.basicCentavos;
  // On the list, and not paid here
  if (basic === null && line.daysWithoutRate === 0) return 0;
  return basicForThirteenth({
    basicCentavos: basic,
    daysWithoutRate: line.daysWithoutRate,
    missedCentavos: line.missed?.centavos ?? 0,
    premiums: line.premiums ?? [],
    overtime: line.overtime ?? [],
    rates: line.rates,
    additions: (line.items ?? [])
      .filter((i) => i.direction === 'ADD' && partOfBasic.has(i.benefitId))
      .map((i) => ({ name: i.name, centavos: i.employeeCentavos, partOfBasic: true })),
  }).centavos;
}

/** The part of a period in one year, and its basic pay. Null when no day of it is in that year. */
export function basicInYear(
  line: BasicLine,
  period: Period,
  year: number,
  splitFor: (month: string) => MonthSplit,
  partOfBasic: Set<string>,
): (Period & { basicCentavos: number | null }) | null {
  const [first, last] = [`${year}-01-01`, `${year}-12-31`];
  if (period.to < first || period.from > last) return null;
  const whole = basicPay(line, partOfBasic);
  const from = period.from > first ? period.from : first;
  const to = period.to < last ? period.to : last;
  if (from === period.from && to === period.to) return { from, to, basicCentavos: whole };
  const until = `${period.from.slice(0, 4)}-12-31`;
  const before = whole === null ? null : basicUntil(line, period.from, until, splitFor, partOfBasic);
  if (before === null) return { from, to, basicCentavos: null };
  return { from, to, basicCentavos: to === until ? before : whole! - before };
}

/** Basic pay up to and including a day. Null when an amount belongs to no day: typed, or per period. */
function basicUntil(line: BasicLine, from: string, to: string, splitFor: (month: string) => MonthSplit, partOfBasic: Set<string>): number | null {
  if (line.missed?.centavos) return null;
  if (line.items?.some((i) => partOfBasic.has(i.benefitId) && i.employeeCentavos !== 0)) return null;
  const premiums: NonNullable<LineDetail['premiums']> = [];
  for (const i of line.premiums ?? []) {
    if (!i.centavos) continue;
    const isWhole = i.days.length > 0 && (i.days.every((d) => d <= to) || i.days.every((d) => d > to));
    if (isWhole) {
      if (i.days[0] <= to) premiums.push(i);
    } else if (!i.typed && i.parts.length && i.parts.every((p) => p.centavos !== null)) {
      premiums.push({ ...i, centavos: i.parts.filter((p) => p.date <= to).reduce((n, p) => n + p.centavos!, 0) });
    } else return null;
  }
  const flexible = line.flexible ?? false;
  const worked = estimate(
    flexible ? [] : line.days.filter((d) => d.date <= to).map((d) => ({ ...d, missingTapOut: d.missingTapOut || d.inNow })),
    line.rates,
  ).grossCentavos;
  const salary = salaryIn({ from, to }, line.rates, { startsOn: line.startsOn ?? null, endsOn: line.endsOn ?? null }, splitFor).centavos;
  return basicPay(
    {
      ...line,
      basicCentavos: (flexible ? 0 : (worked ?? 0)) + (salary ?? 0),
      premiums,
      overtime: (line.overtime ?? []).filter((o) => o.date <= to),
    },
    new Set(),
  );
}
