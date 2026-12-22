import type { BracketRule, PercentRule, Rule } from './contributions';

/**
 * Three ready-made benefits with the official rules: SSS, PhilHealth and Pag-IBIG, for employees of a
 * private business (not household helpers, OFWs, self-employed or voluntary members, who have other
 * schedules). A place can use these, or write its own benefits.
 *
 * How to keep this right:
 * - Money is whole centavos. Rates are in hundredths of a percent (500 = 5%).
 * - A rule counts from its `from` month to its `through` month. `through` is the last month someone checked
 *   that nothing had changed, NOT an end date the agency announced: none of the three has announced one.
 *   Past it the calculation stops with an error instead of guessing.
 * - To go on after `through`: open the source, check for a newer circular, then move `through` and
 *   `checkedOn`. If the numbers changed, close the old rule and add a new one; never edit an old one, or
 *   months already paid change.
 */
export type OfficialRule = Rule & {
  through: string;
  /** The circular, by number. */
  issuance: string;
  source: string;
  /** The day the source was last opened and compared, YYYY-MM-DD. */
  checkedOn: string;
};

/**
 * SSS: pay falls in a bracket, the bracket gives a salary credit, and every amount is a share of that
 * credit. Credits go from 5,000 to 35,000 in steps of 500. The first bracket is everything below 5,250, the
 * last everything from 34,750. Employee 5%, employer 10%.
 * - Credit up to 20,000 is regular SSS; the rest goes to the Mandatory Provident Fund (MPF, before: WISP).
 * - Employees' Compensation (EC) is a fixed amount paid by the employer only: 10, or 30 from a credit of
 *   15,000.
 * Every amount is a whole number of pesos, so nothing is rounded here.
 */
function sssBrackets2025(): BracketRule['brackets'] {
  const brackets: BracketRule['brackets'] = [];
  for (let credit = 5_000_00; credit <= 35_000_00; credit += 500_00) {
    const regular = Math.min(credit, 20_000_00);
    const provident = credit - regular;
    brackets.push({
      payFrom: credit === 5_000_00 ? 0 : credit - 250_00,
      parts: [
        {
          name: 'Regular SSS',
          employeeCentavos: regular / 20,
          employerCentavos: regular / 10,
        },
        {
          name: 'Provident fund (MPF)',
          employeeCentavos: provident / 20,
          employerCentavos: provident / 10,
        },
        {
          name: "Employees' Compensation (EC)",
          employeeCentavos: 0,
          employerCentavos: credit < 15_000_00 ? 10_00 : 30_00,
        },
      ],
    });
  }
  return brackets;
}

/**
 * Read from the signed circular (a scan). SSS's own contribution page still shows this table, and no 2025
 * or 2026 circular on its list replaces it. RA 11199, section 4(a)(9), has no step after 2025.
 *
 * News in November 2026 spoke of a "10-percent adjustment in 2027". SSS's own announcement of the pension
 * reform has a 10% PENSION increase in September 2027 and says it needs no contribution increase.
 *
 * Basis: everything actually earned in the month, with cost of living allowance (RA 11199, section 8(f)).
 */
const SSS_RULES: (BracketRule & OfficialRule)[] = [
  {
    kind: 'BRACKETS',
    from: '2025-01',
    through: '2026-12',
    issuance: 'SSS Circular 2024-006',
    source:
      'https://www.sss.gov.ph/wp-content/uploads/2024/12/CI-2024-006-Publication.pdf',
    checkedOn: '2026-12-22',
    brackets: sssBrackets2025(),
  },
];

/**
 * The printed schedule (Circular 2020-0005) stops at "2024 to 2025", and so does the one in RA 11223. That
 * it goes on in 2026 at the same rate, floor and ceiling is from PhilHealth Advisory 2026-0042 (21 July 2026):
 * https://www.philhealth.gov.ph/advisories/2026/PA2026-0042.pdf
 * No later 2026 circular or advisory title on its website is about the rate.
 *
 * NOT CONFIRMED: rounding. The circular says "computed straight" and "equally shared" and nothing about
 * parts of a centavo, so an accountant has to confirm that each share is rounded on its own.
 *
 * Basis: the fixed basic salary, without overtime and allowances, and with nothing off for absences.
 *
 * A person with disability or a solo parent whose papers PhilHealth has accepted pays nothing; the government
 * pays their half and the employer still pays the other (Circulars 2026-0017 and 2026-0015). For them, type 0
 * for the employee and leave the employer calculated.
 */
const PHILHEALTH_RULES: (PercentRule & OfficialRule)[] = [
  {
    kind: 'PERCENT',
    from: '2025-01',
    through: '2026-12',
    issuance: 'PhilHealth Circular 2020-0005 and Advisory 2025-0002',
    source: 'https://www.philhealth.gov.ph/advisories/2025/PA2025-0002.pdf',
    checkedOn: '2026-12-22',
    floorCentavos: 10_000_00,
    capCentavos: 100_000_00,
    employeeRate: 250,
    employerRate: 250,
  },
];

/**
 * PARTLY CONFIRMED. The rates are in the law (RA 9679, section 7), and the maximum of 10,000 is also in DBM
 * Circular Letter 2024-2. But pagibigfund.gov.ph only shows a robot check to programs, so the circular was
 * read from a copy on an accounting firm's website, and the list of 2025 and 2026 circulars could not be
 * opened: that nothing changed in 2026 is from secondary sources only. Open the source in a browser and
 * compare before using this for real pay.
 *
 * NOT CONFIRMED: rounding. The circular's section on rates does not mention it.
 *
 * Basis: basic salary and other allowances ("fund salary").
 */
const PAGIBIG_RULES: (PercentRule & OfficialRule)[] = [
  {
    kind: 'PERCENT',
    from: '2024-02',
    through: '2026-12',
    issuance: 'Pag-IBIG Fund (HDMF) Circular 460',
    source:
      "https://www.pagibigfund.gov.ph/documents/Circular%20No.%20460%20-%20Guidelines%20on%20the%20Pag-IBIG%20Fund's%20Implementation%20of%20Increase%20in%20the%20MFS%20Effective%20February%202024.pdf",
    checkedOn: '2026-12-22',
    floorCentavos: null,
    capCentavos: 10_000_00,
    employeeRate: 200,
    employerRate: 200,
    lowPay: { upToCentavos: 1_500_00, employeeRate: 100 },
  },
];

/**
 * What each official rule means by monthly pay. The caller works it out and passes it as `basisCentavos`.
 * - EARNED: everything actually earned in the month. A fixed monthly salary does not replace it.
 * - BASIC_SALARY: the fixed monthly basic salary, when someone has one. Hourly and daily staff need an
 *   equivalent monthly rate, and which one is for an accountant to say.
 * - BASIC_AND_ALLOWANCES: basic salary and allowances. From 10,000 it makes no difference: that is the cap.
 */
export type OfficialBasis = 'EARNED' | 'BASIC_SALARY' | 'BASIC_AND_ALLOWANCES';

export const OFFICIAL_BENEFITS = {
  sss: { name: 'SSS', basis: 'EARNED', rules: SSS_RULES },
  philhealth: {
    name: 'PhilHealth',
    basis: 'BASIC_SALARY',
    rules: PHILHEALTH_RULES,
  },
  pagibig: {
    name: 'Pag-IBIG',
    basis: 'BASIC_AND_ALLOWANCES',
    rules: PAGIBIG_RULES,
  },
} satisfies Record<
  string,
  { name: string; basis: OfficialBasis; rules: OfficialRule[] }
>;
