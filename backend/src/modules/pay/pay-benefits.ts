import { OFFICIAL_BENEFITS } from './contribution-tables';
import {
  Benefit,
  BracketRule,
  Contribution,
  contributions,
  Part,
  PercentRule,
} from './contributions';
import type { OfficialKey } from './official-rules';
import type { MonthPlace } from './pay-month';
import { roundedShare } from './pay-money';
import type { Period } from './pay-periods';
import { dayRange, monthName, percent, pesos, roundPesos } from './pay-text';

/**
 * What one person gets added to or taken from their pay on one payday, and what the employer adds.
 * Money is whole centavos. The percentages and tables themselves are worked out by contributions.ts.
 *
 * WHEN a benefit is taken:
 * - LAST: the month's whole amount in the period that ends the month, nothing before. For someone who leaves,
 *   the period with their last day is their last of the month.
 * - SPLIT: spread over the month's periods. Of a month in 2 periods the first takes half of what the month
 *   would come to at this pace (pay so far x 2), the last takes what is left of the real amount.
 *     SSS, 9,000 then 11,000 earned: first 18,000 → 900, half = 450. Last: 20,000 → 1,000 - 450 = 550.
 * - EVERY: each period by itself: the rule is applied to that period's pay, nothing is settled per month.
 *   Not for the official ones, whose tables are per month.
 *
 * WHAT IT IS BASED ON (contribution-tables.ts):
 * - EARNED, also for a place's own: pay of the month's periods after days taken off, with additions that
 *   count as pay. An addition itself is based on that pay without additions.
 * - BASIC_SALARY: the monthly salary in force on the last day, with nothing off. Someone paid by the hour
 *   or day has none, so the amount is asked for.
 * - BASIC_AND_ALLOWANCES: that salary with additions that count as pay; by the hour or day: EARNED.
 *
 * ALREADY TAKEN comes from the locked periods before this one in the same month. When more was taken than the
 * month comes to, the last period gives it back (an amount below zero).
 *
 * A TYPED amount is for this payday. It replaces the calculated one, for employee and employer separately.
 *
 * Nothing is guessed: when something isn't known the amount is null, `note` says why, and it isn't in net pay
 * until someone types it. Nothing here throws.
 */
export type Takes = 'EVERY' | 'SPLIT' | 'LAST';
export type Direction = 'ADD' | 'TAKE';

export interface FixedRule {
  kind: 'FIXED';
  from: string;
  through: string | null;
  employeeCentavos: number;
  employerCentavos: number;
}

export type PayRule = (PercentRule | BracketRule | FixedRule) & {
  issuance?: string;
  source?: string;
  checkedOn?: string;
};

export interface BenefitSetup {
  id: string;
  name: string;
  direction: Direction;
  official: OfficialKey | null;
  takes: Takes;
  /** An addition that counts as pay for the benefits based on what someone earned. */
  countsAsPay: boolean;
  /** Empty and not official: amounts are only typed. */
  rules: PayRule[];
}

export interface TypedAmount {
  employeeCentavos: number | null;
  employerCentavos: number | null;
  by: string;
  at: string;
}

/** A locked period earlier in the same month. */
export interface EarlierPay extends Period {
  /** Null = not known: days without a rate. */
  grossCentavos: number | null;
  /** Additions that count as pay. */
  countedCentavos: number;
  taken: Record<string, { employee: number; employer: number }>;
}

export interface BenefitContext {
  name: string;
  period: Period;
  place: MonthPlace;
  /** The month's last for this person: the place's last, or the one with their last day. */
  isLast: boolean;
  /** Pay of this period after days taken off. Null = no rate, so no pay from here. */
  grossCentavos: number | null;
  daysWithoutRate: number;
  /** The monthly salary in force on the last day; null when paid by the hour or day. */
  salaryCentavos: number | null;
  paidBy: 'hour' | 'day' | 'month';
  earlier: EarlierPay[];
  /** Earlier days of the month they were employed that no locked period covers. */
  notLocked: Period[];
}

export interface PayItem {
  benefitId: string;
  name: string;
  direction: Direction;
  official: OfficialKey | null;
  takes: Takes;
  countsAsPay: boolean;
  /** For this payday. Below zero = given back. Null = not known, so not in net pay. */
  employeeCentavos: number | null;
  /** On top of pay, never taken from the employee. */
  employerCentavos: number | null;
  /** What it would be without a typed amount. */
  calculated: { employee: number | null; employer: number | null };
  typed: { employee: boolean; employer: boolean; by: string; at: string } | null;
  /** Which amounts someone still has to type. */
  missing: ('employee' | 'employer')[];
  note: string | null;
  /** The same in one line, for under the amount and on the payslip. Null = not worked out. */
  short: string | null;
  /** How the amount was worked out, step by step. */
  how: string[];
  basisCentavos: number | null;
  /** The rule used: its first month, the paper it is from, and when that was last checked. */
  rule: {
    text: string;
    from: string;
    issuance: string | null;
    source: string | null;
    checkedOn: string | null;
  } | null;
  /** What an official table's amount is made of, for the whole month. */
  parts: Part[];
}

type Worked = Pick<PayItem, 'note' | 'short' | 'how' | 'basisCentavos' | 'rule' | 'parts'> & {
  employee: number | null;
  employer: number | null;
};

const nothing = (note: string | null = null, how: string[] = []): Worked => ({
  employee: 0, employer: 0, note, short: null, how, basisCentavos: null, rule: null, parts: [],
});
/** Not known: has to be typed. */
const ask = (note: string): Worked => ({ ...nothing(note), employee: null, employer: null });

const sum = (numbers: number[]) => numbers.reduce((n, x) => n + x, 0);
const covers = (r: PayRule, month: string) =>
  r.from <= month && (r.through === null || month <= r.through);

export function ruleText(rule: PayRule, takes: Takes): string {
  if (rule.kind === 'FIXED')
    return `${pesos(rule.employeeCentavos)}${takes === 'EVERY' ? ' each payday' : ' a month'}`;
  if (rule.kind === 'BRACKETS') return 'Table';
  const limits = [
    rule.floorCentavos !== null && `at least on ${pesos(rule.floorCentavos)}`,
    rule.capCentavos !== null && `at most on ${pesos(rule.capCentavos)}`,
  ].filter(Boolean);
  return [percent(rule.employeeRate), ...limits].join(', ');
}

/** The pay a benefit goes by, or why it isn't known. `salary`: it is a monthly salary, in words, not pay so far. */
function basisOf(
  b: BenefitSetup,
  c: BenefitContext,
  rule: PercentRule | BracketRule,
  addedNow: number,
): { centavos: number; how: string; salary?: string } | { note: string } {
  const kind = b.official ? OFFICIAL_BENEFITS[b.official].basis : 'EARNED';
  const withAdditions = b.direction === 'TAKE';
  if (kind === 'BASIC_SALARY') {
    if (c.salaryCentavos === null)
      return {
        note: `${b.name} goes by a monthly salary, and ${c.name} is paid by the ${c.paidBy}. Type the amount.`,
      };
    return {
      centavos: c.salaryCentavos,
      how: `Monthly salary ${pesos(c.salaryCentavos)}`,
      salary: 'monthly salary',
    };
  }
  const counted = withAdditions ? addedNow + sum(c.earlier.map((e) => e.countedCentavos)) : 0;
  const monthly = b.takes !== 'EVERY';
  const waits = {
    note: `${c.notLocked.map((p) => dayRange(p.from, p.to)).join(', ')} is not locked, so the month's pay isn't known. Lock that first, or type the amount.`,
  };
  if (kind === 'BASIC_AND_ALLOWANCES' && c.salaryCentavos !== null) {
    const cap = rule.kind === 'PERCENT' ? rule.capCentavos : null;
    // From the cap on, additions make no difference
    if (c.notLocked.length && (cap === null || c.salaryCentavos < cap)) return waits;
    return {
      centavos: c.salaryCentavos + counted,
      how: `Monthly salary ${pesos(c.salaryCentavos)}${counted ? ` + additions ${pesos(counted)}` : ''}`,
      salary: counted ? 'monthly salary with additions' : 'monthly salary',
    };
  }
  if (monthly && c.notLocked.length) return waits;
  if (c.daysWithoutRate > 0 || (monthly && c.earlier.some((e) => e.grossCentavos === null)))
    return { note: "Some days have no rate, so the pay isn't known. Set the rate, or type the amount." };
  const now = (c.grossCentavos ?? 0) + (withAdditions ? addedNow : 0);
  if (!monthly) return { centavos: Math.max(now, 0), how: `Pay of this period ${pesos(now)}` };
  const parts = [
    ...c.earlier.map((e) => ({
      name: dayRange(e.from, e.to),
      centavos: (e.grossCentavos ?? 0) + (withAdditions ? e.countedCentavos : 0),
    })),
    { name: dayRange(c.period.from, c.period.to), centavos: now },
  ];
  const total = Math.max(sum(parts.map((p) => p.centavos)), 0);
  return {
    centavos: total,
    how:
      parts.length === 1
        ? `Pay ${pesos(total)}`
        : `Pay of the month ${pesos(total)}: ${parts.map((p) => `${p.name} ${pesos(p.centavos)}`).join(' + ')}`,
  };
}

/** "Pay of ₱18,000 is in the ₱17,750 to ₱18,249.99 bracket, employee share ₱900" */
function shortText(rule: PercentRule | BracketRule, basis: number, salary: string | undefined, m: Contribution): string {
  const share = `employee share ${roundPesos(m.employeeMonthCentavos)}`;
  const pay = salary ? `M${salary.slice(1)}` : 'Pay';
  if (rule.kind === 'BRACKETS') {
    const at = rule.brackets.filter((b) => b.payFrom <= basis).length - 1;
    const next = rule.brackets[at + 1]?.payFrom;
    const from = roundPesos(rule.brackets[at].payFrom);
    const range = next === undefined ? `${from} and up` : `${from} to ${roundPesos(next - 1)}`;
    return `${pay} of ${roundPesos(basis)} is in the ${range} bracket, ${share}`;
  }
  const { floorCentavos: floor, capCentavos: cap, lowPay } = rule;
  const rate = percent(lowPay && basis <= lowPay.upToCentavos ? lowPay.employeeRate : rule.employeeRate);
  if (floor !== null && basis < floor)
    return `${pay} of ${roundPesos(basis)} counts as ${roundPesos(floor)}, the lowest: ${rate}, ${share}`;
  if (cap !== null && basis > cap)
    return `${pay} of ${roundPesos(basis)} counts as ${roundPesos(cap)}, the highest: ${rate}, ${share}`;
  return `${rate} of the ${salary ?? 'pay'} of ${roundPesos(basis)}, ${share}`;
}

/** "2.5% of ₱20,000.00 = ₱500.00", and what counted when it was below the floor or above the cap. */
function amountText(rule: PercentRule | BracketRule, basis: number, m: Contribution): string[] {
  const employer = m.employerCentavos ? `, employer ${pesos(m.employerCentavos)}` : '';
  if (rule.kind === 'BRACKETS') {
    const at = rule.brackets.filter((b) => b.payFrom <= basis).length - 1;
    const next = rule.brackets[at + 1]?.payFrom;
    const from = rule.brackets[at].payFrom;
    const range = next === undefined ? `${pesos(from)} and up` : `${pesos(from)} to ${pesos(next - 1)}`;
    return [`Table, ${range}: ${pesos(m.employeeMonthCentavos)}${employer}`];
  }
  const { floorCentavos: floor, capCentavos: cap, lowPay } = rule;
  const low = lowPay && basis <= lowPay.upToCentavos;
  const counted = Math.min(Math.max(basis, floor ?? 0), cap ?? Infinity);
  return [
    ...(counted > basis ? [`Counts as ${pesos(counted)}, the lowest`] : []),
    ...(counted < basis ? [`Counts as ${pesos(counted)}, the highest`] : []),
    `${percent(low ? lowPay.employeeRate : rule.employeeRate)} of ${pesos(counted)} = ${pesos(m.employeeMonthCentavos)}${employer}`,
  ];
}

function workOut(b: BenefitSetup, c: BenefitContext, addedNow: number): Worked {
  const { month } = c.place;
  if (c.grossCentavos === null) return nothing();
  const rule = b.rules.find((r) => covers(r, month));
  if (!rule) {
    if (b.official)
      return b.takes === 'LAST' && !c.isLast
        ? nothing(lastNote(month))
        : ask(`No confirmed ${b.name} rates for ${monthName(month)} yet. Type the amount.`);
    const starts = b.rules.map((r) => r.from).sort()[0];
    return nothing(starts ? `Starts in ${monthName(starts)}` : null);
  }
  const ruleView: PayItem['rule'] = {
    text: ruleText(rule, b.takes),
    from: rule.from,
    issuance: rule.issuance ?? null,
    source: rule.source ?? null,
    checkedOn: rule.checkedOn ?? null,
  };
  const every = b.takes === 'EVERY';
  // Nothing earned all month and no salary: there is no amount to ask for
  const noPay =
    c.salaryCentavos === null && c.grossCentavos === 0 && c.daysWithoutRate === 0 && addedNow === 0 && !c.notLocked.length &&
    (every || c.earlier.every((e) => e.grossCentavos === 0 && e.countedCentavos === 0));
  if (b.takes === 'LAST' && !c.isLast) return { ...nothing(lastNote(month)), rule: ruleView };
  if (b.takes === 'SPLIT' && c.notLocked.length)
    return {
      ...ask(`${c.notLocked.map((p) => dayRange(p.from, p.to)).join(', ')} is not locked, so what was taken before isn't known. Lock that first, or type the amount.`),
      rule: ruleView,
    };

  const settle = every || c.isLast;
  const before = every
    ? { employee: 0, employer: 0 }
    : {
        employee: sum(c.earlier.map((e) => e.taken[b.id]?.employee ?? 0)),
        employer: sum(c.earlier.map((e) => e.taken[b.id]?.employer ?? 0)),
      };
  const how: string[] = [];
  let basisCentavos: number | null = null;
  let parts: Part[] = [];
  let short: string;
  let whole: { employee: number; employer: number };
  let left: { employee: number; employer: number } | null = null;

  if (rule.kind === 'FIXED') {
    whole = { employee: rule.employeeCentavos, employer: rule.employerCentavos };
    short = ruleView.text;
    how.push(ruleView.text + (whole.employer ? `, employer ${pesos(whole.employer)}` : ''));
  } else {
    if (noPay && (rule.kind === 'BRACKETS' || rule.floorCentavos !== null))
      return { ...nothing(NO_PAY), rule: ruleView, basisCentavos: 0 };
    const basis = basisOf(b, c, rule, addedNow);
    if ('note' in basis) return { ...ask(basis.note), rule: ruleView };
    how.push(basis.how);
    basisCentavos = basis.centavos;
    if (!settle && !basis.salary) {
      basisCentavos = roundedShare(basis.centavos * c.place.of, c.place.done);
      how.push(`At this pace ${pesos(basisCentavos)} for the month. The last period settles it.`);
    }
    const hasMinimum = rule.kind === 'BRACKETS' || rule.floorCentavos !== null;
    if (basisCentavos === 0 && hasMinimum)
      return { ...nothing(NO_PAY, how), rule: ruleView, basisCentavos };
    const asked: Benefit = {
      id: b.id,
      name: b.name,
      on: true,
      rules: [rule],
      typed: { employeeCentavos: null, employerCentavos: null },
      alreadyTakenCentavos: settle ? Math.max(before.employee, 0) : 0,
    };
    try {
      const [m] = contributions({ month, monthlyBasisCentavos: basisCentavos, benefits: [asked] }).items;
      whole = { employee: m.employeeMonthCentavos, employer: m.employerCentavos };
      if (settle)
        left = {
          employee: m.employeeCentavos - m.overTakenCentavos,
          employer: m.employerCentavos - before.employer,
        };
      parts = m.parts;
      short = shortText(rule, basisCentavos, basis.salary, m);
      how.push(...amountText(rule, basisCentavos, m));
    } catch {
      return { ...ask('Could not be worked out with its rule. Check the rule, or type the amount.'), how, basisCentavos, rule: ruleView };
    }
  }
  if (settle) left ??= { employee: whole.employee - before.employee, employer: whole.employer - before.employer };
  else {
    const { done, of } = c.place;
    // The month so far less what was taken. Nothing is given back before the last period.
    const due = (amount: number, taken: number) => Math.max(roundedShare(amount * done, of) - taken, 0);
    left = { employee: due(whole.employee, before.employee), employer: due(whole.employer, before.employer) };
    short += `. ${done} of ${of} parts of the month now`;
    how.push(`${done} of ${of} parts of the month: ${pesos(roundedShare(whole.employee * done, of))}`);
  }
  if (before.employee) {
    short += `. ${roundPesos(before.employee)} was taken earlier this month`;
    how.push(
      left.employee < 0
        ? `${pesos(before.employee)} was taken earlier this month: ${pesos(-left.employee)} too much, given back`
        : `${pesos(before.employee)} was taken earlier this month: ${pesos(left.employee)} left`,
    );
  }
  return { ...left, note: null, short, how, basisCentavos, rule: ruleView, parts };
}

const NO_PAY = 'No pay to work it out from. Type an amount if one is due.';
const lastNote = (month: string) => `Comes with the last pay of ${monthName(month)}`;

/** In the order the place gave them, additions first: they can count as pay for the rest. */
export function payItems(
  benefits: BenefitSetup[],
  typedOf: (benefitId: string) => TypedAmount | undefined,
  c: BenefitContext,
): PayItem[] {
  let addedNow = 0;
  const item = (b: BenefitSetup): PayItem => {
    const { employee, employer, ...rest } = workOut(b, c, addedNow);
    const typed = typedOf(b.id);
    const amounts = {
      employee: typed?.employeeCentavos ?? employee,
      employer: typed?.employerCentavos ?? employer,
    };
    if (b.direction === 'ADD' && b.countsAsPay) addedNow += amounts.employee ?? 0;
    return {
      benefitId: b.id,
      name: b.name,
      direction: b.direction,
      official: b.official,
      takes: b.takes,
      countsAsPay: b.countsAsPay,
      employeeCentavos: amounts.employee,
      employerCentavos: amounts.employer,
      calculated: { employee, employer },
      typed: typed
        ? {
            employee: typed.employeeCentavos !== null,
            employer: typed.employerCentavos !== null,
            by: typed.by,
            at: typed.at,
          }
        : null,
      missing: (['employee', 'employer'] as const).filter((who) => amounts[who] === null),
      ...rest,
      // Typed: why it couldn't be worked out no longer matters
      note: typed?.employeeCentavos != null && amounts.employer !== null ? null : rest.note,
    };
  };
  const added = benefits.filter((b) => b.direction === 'ADD').map(item);
  return [...added, ...benefits.filter((b) => b.direction === 'TAKE').map(item)];
}

export interface FinalPay {
  additionsCentavos: number;
  deductionsCentavos: number;
  /** Null = no pay here: no rate and nothing typed. */
  netCentavos: number | null;
  employerCentavos: number;
}

export function finalPay(grossCentavos: number | null, items: PayItem[]): FinalPay {
  const total = (direction: Direction) =>
    sum(items.filter((i) => i.direction === direction).map((i) => i.employeeCentavos ?? 0));
  const additionsCentavos = total('ADD');
  const deductionsCentavos = total('TAKE');
  const isPaid = grossCentavos !== null || additionsCentavos !== 0 || deductionsCentavos !== 0;
  return {
    additionsCentavos,
    deductionsCentavos,
    netCentavos: isPaid ? (grossCentavos ?? 0) + additionsCentavos - deductionsCentavos : null,
    employerCentavos: sum(items.map((i) => i.employerCentavos ?? 0)),
  };
}
