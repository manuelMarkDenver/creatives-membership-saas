import { roundedShare } from './pay-money';
import { dayRange, monthName, pesos } from './pay-text';
import type { PremiumItem } from './pay-premiums';
import { DeMinimisKey, deMinimisOn, TaxBracket, TaxRule, taxRuleOn, TaxTable } from './tax-tables';

/**
 * Income tax taken from an employee's pay: on a payday, and the check at the end of the year. Philippine rules; the
 * tables and their sources are in tax-tables.ts. The order of use:
 * 1. taxablePay: what of a payday's pay is taxed. Shares of SSS, PhilHealth and Pag-IBIG come off first.
 * 2. overYearlyLimit: what of 13th month pay and other benefits is over 90,000 this year. That part is
 *    supplementary pay too: add it to `supplementaryCentavos` and `taxableCentavos`.
 * 3. withholdingTax: the tax for this payday.
 * 4. yearEndTax: on the last payday of the year, or of someone who leaves, instead of 3.
 *
 * HOW A PAYDAY'S TAX IS WORKED OUT (RR 11-2018, section 2.79(B)):
 * - TABLE. Regular pay (basic pay, fixed allowances) picks the bracket. Supplementary pay (overtime, commission)
 *   doesn't: it is taxed at the rate of that bracket.
 *     165,000 a month and 5,000 extra: bracket from 66,667, 25%: 8,541.80 + 25% of 103,333 = 34,375.05.
 * - CUMULATIVE, by the year so far: when regular pay is too low to be taxed and there is supplementary pay, when
 *   supplementary pay is as much as regular pay or more, or when someone had another employer before this one this
 *   year. Once used, it is used for the rest of the year. The average payday so far goes through the table, times
 *   the paydays so far, less what was taken.
 * - Every 2 weeks: half of it through the weekly table, times 2. Own dates: a day's part through the daily table, times
 *   the days, Sundays and holidays not counted.
 *
 * MINIMUM WAGE: no tax on the wage, holiday, overtime and night pay. Other taxable pay goes through the table. The
 * exemption stops when the wage goes above the minimum; what was earned before stays free (Soriano). Whether extra
 * pay for rest days and special days is free too is not in the rules: `openCentavos`. When the tax is the same
 * either way, which is nearly always, it makes no difference. Otherwise it asks.
 *
 * ROUNDING: each step to the nearest centavo, half a centavo up. NOT CONFIRMED: no rule says how. The BIR's
 * examples round each step too, but one of them drops the part of a centavo (illustration 12: 1,976.258 is 1,976.25).
 *
 * Nothing is guessed: what isn't known gives no amount, and `missing` says why. Nothing here throws.
 */
export type TaxSchedule = TaxTable | 'TWO_WEEKS' | 'OWN_DATES';

/** An amount in centavos that can be right: whole, and up to a billion pesos so that times a rate it is exact. */
const isAmount = (n: number) => Number.isInteger(n) && Math.abs(n) <= 100_000_000_000;
const isPositive = (n: number) => isAmount(n) && n >= 0;
const sum = (numbers: number[]) => numbers.reduce((n, x) => n + x, 0);
const NOT_RIGHT = 'The amounts to work out the tax from are not right. Type the amount.';
const notChecked = (paidOn: string) =>
  `Nobody has checked the tax rules for pay that is paid on ${dayRange(paidOn, paidOn)}, ${paidOn.slice(0, 4)}. Type the amount.`;

// ---- 1. what is taxed ----

/**
 * What an addition of the place's own is for the tax. The place says so: it is never decided from the name.
 * - REGULAR: taxed, and paid every payday: a fixed allowance.
 * - EXTRA: taxed, and not fixed: commission, incentives.
 * - BENEFIT: 13th month pay, bonuses, gifts: free up to 90,000 a year together.
 * - FREE: not taxed: money back for costs, or a small benefit up to its limit (`deMinimisPart`).
 */
export type AdditionTax = 'REGULAR' | 'EXTRA' | 'BENEFIT' | 'FREE';

export interface TaxablePayInput {
  /** Null = nobody answered yet. */
  minimumWage: boolean | null;
  /** As in PayLine. Null = no rate. */
  basicCentavos: number | null;
  /** Typed for days without taps: PayLine.missed. */
  missedCentavos: number;
  /** PayLine.premiums. */
  premiums: Pick<PremiumItem, 'kind' | 'name' | 'direction' | 'centavos'>[];
  /** Null = no amount yet, or nobody said what it is. */
  additions: { name: string; centavos: number | null; tax: AdditionTax | null }[];
  /**
   * The employee's own shares taken on this payday, below zero when given back. Only SSS, PhilHealth, Pag-IBIG and
   * union dues. A health card, loan or cash advance does not lower the tax.
   */
  contributions: { name: string; centavos: number | null }[];
}

export interface TaxablePay {
  /** After contributions. Never below zero: for withholdingTax. */
  regularCentavos: number;
  supplementaryCentavos: number;
  /** Minimum wage: extra pay the rules don't say anything about. */
  openCentavos: number;
  /** For the year's total. Can be below zero, when contributions are more than the pay. */
  taxableCentavos: number;
  /** For overYearlyLimit. */
  benefitsCentavos: number;
  freeCentavos: number;
  how: string[];
  /** Why the amounts can't be used. */
  missing: string | null;
}

/** Extra for work on these days is not named in the exemption: that says holiday, overtime, night and hazard pay. */
const OPEN_FOR_MINIMUM_WAGE: PremiumItem['kind'][] = ['REST_DAY', 'SPECIAL_DAY'];
/** Part of regular pay: they change the pay for ordinary days. The rest comes on top of it. */
const REGULAR_LINES: PremiumItem['kind'][] = ['PAID_LEAVE', 'LATE', 'ABSENT', 'UNPAID_LEAVE', 'TAKEN_OFF_LIMIT', 'LIMIT'];

export function taxablePay(input: TaxablePayInput): TaxablePay {
  const { minimumWage, basicCentavos, missedCentavos, premiums, additions, contributions } = input;
  const without = (missing: string): TaxablePay => ({
    regularCentavos: 0, supplementaryCentavos: 0, openCentavos: 0, taxableCentavos: 0, benefitsCentavos: 0,
    freeCentavos: 0, how: [], missing,
  });
  if (minimumWage === null) return without('Say whether this person is paid the minimum wage: that is free of tax.');
  if (basicCentavos === null) return without('There is no rate, so the pay is not known. Set the rate first, or type the amount.');
  const unknown = additions.filter((a) => a.tax === null);
  if (unknown.length) return without(`Say whether ${unknown.map((a) => a.name).join(', ')} is taxed.`);
  const noAmount = [...premiums, ...additions, ...contributions].filter((l) => l.centavos === null);
  if (noAmount.length) return without(`${[...new Set(noAmount.map((l) => l.name))].join(', ')} has no amount yet. Type that first.`);
  const amounts = [...premiums, ...additions, ...contributions].map((l) => l.centavos!);
  if (![basicCentavos, missedCentavos, ...amounts].every(isAmount)) return without(NOT_RIGHT);

  const lines = premiums.map((l) => ({ ...l, centavos: l.direction === 'TAKE' ? -l.centavos! : l.centavos! }));
  const of = (tax: AdditionTax) => sum(additions.filter((a) => a.tax === tax).map((a) => a.centavos!));
  const inKinds = (kinds: PremiumItem['kind'][], is: boolean) =>
    sum(lines.filter((l) => kinds.includes(l.kind) === is).map((l) => l.centavos));
  const taken = sum(contributions.map((c) => c.centavos!));
  const wage = basicCentavos - missedCentavos;

  let regular = of('REGULAR');
  let supplementary = of('EXTRA');
  let free = of('FREE');
  let open = 0;
  const how: string[] = [];
  if (minimumWage) {
    open = inKinds(OPEN_FOR_MINIMUM_WAGE, true);
    const exempt = wage + inKinds(OPEN_FOR_MINIMUM_WAGE, false);
    free += exempt;
    how.push(`Minimum wage: no tax on ${pesos(exempt)} of wage, holiday, overtime and night pay`);
  } else {
    regular += wage + inKinds(REGULAR_LINES, true);
    supplementary += inKinds(REGULAR_LINES, false);
  }
  const before = regular + supplementary;
  // Off the regular pay first, as in the BIR's examples: "165,000, net of mandatory contributions"
  const regularLeft = regular - taken;
  const left = {
    regular: Math.max(regularLeft, 0),
    supplementary: Math.max(supplementary + Math.min(regularLeft, 0), 0),
  };
  const taxable = before - taken;
  if (!minimumWage || before > 0)
    how.push(
      `Taxed: ${pesos(before)}${taken ? ` ${taken < 0 ? '+' : '-'} ${pesos(Math.abs(taken))} ${taken < 0 ? 'given back of' : 'for'} ${contributions.map((c) => c.name).join(', ')} = ${pesos(taxable)}` : ''}`,
    );
  return {
    regularCentavos: left.regular,
    supplementaryCentavos: left.supplementary,
    openCentavos: open,
    // Contributions from a free wage don't lower the tax on what is earned after the exemption ends
    taxableCentavos: minimumWage ? Math.max(taxable, 0) : taxable,
    benefitsCentavos: of('BENEFIT'),
    freeCentavos: free,
    how,
    missing: null,
  };
}

// ---- 2. benefits that are free up to a limit ----

export interface OverLimit {
  freeCentavos: number | null;
  /** What to do with it: see the function. */
  overCentavos: number | null;
  how: string[];
  missing: string | null;
}

const unknownLimit = (missing: string): OverLimit => ({ freeCentavos: null, overCentavos: null, how: [], missing });

function splitAt(limit: number, earlier: number, now: number, text: string): OverLimit {
  const free = Math.min(now, Math.max(limit - earlier, 0));
  return {
    freeCentavos: free,
    overCentavos: now - free,
    how: [`${text}. Before this: ${pesos(earlier)}. Now: ${pesos(now)}, ${pesos(now - free)} of it over the limit`],
    missing: null,
  };
}

/** 13th month pay and other benefits: free up to 90,000 a year together. What is over it is supplementary pay. */
export function overYearlyLimit(input: {
  paidOn: string;
  /** Paid earlier this calendar year, by an employer before this one too. Null = not known. */
  earlierCentavos: number | null;
  nowCentavos: number;
}): OverLimit {
  const { paidOn, earlierCentavos: earlier, nowCentavos: now } = input;
  if (!isPositive(now) || (earlier !== null && !isPositive(earlier))) return unknownLimit(NOT_RIGHT);
  if (now === 0) return { freeCentavos: 0, overCentavos: 0, how: [], missing: null };
  const rule = taxRuleOn(paidOn);
  if (!rule) return unknownLimit(notChecked(paidOn));
  if (earlier === null)
    return unknownLimit('What this person got earlier this year in 13th month pay and other benefits is not known. Type that first.');
  const limit = rule.benefitsFreeCentavos;
  return splitAt(limit, earlier, now, `13th month pay and other benefits: no tax up to ${pesos(limit)} a year`);
}

/**
 * A small benefit such as rice: free up to its own limit. What is over it is not taxed yet: it is one of the other
 * benefits, for overYearlyLimit.
 */
export function deMinimisPart(input: {
  key: DeMinimisKey;
  paidOn: string;
  /** Paid earlier in the same month, half year or year: whatever the limit is for. Null = not known. */
  earlierCentavos: number | null;
  nowCentavos: number;
}): OverLimit {
  const { key, paidOn, earlierCentavos: earlier, nowCentavos: now } = input;
  if (!isPositive(now) || (earlier !== null && !isPositive(earlier))) return unknownLimit(NOT_RIGHT);
  const limit = deMinimisOn(paidOn)?.limits.find((l) => l.key === key);
  if (!limit) return unknownLimit(notChecked(paidOn));
  if (limit.centavos === null) return unknownLimit(`${limit.name}: the limit is ${limit.limit}. Type how much of it is over that.`);
  if (earlier === null) return unknownLimit(`${limit.name}: the limit is ${limit.limit}. What was paid before is not known. Type that first.`);
  return splitAt(limit.centavos, earlier, now, `${limit.name}: no tax up to ${limit.limit}`);
}

// ---- 3. one payday ----

/** This calendar year before this payday, with what an employer before this one paid and took. */
export interface YearSoFar {
  taxableCentavos: number;
  withheldCentavos: number;
  /** In this payday's own measure: months, half months or weeks (2 for each 2 weeks), or days for own dates. */
  units: number;
}

export interface WithholdingInput {
  schedule: TaxSchedule;
  /** The day it is paid: that picks the table and the year. */
  paidOn: string;
  /** OWN_DATES: days since the last payday, Sundays and holidays not counted. Null = not known. */
  days?: number | null;
  /** From taxablePay. */
  regularCentavos: number;
  supplementaryCentavos: number;
  openCentavos?: number;
  minimumWage: boolean | null;
  /** Worked for someone else before this place, in this calendar year. Null = not answered. */
  earlierEmployer: boolean | null;
  /** The cumulative way was used for this person earlier this year. */
  cumulativeBefore: boolean;
  /** Null = not known. Zeros on someone's first payday of the year. */
  yearSoFar: YearSoFar | null;
}

export interface WithholdingTax {
  /** Null = someone has to type it. */
  centavos: number | null;
  method: 'TABLE' | 'CUMULATIVE' | 'MINIMUM_WAGE' | null;
  how: string[];
  missing: string | null;
}

const TABLE_OF: Record<TaxSchedule, TaxTable> = {
  DAILY: 'DAILY', WEEKLY: 'WEEKLY', TWICE_A_MONTH: 'TWICE_A_MONTH', MONTHLY: 'MONTHLY', TWO_WEEKS: 'WEEKLY', OWN_DATES: 'DAILY',
};
const TABLE_NAME: Record<TaxTable, string> = {
  DAILY: 'daily', WEEKLY: 'weekly', TWICE_A_MONTH: 'twice a month', MONTHLY: 'monthly',
};
const UNIT_NAME: Record<TaxTable, string> = { DAILY: 'days', WEEKLY: 'weeks', TWICE_A_MONTH: 'half months', MONTHLY: 'months' };

/** Tax on a total. `range` picks the bracket: the total itself, or only the regular part of it. */
function taxOn(table: TaxBracket[], total: number, range = total): { centavos: number; how: string } {
  const bracket = table.filter((b) => b.over <= range).pop() ?? table[0];
  const centavos = bracket.base + roundedShare((total - bracket.over) * bracket.percent, 100);
  return {
    centavos,
    how: bracket.percent
      ? `${bracket.base ? `${pesos(bracket.base)} + ` : ''}${bracket.percent}% of ${pesos(total - bracket.over)} (over ${pesos(bracket.over)}) = ${pesos(centavos)}`
      : `No tax up to ${pesos(table[1].over)}`,
  };
}

const ask = (missing: string): WithholdingTax => ({ centavos: null, method: null, how: [], missing });

export function withholdingTax(input: WithholdingInput): WithholdingTax {
  const { schedule, paidOn, regularCentavos: regular, supplementaryCentavos: supplementary, yearSoFar } = input;
  const open = input.openCentavos ?? 0;
  if (![regular, supplementary, open].every(isPositive)) return ask(NOT_RIGHT);
  if (input.minimumWage === null) return ask('Say whether this person is paid the minimum wage: that is free of tax.');
  const rule = taxRuleOn(paidOn);
  if (!rule) return ask(notChecked(paidOn));
  const units = schedule === 'OWN_DATES' ? input.days : schedule === 'TWO_WEEKS' ? 2 : 1;
  if (!units || !Number.isInteger(units) || units < 1 || units > 366)
    return ask('How many days this pay is for, without Sundays and holidays, is not known. Type the amount.');
  const name = TABLE_OF[schedule];
  const table = rule.tables[name];
  return input.minimumWage
    ? onMinimumWage(table, name, units, regular + supplementary, open)
    : onOrdinaryPay(input, table, name, units, yearSoFar);
}

/** A payday's tax by the table: one unit's part, times the units. */
function byTable(table: TaxBracket[], name: TaxTable, units: number, total: number, range = total) {
  const one = roundedShare(total, units);
  const tax = taxOn(table, one, roundedShare(range, units));
  return {
    centavos: tax.centavos * units,
    how: [
      ...(units > 1 ? [`${pesos(total)} / ${units} ${UNIT_NAME[name]} = ${pesos(one)}`] : []),
      `Tax table, ${TABLE_NAME[name]}, on ${pesos(one)}: ${tax.how}`,
      ...(units > 1 && tax.centavos ? [`x ${units} = ${pesos(tax.centavos * units)}`] : []),
    ],
  };
}

/** `additions` is all taxed pay besides the exempt wage: it picks its own bracket. */
function onMinimumWage(table: TaxBracket[], name: TaxTable, units: number, additions: number, open: number): WithholdingTax {
  const how = ['Minimum wage: no tax on the wage, holiday, overtime and night pay'];
  const least = byTable(table, name, units, additions);
  if (open && byTable(table, name, units, additions + open).centavos !== least.centavos)
    return ask(
      `The rules don't say whether ${pesos(open)} extra for rest days or special days is free of tax for someone on the minimum wage, and here it matters. Type the amount.`,
    );
  if (additions) how.push(`Other taxed pay: ${pesos(additions)}`, ...least.how);
  return { centavos: least.centavos, method: 'MINIMUM_WAGE', how, missing: null };
}

function onOrdinaryPay(input: WithholdingInput, table: TaxBracket[], name: TaxTable, units: number, soFar: YearSoFar | null): WithholdingTax {
  const { regularCentavos: regular, supplementaryCentavos: extra } = input;
  const total = regular + extra;
  if (input.earlierEmployer === null) return ask('Say whether this person worked for another employer before this one this year.');
  const why = input.earlierEmployer
    ? 'There was another employer earlier this year'
    : input.cumulativeBefore
      ? 'The tax went by the year so far before, and that stays so this year'
      : extra > 0 && roundedShare(regular, units) <= table[1].over
        ? 'Regular pay alone is not taxed, and there is extra pay'
        : extra > 0 && extra >= regular
          ? 'Extra pay is as much as regular pay, or more'
          : null;
  if (!why) {
    const { centavos, how } = byTable(table, name, units, total, regular);
    if (extra) how.unshift(`${pesos(regular)} regular pay + ${pesos(extra)} extra pay. Regular pay picks the bracket`);
    return { centavos, method: 'TABLE', how, missing: null };
  }
  if (!soFar) return ask(`${why}, so the tax goes by the year so far. What was paid and taken before is not known. Type that first, or type the amount.`);
  const { taxableCentavos: before, withheldCentavos: withheld, units: unitsBefore } = soFar;
  if (!isAmount(before) || !isPositive(withheld) || !Number.isInteger(unitsBefore) || unitsBefore < 0 || unitsBefore > 366) return ask(NOT_RIGHT);
  const due = byTable(table, name, unitsBefore + units, Math.max(before + total, 0));
  const centavos = Math.max(due.centavos - withheld, 0);
  return {
    centavos,
    method: 'CUMULATIVE',
    how: [
      `${why}: the tax goes by the year so far`,
      `${pesos(before)} before + ${pesos(total)} now = ${pesos(before + total)}`,
      ...due.how,
      `Already taken this year: ${pesos(withheld)}. ${due.centavos < withheld ? 'That is more, so nothing now. The check at the end of the year gives it back' : `Now: ${pesos(centavos)}`}`,
    ],
    missing: null,
  };
}

// ---- 4. the end of the year ----

/** From the BIR Form 2316 of an employer before this one, this calendar year. */
export interface EarlierEmployer {
  /** Taxed pay on it, with any benefits over 90,000 in it. */
  taxableCentavos: number;
  withheldCentavos: number;
  /** All 13th month pay and other benefits, free or not. */
  benefitsCentavos: number;
}

export interface YearEndInput {
  year: number;
  /** All `taxableCentavos` of taxablePay this year, the last payday too. Without benefits. */
  taxableCentavos: number;
  /** All `openCentavos` this year. */
  openCentavos?: number;
  /** Tax taken by this place this year, before the last payday. */
  withheldCentavos: number;
  /** All 13th month pay and other benefits of this place this year, also what was over the limit. */
  thirteenthAndOtherCentavos: number;
  otherEmployer: 'NONE' | 'UNKNOWN' | EarlierEmployer;
  /** YYYY-MM, of the months they worked here this year whose pay isn't known. */
  monthsMissing: string[];
  /** Leaves before the end of the year: then a refund is due with the last pay. */
  leaves?: boolean;
}

export interface YearEndTax {
  /** All taxed pay of the year. */
  taxableCentavos: number | null;
  /** The tax for the whole year. */
  dueCentavos: number | null;
  /** To take from the last pay. Below zero = to give back. */
  differenceCentavos: number | null;
  how: string[];
  missing: string | null;
}

export function yearEndTax(input: YearEndInput): YearEndTax {
  const { year, taxableCentavos: own, withheldCentavos, thirteenthAndOtherCentavos: benefits, otherEmployer, monthsMissing } = input;
  const open = input.openCentavos ?? 0;
  const none = (missing: string): YearEndTax => ({ taxableCentavos: null, dueCentavos: null, differenceCentavos: null, how: [], missing });
  if (!isAmount(own) || ![open, withheldCentavos, benefits].every(isPositive)) return none(NOT_RIGHT);
  const rule: TaxRule | null = taxRuleOn(`${year}-12-31`);
  if (!rule) return none(`Nobody has checked the tax rules for ${year}. Type the amount.`);
  if (monthsMissing.length)
    return none(`The pay of ${monthsMissing.map(monthName).join(', ')} is not known, so the tax for the whole year can't be worked out. Type the amount.`);
  if (otherEmployer === 'UNKNOWN')
    return none('There was another employer this year. What they paid and took is on their BIR Form 2316. Type that first, or type the amount.');
  const other = otherEmployer === 'NONE' ? null : otherEmployer;
  if (other && ![other.taxableCentavos, other.withheldCentavos, other.benefitsCentavos].every(isPositive)) return none(NOT_RIGHT);

  const limit = rule.benefitsFreeCentavos;
  const allBenefits = benefits + (other?.benefitsCentavos ?? 0);
  // What was over the limit at the other employer is in their taxed pay already
  const over = Math.max(allBenefits - limit, 0) - Math.max((other?.benefitsCentavos ?? 0) - limit, 0);
  const total = (o: number) => Math.max(own + o + over + (other?.taxableCentavos ?? 0), 0);
  const tax = taxOn(rule.yearly, total(0));
  if (open && taxOn(rule.yearly, total(open)).centavos !== tax.centavos)
    return none(
      `The rules don't say whether ${pesos(open)} extra for rest days or special days is free of tax for someone on the minimum wage, and here it matters. Type the amount.`,
    );
  const withheld = withheldCentavos + (other?.withheldCentavos ?? 0);
  const difference = tax.centavos - withheld;
  return {
    taxableCentavos: total(0),
    dueCentavos: tax.centavos,
    differenceCentavos: difference,
    how: [
      `Taxed pay in ${year}: ${pesos(own)}${other ? ` here + ${pesos(other.taxableCentavos)} at the employer before` : ''}`,
      ...(allBenefits
        ? [`13th month pay and other benefits: ${pesos(allBenefits)}. No tax up to ${pesos(limit)} a year${over ? `, so ${pesos(over)} is added` : ''}`]
        : []),
      `Tax for the year on ${pesos(total(0))}: ${tax.how}`,
      `Already taken: ${pesos(withheld)}`,
      difference > 0
        ? `Still to take from the last pay: ${pesos(difference)}. When the last pay is less than that, the employer pays the rest to the BIR`
        : difference < 0
          ? `Taken too much: ${pesos(-difference)}. Give it back ${input.leaves ? 'with the last pay' : `by January 25, ${year + 1}`}`
          : 'Nothing more to take or give back',
      ...(other ? ['With two employers in one year this person files a yearly tax return (BIR Form 1700) themselves'] : []),
    ],
    missing: null,
  };
}
