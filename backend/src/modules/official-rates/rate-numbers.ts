import { BadRequestException } from '@nestjs/common';
import type { OfficialBenefit } from '@prisma/client';
import {
  contributions,
  type BracketRule,
  type PercentRule,
} from '../pay/contributions';

/**
 * What a super admin types for an official rate, checked strictly, and the calculation rule made from it.
 * Money is whole centavos, rates are hundredths of a percent (250 = 2.5%), as in modules/pay/contributions.ts.
 */
export interface SssNumbers {
  /** Salary credits go from lowest to highest in equal steps. Pay goes to the nearest credit, halfway up. */
  lowestCredit: number;
  highestCredit: number;
  step: number;
  /** Credit above this goes to the provident fund (MPF). */
  regularUpTo: number;
  employeeRate: number;
  employerRate: number;
  /** Employees' Compensation, paid by the employer: ecLow, or ecHigh from a credit of ecHighFrom. */
  ecLow: number;
  ecHigh: number;
  ecHighFrom: number;
}
export interface PercentNumbers {
  floor: number | null;
  cap: number | null;
  employeeRate: number;
  employerRate: number;
  /** Pag-IBIG only: another employee rate for pay up to and including this. */
  lowPayUpTo: number | null;
  lowPayEmployeeRate: number | null;
}
export type RateNumbers = SssNumbers | PercentNumbers;
export type NumbersRule = Omit<BracketRule, 'from' | 'through'> | Omit<PercentRule, 'from' | 'through'>;

/** The numbers behind contribution-tables.ts. A test compares what they make with that file. */
export const FIRST_NUMBERS: Record<OfficialBenefit, RateNumbers> = {
  SSS: {
    lowestCredit: 5_000_00, highestCredit: 35_000_00, step: 500_00, regularUpTo: 20_000_00,
    employeeRate: 500, employerRate: 1000, ecLow: 10_00, ecHigh: 30_00, ecHighFrom: 15_000_00,
  },
  PHILHEALTH: {
    floor: 10_000_00, cap: 100_000_00, employeeRate: 250, employerRate: 250, lowPayUpTo: null, lowPayEmployeeRate: null,
  },
  PAGIBIG: {
    floor: null, cap: 10_000_00, employeeRate: 200, employerRate: 200, lowPayUpTo: 1_500_00, lowPayEmployeeRate: 100,
  },
};

const LABELS: Record<string, string> = {
  lowestCredit: 'Lowest salary credit', highestCredit: 'Highest salary credit', step: 'Step between credits',
  regularUpTo: 'Regular SSS up to', employeeRate: 'Employee rate', employerRate: 'Employer rate',
  ecLow: 'EC', ecHigh: 'Higher EC', ecHighFrom: 'Higher EC from', floor: 'Lowest pay counted',
  cap: 'Highest pay counted', lowPayUpTo: 'Low pay up to', lowPayEmployeeRate: 'Employee rate for low pay',
};
const RATES = new Set(['employeeRate', 'employerRate', 'lowPayEmployeeRate']);
const MAY_BE_EMPTY = new Set(['floor', 'cap', 'lowPayUpTo', 'lowPayEmployeeRate']);
/** No contribution was ever near these. More is a typing mistake. */
const HIGHEST_RATE = 2_000;
const HIGHEST_AMOUNT = 1_000_000_00;

const wrong = (message: string) => new BadRequestException(message);

/** Exactly the fields of this benefit, each a sensible whole number, and sensible together. */
export function readNumbers(benefit: OfficialBenefit, input: unknown): RateNumbers {
  const fields = Object.keys(FIRST_NUMBERS[benefit]);
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw wrong('Type the rates');
  const given = input as Record<string, unknown>;
  const extra = Object.keys(given).find((k) => !fields.includes(k));
  if (extra) throw wrong(`Not a number of this benefit: ${extra.slice(0, 40)}`);
  const out: Record<string, number | null> = {};
  for (const key of fields) {
    const value = given[key];
    if (value === null && MAY_BE_EMPTY.has(key)) {
      out[key] = null;
      continue;
    }
    const isRate = RATES.has(key);
    const lowest = key === 'ecLow' || key === 'ecHigh' ? 0 : 1;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < lowest) {
      throw wrong(`${LABELS[key]} is missing or not a right number`);
    }
    if (value > (isRate ? HIGHEST_RATE : HIGHEST_AMOUNT)) {
      throw wrong(`${LABELS[key]} is too high: at most ${isRate ? '20%' : '₱1,000,000'}`);
    }
    out[key] = value;
  }
  if (benefit === 'SSS') checkSss(out as unknown as SssNumbers);
  else checkPercent(benefit, out as unknown as PercentNumbers);
  return out as unknown as RateNumbers;
}

function checkSss(n: SssNumbers) {
  if (n.highestCredit <= n.lowestCredit) throw wrong('The highest salary credit must be above the lowest');
  if ((n.highestCredit - n.lowestCredit) % n.step !== 0) {
    throw wrong('The steps do not end at the highest salary credit');
  }
  const count = (n.highestCredit - n.lowestCredit) / n.step + 1;
  if (count > 300) throw wrong('That makes too many brackets. Check the step');
  if (n.step % 2 !== 0) throw wrong('The step must be a whole number of pesos');
  if (n.regularUpTo < n.lowestCredit || n.regularUpTo > n.highestCredit) {
    throw wrong('Regular SSS must end between the lowest and the highest salary credit');
  }
  if (n.ecHighFrom < n.lowestCredit || n.ecHighFrom > n.highestCredit) {
    throw wrong('The higher EC must start between the lowest and the highest salary credit');
  }
  if (n.ecHigh < n.ecLow) throw wrong('The higher EC must not be below the other one');
  if (n.ecHigh > 1_000_00) throw wrong('EC is too high: at most ₱1,000');
  // Amounts in the official table are exact. Parts of a centavo mean a wrong number.
  const exact = [n.lowestCredit, n.step, n.regularUpTo].every(
    (c) => (c * n.employeeRate) % 10_000 === 0 && (c * n.employerRate) % 10_000 === 0,
  );
  if (!exact) throw wrong('These rates give parts of a centavo. Check the rates and the step');
}

function checkPercent(benefit: OfficialBenefit, n: PercentNumbers) {
  if (n.floor !== null && n.cap !== null && n.floor >= n.cap) {
    throw wrong('The lowest pay counted must be below the highest');
  }
  if ((n.lowPayUpTo === null) !== (n.lowPayEmployeeRate === null)) {
    throw wrong('Low pay needs both an amount and a rate, or neither');
  }
  if (n.lowPayUpTo === null || n.lowPayEmployeeRate === null) return;
  if (benefit !== 'PAGIBIG') throw wrong('Only Pag-IBIG has another rate for low pay');
  if (n.lowPayEmployeeRate > n.employeeRate) throw wrong('The rate for low pay must not be above the normal one');
  if (n.cap !== null && n.lowPayUpTo >= n.cap) throw wrong('Low pay must be below the highest pay counted');
}

export function ruleOf(benefit: OfficialBenefit, numbers: RateNumbers): NumbersRule {
  if (benefit === 'SSS') return sssRule(numbers as SssNumbers);
  const n = numbers as PercentNumbers;
  return {
    kind: 'PERCENT',
    floorCentavos: n.floor,
    capCentavos: n.cap,
    employeeRate: n.employeeRate,
    employerRate: n.employerRate,
    ...(n.lowPayUpTo !== null &&
      n.lowPayEmployeeRate !== null && { lowPay: { upToCentavos: n.lowPayUpTo, employeeRate: n.lowPayEmployeeRate } }),
  };
}

function sssRule(n: SssNumbers): Omit<BracketRule, 'from' | 'through'> {
  const of = (credit: number, rate: number) => (credit * rate) / 10_000;
  const brackets: BracketRule['brackets'] = [];
  for (let credit = n.lowestCredit; credit <= n.highestCredit; credit += n.step) {
    const regular = Math.min(credit, n.regularUpTo);
    const provident = credit - regular;
    brackets.push({
      payFrom: credit === n.lowestCredit ? 0 : credit - n.step / 2,
      parts: [
        { name: 'Regular SSS', employeeCentavos: of(regular, n.employeeRate), employerCentavos: of(regular, n.employerRate) },
        { name: 'Provident fund (MPF)', employeeCentavos: of(provident, n.employeeRate), employerCentavos: of(provident, n.employerRate) },
        { name: "Employees' Compensation (EC)", employeeCentavos: 0, employerCentavos: credit < n.ecHighFrom ? n.ecLow : n.ecHigh },
      ],
    });
  }
  return { kind: 'BRACKETS', brackets };
}

const peso = (centavos: number) =>
  `₱${(centavos / 100).toLocaleString('en-US', { minimumFractionDigits: centavos % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const percent = (rate: number) => `${rate / 100}%`;

export interface Line {
  name: string;
  value: string;
}

/** The numbers in plain words. The same names in the same order for the same benefit, so two can be put side by side. */
export function inWords(benefit: OfficialBenefit, numbers: RateNumbers): Line[] {
  if (benefit === 'SSS') {
    const n = numbers as SssNumbers;
    return [
      { name: 'Employee pays', value: percent(n.employeeRate) },
      { name: 'Employer pays', value: percent(n.employerRate) },
      { name: 'Salary credit', value: `${peso(n.lowestCredit)} to ${peso(n.highestCredit)}, in steps of ${peso(n.step)}` },
      { name: 'Provident fund', value: `The part of the credit above ${peso(n.regularUpTo)}` },
      { name: 'Employer also pays EC', value: `${peso(n.ecLow)}, or ${peso(n.ecHigh)} from a credit of ${peso(n.ecHighFrom)}` },
    ];
  }
  const n = numbers as PercentNumbers;
  return [
    { name: 'Employee pays', value: percent(n.employeeRate) },
    { name: 'Employer pays', value: percent(n.employerRate) },
    { name: 'Lowest pay counted', value: n.floor === null ? 'None' : peso(n.floor) },
    { name: 'Highest pay counted', value: n.cap === null ? 'None' : peso(n.cap) },
    ...(benefit === 'PAGIBIG'
      ? [{
          name: 'Low pay',
          value: n.lowPayUpTo === null || n.lowPayEmployeeRate === null
            ? 'No other rate'
            : `Employee pays ${percent(n.lowPayEmployeeRate)} at ${peso(n.lowPayUpTo)} a month or less`,
        }]
      : []),
  ];
}

/** Low, usual and high pay, so that a mistake in a floor, a cap or a rate shows. */
const SAMPLE_PAY = [1_500_00, 8_000_00, 15_000_00, 25_000_00, 40_000_00, 120_000_00];

export interface Example {
  payCentavos: number;
  employeeCentavos: number;
  employerCentavos: number;
}

/** Worked out by the same calculation that pay uses. */
export function examples(rule: NumbersRule): Example[] {
  const month = '2000-01';
  return SAMPLE_PAY.map((payCentavos) => {
    const [item] = contributions({
      month,
      monthlyBasisCentavos: payCentavos,
      benefits: [{
        id: 'x', name: 'Example', on: true, alreadyTakenCentavos: 0,
        typed: { employeeCentavos: null, employerCentavos: null },
        rules: [{ ...rule, from: month, through: null }],
      }],
    }).items;
    return { payCentavos, employeeCentavos: item.employeeCentavos, employerCentavos: item.employerCentavos };
  });
}
