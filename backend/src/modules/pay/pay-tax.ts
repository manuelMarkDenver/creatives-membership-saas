import type { PayItem } from './pay-benefits';
import type { PayLine } from './pay-line';
import { addDays, type Period } from './pay-periods';
import { employedOn } from './pay-salary';
import { dayRange, monthName, pesos } from './pay-text';
import { TAX_SOURCES, taxRuleOn } from './tax-tables';
import {
  type AdditionTax,
  type EarlierEmployer,
  overYearlyLimit,
  taxablePay,
  type TaxSchedule,
  type WithholdingTax,
  withholdingTax,
  yearEndTax,
  type YearSoFar,
} from './withholding-tax';

/**
 * The withholding tax of one person on one payday: puts together what the rules (withholding-tax.ts) need, from
 * their line and from what the place knows of their year. It becomes a line like SSS, taken from the pay.
 *
 * - After everything else: it uses the shares of SSS, PhilHealth and Pag-IBIG of this same payday, typed ones too,
 *   and no benefit is ever worked out from the tax. So nothing goes in a circle.
 * - The tax year goes by the pay day. The year so far comes from locked periods with tax in them, and from what was
 *   typed about the time before the first of those.
 * - Not known = no amount and a reason, until someone types it. Never zero by silence.
 */
export const TAX = 'tax';

/** What a unit of a payday is, to count the paydays of a year. */
export type TaxUnit = 'MONTH' | 'HALF' | 'WEEK' | 'DAY';

/** Kept in the line of a locked period: what later paydays of the year count on. */
export interface TaxDetail {
  paidOn: string;
  /** Without bonuses and 13th month. Null = not known. */
  taxableCentavos: number | null;
  openCentavos: number;
  /** Bonuses and the like, which count toward the yearly limit. */
  benefitsCentavos: number;
  minimumWage: boolean | null;
  method: WithholdingTax['method'] | 'YEAR_END';
  unit: TaxUnit;
  units: number | null;
  /** What to answer first: about the person, or what the place's own additions are. */
  asks: 'PERSON' | 'ADDITIONS' | null;
  /** They worked here this year before the first payday with tax: from when, and the first day of that payday. */
  gap: { from: string; day: string } | null;
}

/** A locked period of this tax year before this one, with them in it. */
export interface TaxedPeriod extends Period {
  /** Null = tax was off then. */
  tax: TaxDetail | null;
  /** Null = nobody typed it. */
  withheldCentavos: number | null;
  grossCentavos: number;
}

export interface TaxPlace {
  paidOn: string;
  schedule: TaxSchedule;
  unit: TaxUnit;
  /** Null = own dates, and nobody confirmed the holidays. */
  units: number | null;
  /** The last payday of the tax year. */
  isYearsLast: boolean;
  additions: Record<string, AdditionTax | null>;
  /** Records and 13th month payments of this year it counted on. */
  basedOn: string[];
}

export interface TaxPerson {
  /** Null = not answered. 'CHANGES' = it changes inside this period. */
  minimumWage: boolean | null | 'CHANGES';
  earlierEmployer: boolean | null;
  /** Null = not typed. */
  other: (EarlierEmployer & { months: number | null }) | null;
  before: { day: string; taxableCentavos: number; withheldCentavos: number; benefitsCentavos: number } | null;
  periods: TaxedPeriod[];
  /** The last day of the period before the first of `periods` was paid in an earlier year, so nothing is missing before it. */
  yearStartsOn: string | null;
  /** 13th month paid in this tax year up to this payday; for the year's last, all of it. */
  thirteenthCentavos: number;
}

export interface TaxLine {
  item: PayItem;
  tax: TaxDetail;
}

const sum = (numbers: number[]) => numbers.reduce((n, x) => n + x, 0);
const later = (a: string, b: string) => (a > b ? a : b);

/**
 * The first day of this tax year that isn't covered by paydays with tax here, when they worked here before those:
 * then it has to be typed what was paid before. Null = nothing is missing.
 */
export function beforeTap1k(person: Pick<TaxPerson, 'periods' | 'yearStartsOn'>, startsOn: string | null, period: Period, year: number) {
  const firstDay = later(`${year}-01-01`, startsOn ?? '');
  const first = [...person.periods.filter((p) => p.tax).map((p) => p.from), period.from].sort()[0];
  const starts = person.yearStartsOn && person.yearStartsOn <= first ? later(firstDay, person.yearStartsOn) : firstDay;
  return starts < first ? { from: firstDay, day: first } : null;
}

/** Months with days they worked here that no payday with tax covers, after the first of those. */
function monthsMissing(person: TaxPerson, e: { startsOn: string | null; endsOn: string | null }, from: string, period: Period): string[] {
  const isKnown = (date: string) =>
    person.periods.some((p) => p.from <= date && date <= p.to && p.tax && p.tax.taxableCentavos !== null && p.withheldCentavos !== null);
  const months = new Set<string>();
  for (let date = from; date < period.from; date = addDays(date, 1)) if (employedOn(e, date) && !isKnown(date)) months.add(date.slice(0, 7));
  return [...months];
}

/** The paydays before Tap1k, counted by the calendar: they worked here all that time. */
function unitsBetween(unit: TaxUnit, from: string, until: string): number | null {
  if (unit === 'DAY') return null;
  if (unit === 'WEEK') return Math.max(1, Math.round((Date.parse(until) - Date.parse(from)) / 86_400_000 / 7));
  const found = new Set<string>();
  for (let date = from; date < until; date = addDays(date, 1)) found.add(unit === 'MONTH' ? date.slice(0, 7) : `${date.slice(0, 7)}${date.slice(8) <= '15'}`);
  return found.size;
}
const unitsOfMonths = (unit: TaxUnit, months: number | null) => (months === null || unit === 'DAY' || unit === 'WEEK' ? null : months * (unit === 'HALF' ? 2 : 1));

const LIMIT_TEXT = 'The 13th month counts for the tax of the year, and with it this person goes over the tax-free limit. Lock its payment first, or type the amount.';

/** `line`: their finished line without tax. */
export function taxLine(line: PayLine, period: Period, place: TaxPlace, person: TaxPerson, typed: { centavos: number; by: string; at: string } | null): TaxLine {
  const { paidOn } = place;
  const year = Number(paidOn.slice(0, 4));
  const rule = taxRuleOn(paidOn);
  const leaves = !!line.endsOn && line.endsOn <= period.to && line.endsOn < `${year}-12-31`;
  const isYearEnd = place.isYearsLast || leaves;
  const added = line.items.filter((i) => i.direction === 'ADD' && i.employeeCentavos !== 0);
  const shares = line.items.filter((i) => i.official && i.employeeCentavos !== 0);
  const nothingNow =
    !line.grossCentavos && !line.daysWithoutRate && !added.length && !shares.length && (line.premiums ?? []).every((i) => i.centavos === 0);

  // The shares only lower the tax on pay that is taxed. On the minimum wage alone there is none
  const isAllFree = person.minimumWage === true && added.every((i) => ['FREE', 'BENEFIT'].includes(place.additions[i.benefitId] ?? ''));
  const pay = taxablePay({
    minimumWage: person.minimumWage === 'CHANGES' ? null : person.minimumWage,
    basicCentavos: line.basicCentavos ?? (line.premiums?.length ? 0 : null),
    missedCentavos: line.missed?.centavos ?? 0,
    premiums: line.premiums ?? [],
    additions: added.map((i) => ({ name: i.name, centavos: i.employeeCentavos, tax: place.additions[i.benefitId] ?? null })),
    contributions: (isAllFree ? [] : shares).map((i) => ({ name: i.name, centavos: i.employeeCentavos })),
  });
  const { startsOn, endsOn } = line;
  const gap = beforeTap1k(person, startsOn, period, year);
  const detail: TaxDetail = {
    paidOn,
    taxableCentavos: pay.missing ? null : pay.taxableCentavos,
    openCentavos: pay.openCentavos,
    benefitsCentavos: pay.benefitsCentavos,
    minimumWage: person.minimumWage === 'CHANGES' ? null : person.minimumWage,
    method: null,
    unit: place.unit,
    units: place.units,
    asks: null,
    gap,
  };
  const done = (centavos: number | null, note: string | null, how: string[], more: Partial<TaxDetail> = {}, short = how.join('. ')): TaxLine => ({
    tax: { ...detail, ...more },
    item: {
      benefitId: TAX, name: 'Withholding tax', direction: 'TAKE', official: null, takes: 'EVERY', countsAsPay: false,
      employeeCentavos: typed?.centavos ?? centavos,
      employerCentavos: 0,
      calculated: { employee: centavos, employer: 0 },
      typed: typed && { employee: true, employer: false, by: typed.by, at: typed.at },
      missing: (typed?.centavos ?? centavos) === null ? ['employee'] : [],
      note: typed ? null : note,
      short: short || null,
      how,
      basisCentavos: detail.taxableCentavos,
      rule: rule && {
        text: 'BIR tax table', from: rule.from.slice(0, 7), issuance: TAX_SOURCES[rule.sources[0]].name, source: TAX_SOURCES[rule.sources[0]].url, checkedOn: rule.checkedOn,
      },
      parts: [],
    },
  });
  const ask = (note: string, asks: TaxDetail['asks'] = null, how: string[] = []) => done(null, note, how, { asks });

  // On the list and not paid here, or nothing earned: no tax, and nothing to ask
  if (nothingNow && (line.grossCentavos === null || !isYearEnd)) return done(0, null, [], { taxableCentavos: 0 });
  if (line.daysWithoutRate > 0) return done(null, "Some days have no rate, so the pay isn't known. Set the rate, or type the amount.", [], { taxableCentavos: null });
  if (person.minimumWage === null) return ask(`Is ${line.name} paid the minimum wage? Then there is no tax on it.`, 'PERSON');
  if (person.minimumWage === 'CHANGES') return ask('The minimum wage answer changes inside this period. Type the amount.');
  if (pay.missing) return ask(pay.missing, added.some((i) => !place.additions[i.benefitId]) ? 'ADDITIONS' : null);

  const before = gap && person.before?.day === gap.day ? person.before : null;
  if (gap && !before && (!person.minimumWage || isYearEnd))
    return ask(`Type the taxed pay and the tax taken this year before ${dayRange(gap.day, gap.day)}, when Tap1k didn't work out the tax yet.`, 'PERSON', pay.how);
  if (!rule) return ask(`Tap1k has not confirmed the ${year} tax table yet. Type the amount.`, null, pay.how);

  const known = person.periods.filter((p) => p.tax);
  const missing = monthsMissing(person, { startsOn, endsOn }, gap?.day ?? later(`${year}-01-01`, known.map((p) => p.from).sort()[0] ?? period.from), period);
  const other = person.earlierEmployer === false ? { taxableCentavos: 0, withheldCentavos: 0, benefitsCentavos: 0, months: 0 } : person.other;
  const limit = rule.benefitsFreeCentavos;
  const benefitsHere = sum(known.map((p) => p.tax!.benefitsCentavos)) + (before?.benefitsCentavos ?? 0) + person.thirteenthCentavos;
  const benefitsBefore = missing.length || !other ? null : benefitsHere + other.benefitsCentavos;
  const taxableBefore = sum(known.map((p) => p.tax!.taxableCentavos ?? 0)) + (before?.taxableCentavos ?? 0);
  const withheldBefore = sum(known.map((p) => p.withheldCentavos ?? 0)) + (before?.withheldCentavos ?? 0);

  const usual = (): WithholdingTax => {
    const over = overYearlyLimit({ paidOn, earlierCentavos: benefitsBefore, nowCentavos: pay.benefitsCentavos });
    if (over.missing !== null) return { centavos: null, method: null, how: [], missing: over.missing };
    const units = [
      ...known.map((p) => (p.tax!.unit === place.unit ? p.tax!.units : null)),
      gap && before ? unitsBetween(place.unit, gap.from, gap.day) : 0,
      other ? (other.months === 0 ? 0 : unitsOfMonths(place.unit, other.months)) : null,
    ];
    const yearSoFar: YearSoFar | null =
      missing.length || !other || units.some((u) => u === null)
        ? null
        : {
            // What is over the limit is taxed too. The other employer has its own part of that in its taxed pay
            taxableCentavos: taxableBefore + other.taxableCentavos + Math.max(benefitsBefore! - limit, 0) - Math.max(other.benefitsCentavos - limit, 0),
            withheldCentavos: withheldBefore + other.withheldCentavos,
            units: sum(units as number[]),
          };
    const result = withholdingTax({
      schedule: place.schedule, paidOn, days: place.units,
      regularCentavos: pay.regularCentavos, supplementaryCentavos: pay.supplementaryCentavos + over.overCentavos!, openCentavos: pay.openCentavos,
      minimumWage: person.minimumWage as boolean, earlierEmployer: person.earlierEmployer,
      cumulativeBefore: known.some((p) => p.tax!.method === 'CUMULATIVE'),
      yearSoFar,
    });
    return { ...result, how: [...pay.how, ...over.how, ...result.how] };
  };
  const needsPerson = person.earlierEmployer === null || (person.earlierEmployer && !person.other) ? 'PERSON' : null;

  if (!isYearEnd) {
    const result = usual();
    return done(result.centavos, result.missing, result.how, { method: result.method, asks: result.missing === null ? null : needsPerson });
  }
  if (person.earlierEmployer === null) return ask(`Did ${line.name} work for another employer earlier this year? It counts for the tax of the whole year.`, 'PERSON', pay.how);
  if (missing.length) {
    // Said in words: a table for one payday is not the tax of the year
    const now = usual().centavos;
    const months = missing.length > 2 ? `${monthName(missing[0])} to ${monthName(missing.at(-1)!)}` : missing.map(monthName).join(' and ');
    return ask(
      `The tax of the whole year is settled on this payday, and it isn't known for ${months}. Type the amount.${now === null ? '' : ` By the table for this payday alone it would be ${pesos(now)}.`}`,
    );
  }
  const paidHere = benefitsHere - person.thirteenthCentavos + pay.benefitsCentavos;
  // About what it comes to when it is paid. Only matters near the limit
  const expected = Math.round((sum(known.map((p) => p.grossCentavos)) + (before?.taxableCentavos ?? 0) + (line.grossCentavos ?? 0)) / 12);
  if (person.thirteenthCentavos < 0.9 * expected && paidHere + (other?.benefitsCentavos ?? 0) + expected > limit) return ask(LIMIT_TEXT, null, pay.how);
  const end = yearEndTax({
    year,
    taxableCentavos: taxableBefore + pay.taxableCentavos,
    openCentavos: sum(known.map((p) => p.tax!.openCentavos)) + pay.openCentavos,
    withheldCentavos: withheldBefore,
    thirteenthAndOtherCentavos: paidHere + person.thirteenthCentavos,
    otherEmployer: person.earlierEmployer ? (person.other ?? 'UNKNOWN') : 'NONE',
    monthsMissing: [],
    leaves,
  });
  if (end.missing !== null) return done(null, end.missing, pay.how, { method: 'YEAR_END', asks: needsPerson });
  return done(
    end.differenceCentavos, null, [...pay.how, ...end.how], { method: 'YEAR_END' },
    `Check of the whole year: ${pesos(end.dueCentavos!)} tax on ${pesos(end.taxableCentavos!)} taxed pay, ${pesos(end.dueCentavos! - end.differenceCentavos!)} taken before`,
  );
}
