/**
 * What is taken from one employee's pay for benefits in one month, and what the employer adds. Money is whole
 * centavos. A place names its own benefits; the official ones are ready-made in contribution-tables.ts.
 *
 * - A benefit has dated rules, amounts typed by hand, or both. A typed amount replaces the calculated one,
 *   for the employee and the employer separately: type one and the other is still calculated.
 * - Everything is per month, typed amounts too, not per pay period. When a month has more than one payday,
 *   pass what was already taken from the employee; `employeeCentavos` is what is left to take.
 * - The employer's share is always the whole month's, also when part of the employee's was taken before:
 *   count it once a month, not once a payday.
 * - When more was taken than is owed, nothing more is taken and `overTakenCentavos` says how much to give
 *   back. It is never a negative deduction.
 * - A month without a rule is an error, never the nearest rule.
 */
interface Dated {
  /** First month it counts for, YYYY-MM. */
  from: string;
  /** Last month, YYYY-MM. Null = until further notice. */
  through: string | null;
}

/** A straight percentage. Rates are in hundredths of a percent (250 = 2.5%). */
export interface PercentRule extends Dated {
  kind: 'PERCENT';
  /** Lower pay counts as this much. Null = no floor. */
  floorCentavos: number | null;
  /** Higher pay counts as this much. Null = no cap. */
  capCentavos: number | null;
  employeeRate: number;
  employerRate: number;
  /** Pay up to and including this has another rate for the employee, on the whole amount. */
  lowPay?: { upToCentavos: number; employeeRate: number };
}

export interface Part {
  name: string;
  employeeCentavos: number;
  employerCentavos: number;
}

/** Fixed amounts by bracket of pay. */
export interface BracketRule extends Dated {
  kind: 'BRACKETS';
  /** Lowest first. Each goes up to the next one's `payFrom`, the last has no end. Its parts add up. */
  brackets: { payFrom: number; parts: Part[] }[];
}

export type Rule = PercentRule | BracketRule;

export interface Benefit {
  /** The place's own key, one of each. */
  id: string;
  name: string;
  on: boolean;
  /** Empty when amounts are only typed. */
  rules: Rule[];
  /** Typed by hand, for the whole month. Null = calculate it. */
  typed: { employeeCentavos: number | null; employerCentavos: number | null };
  /** The employee's share taken earlier for this same month. */
  alreadyTakenCentavos: number;
  /**
   * Only when it is not based on the month's pay. By law the three official ones differ: SSS counts everything
   * earned, PhilHealth the fixed basic salary, Pag-IBIG basic salary and allowances.
   */
  basisCentavos?: number;
}

export interface ContributionsInput {
  /** YYYY-MM */
  month: string;
  /** Pay of the whole month, not of one pay period. */
  monthlyBasisCentavos: number;
  benefits: Benefit[];
}

export interface Contribution {
  id: string;
  name: string;
  /** Still to take from the employee for this month. */
  employeeCentavos: number;
  /** The employee's share of the whole month. */
  employeeMonthCentavos: number;
  /** Taken beyond the month's share, to give back. */
  overTakenCentavos: number;
  /** The employer's share of the whole month, on top of pay. Never taken from the employee. */
  employerCentavos: number;
  /** Which of the two were typed by hand. */
  typed: { employee: boolean; employer: boolean };
  /** The month the rule used began to count. Null = no rule used: off, or both amounts typed. */
  tableFrom: string | null;
  /** What a bracket is made of, such as regular SSS, provident fund and EC. Empty unless all calculated. */
  parts: Part[];
}

export interface Contributions {
  /** In the order given, those switched off too. */
  items: Contribution[];
  /**
   * The month's pay less everything taken from the employee for the month: earlier, now, and too much. For a
   * payday, subtract the `employeeCentavos` from that period's pay instead. Below zero when the amounts are
   * more than the pay.
   */
  netCentavos: number;
}

interface Shares {
  employee: number;
  employer: number;
  parts: Part[];
}

/** The only place that rounds: to the nearest centavo, half a centavo up. */
const share = (centavos: number, rate: number) =>
  Math.floor((centavos * rate + 5_000) / 10_000);

function assertCentavos(value: number, what: string) {
  // Up to a billion pesos, so that times a rate it is still exact
  if (!Number.isInteger(value) || value < 0 || value > 100_000_000_000)
    throw new Error(`${what} must be whole centavos, 0 or more: ${value}`);
}

function assertRate(rate: number, name: string) {
  if (!Number.isInteger(rate) || rate < 0 || rate > 10_000)
    throw new Error(
      `${name}: a rate is in hundredths of a percent, from 0 to 10000: ${rate}`,
    );
}

function ruleFor(benefit: Benefit, month: string): Rule {
  const found = benefit.rules.filter(
    (r) => r.from <= month && (r.through === null || month <= r.through),
  );
  if (found.length === 0)
    throw new Error(
      `No ${benefit.name} rule covers ${month}. Check the rates for that month and add them, or type the amounts`,
    );
  if (found.length > 1)
    throw new Error(`More than one ${benefit.name} rule covers ${month}`);
  return found[0];
}

function byPercent(basis: number, rule: PercentRule, name: string): Shares {
  const { floorCentavos: floor, capCentavos: cap, lowPay } = rule;
  if (floor !== null) assertCentavos(floor, `${name}: the floor`);
  if (cap !== null) assertCentavos(cap, `${name}: the cap`);
  if (floor !== null && cap !== null && floor > cap)
    throw new Error(`${name}: the floor is above the cap`);
  const employeeRate =
    lowPay && basis <= lowPay.upToCentavos
      ? lowPay.employeeRate
      : rule.employeeRate;
  assertRate(employeeRate, name);
  assertRate(rule.employerRate, name);
  const counted = Math.min(Math.max(basis, floor ?? 0), cap ?? Infinity);
  return {
    employee: share(counted, employeeRate),
    employer: share(counted, rule.employerRate),
    parts: [],
  };
}

function byBracket(basis: number, rule: BracketRule, name: string): Shares {
  const { brackets } = rule;
  if (brackets.some((b, i) => i > 0 && b.payFrom <= brackets[i - 1].payFrom))
    throw new Error(`${name}: brackets must go from low to high`);
  const bracket = brackets.filter((b) => b.payFrom <= basis).pop();
  if (!bracket)
    throw new Error(`${name}: no bracket for a pay of ${basis} centavos`);
  for (const p of bracket.parts) {
    assertCentavos(p.employeeCentavos, `${name}: ${p.name}`);
    assertCentavos(p.employerCentavos, `${name}: ${p.name}`);
  }
  return {
    employee: bracket.parts.reduce((n, p) => n + p.employeeCentavos, 0),
    employer: bracket.parts.reduce((n, p) => n + p.employerCentavos, 0),
    parts: bracket.parts.map((p) => ({ ...p })),
  };
}

function calculate(
  benefit: Benefit,
  rule: Rule,
  basis: number,
  month: string,
): Shares {
  // The official tables start at "below 5,250" and a floor of 10,000. Whether a month without any pay owes
  // those minimums is not in them, so it is not guessed. A plain percentage of nothing is nothing.
  const hasMinimum = rule.kind === 'BRACKETS' || rule.floorCentavos !== null;
  if (basis === 0 && hasMinimum)
    throw new Error(
      `No pay in ${month} to work out ${benefit.name} from. Switch it off for this month, type the amounts, or give the monthly salary it is based on`,
    );
  return rule.kind === 'PERCENT'
    ? byPercent(basis, rule, benefit.name)
    : byBracket(basis, rule, benefit.name);
}

function contribution(
  benefit: Benefit,
  month: string,
  monthlyBasis: number,
): Contribution {
  const { id, name, on, typed, alreadyTakenCentavos: taken } = benefit;
  const basis = benefit.basisCentavos ?? monthlyBasis;
  assertCentavos(taken, `${name}: already taken`);
  assertCentavos(basis, `${name}: the pay it is based on`);
  for (const amount of [typed.employeeCentavos, typed.employerCentavos])
    if (amount !== null) assertCentavos(amount, `${name}: a typed amount`);

  // Off = nothing owed. What was taken before switching it off then shows as taken too much.
  let shares: Shares = { employee: 0, employer: 0, parts: [] };
  let tableFrom: string | null = null;
  const byHand = {
    employee: on && typed.employeeCentavos !== null,
    employer: on && typed.employerCentavos !== null,
  };
  if (on) {
    // With both typed no rule is looked up, so typing also works for a month no rule covers
    if (!byHand.employee || !byHand.employer) {
      const rule = ruleFor(benefit, month);
      shares = calculate(benefit, rule, basis, month);
      tableFrom = rule.from;
    }
    shares = {
      employee: typed.employeeCentavos ?? shares.employee,
      employer: typed.employerCentavos ?? shares.employer,
      // Parts that no longer add up to the amounts would mislead
      parts: byHand.employee || byHand.employer ? [] : shares.parts,
    };
  }
  return {
    id,
    name,
    employeeCentavos: Math.max(shares.employee - taken, 0),
    employeeMonthCentavos: shares.employee,
    overTakenCentavos: Math.max(taken - shares.employee, 0),
    employerCentavos: shares.employer,
    typed: byHand,
    tableFrom,
    parts: shares.parts,
  };
}

export function contributions(input: ContributionsInput): Contributions {
  const { month, monthlyBasisCentavos, benefits } = input;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
    throw new Error(`Month must be YYYY-MM: ${month}`);
  assertCentavos(monthlyBasisCentavos, 'Monthly pay');
  if (new Set(benefits.map((b) => b.id)).size !== benefits.length)
    throw new Error('The same benefit is there twice');

  const items = benefits.map((b) =>
    contribution(b, month, monthlyBasisCentavos),
  );
  return {
    items,
    netCentavos: items.reduce(
      (net, c) => net - c.employeeMonthCentavos - c.overTakenCentavos,
      monthlyBasisCentavos,
    ),
  };
}
