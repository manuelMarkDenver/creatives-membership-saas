import type { Source } from './premium-rates';

/**
 * The Philippine tables for withholding tax on pay, for employees of a private business: per payday, per year, the
 * yearly tax-free limit for 13th month pay and other benefits, and the limits of small tax-free benefits.
 *
 * How to keep this right:
 * - Money is whole centavos. Rates are whole percents.
 * - A table goes by the day pay is PAID, not the days it is for: "for compensation paid starting January 1, 2023".
 * - `through` is the last day someone checked for, NOT an end the law gives. Past it withholding-tax.ts asks for an
 *   amount instead of guessing.
 * - To go on: look for a new law and new BIR regulations, then move `through` and `checkedOn`. If a number changed,
 *   close the old table and add a new one; never edit an old one, or days already paid change.
 *
 * 2027 IS NOT CONFIRMED. The table in force has no end date. But House Bill 10345 would make the first 350,000 a year
 * free of tax from January 1, 2027. A House committee passed it on August 10, 2026. No news of a signed law was found
 * on December 22, 2026, and no news about the bill after August. Check that first, then move `through`.
 */
export const TAX_SOURCES = {
  rr11: {
    name: 'BIR Revenue Regulations No. 11-2018, sections 6 and 7',
    date: '2018-01-31',
    url: 'https://bir-cdn.bir.gov.ph/local/pdf/RR%20No.%2011-2018.pdf',
    read: 'ORIGINAL',
  },
  annexD: {
    name: 'RR 11-2018, Annex D: table from January 1, 2018 to December 31, 2022',
    date: '2018-01-31',
    url: 'https://bir-cdn.bir.gov.ph/local/pdf/Annex%20D%20RR%2011-2018.pdf',
    read: 'ORIGINAL',
  },
  annexE: {
    name: 'RR 11-2018, Annex E: table from January 1, 2023 and onwards',
    date: '2018-01-31',
    url: 'https://bir-cdn.bir.gov.ph/local/pdf/Annex%20E%20RR%2011-2018.pdf',
    read: 'ORIGINAL',
  },
  birPage: {
    name: 'BIR website, Withholding Tax, as the Internet Archive saved it in 2023',
    date: '2023',
    url: 'https://web.archive.org/web/20230601/https://www.bir.gov.ph/index.php/tax-information/withholding-tax.html',
    read: 'ORIGINAL',
  },
  /** Only for pay every 2 weeks and irregular pay: RR 11-2018 keeps those lines and prints them as "xxx". */
  rr298: {
    name: 'BIR Revenue Regulations No. 2-98, section 2.79(B)(5)(c), on two websites that are not from the government',
    date: '1998-04-17',
    url: 'https://www.philippinecpa.com/2011/06/withholding-tax-rr-2-98.html',
    read: 'LAW_TEXT',
  },
  rmc50: {
    name: 'BIR Revenue Memorandum Circular No. 50-2018, questions 3 to 14 and 51',
    date: '2018-05-11',
    url: 'https://bir-cdn.bir.gov.ph/local/pdf/RMC%20No%2050-2018.pdf',
    read: 'ORIGINAL',
  },
  rr29: {
    name: 'BIR Revenue Regulations No. 29-2025 (small tax-free benefits)',
    date: '2025-10-27',
    url: 'https://bir-cdn.bir.gov.ph/BIR/pdf/RR%20No.%2029-2025.pdf',
    read: 'ORIGINAL',
  },
  train: {
    name: 'RA 10963 (TRAIN), sections 5, 9 and 14',
    date: '2017-12-19',
    url: 'https://lawphil.net/statutes/repacts/ra2017/ra_10963_2017.html',
    read: 'LAW_TEXT',
  },
  soriano: {
    name: 'Soriano v. Secretary of Finance, G.R. No. 184450 (when the minimum wage exemption ends)',
    date: '2017-01-24',
    url: 'https://lawphil.net/judjuris/juri2017/jan2017/gr_184450_2017.html',
    read: 'LAW_TEXT',
  },
  bill10345: {
    name: 'House Bill 10345 (350,000 free of tax from 2027), as SunStar gives it. Not a law',
    date: '2026-07-28',
    url: 'https://www.sunstar.com.ph/manila/dy-marcos-file-bill-raising-tax-free-income-ceiling-to-p350000',
    read: 'SECONDARY',
  },
} satisfies Record<string, Source>;
export type TaxSourceKey = keyof typeof TAX_SOURCES;

/** From this much: `base`, and `percent` of what is over it. */
export interface TaxBracket {
  over: number;
  base: number;
  percent: number;
}

/** The four printed tables. Other paydays are worked out from one of them. */
export type TaxTable = 'DAILY' | 'WEEKLY' | 'TWICE_A_MONTH' | 'MONTHLY';

export interface TaxRule {
  /** First and last day of payment. */
  from: string;
  through: string;
  checkedOn: string;
  tables: Record<TaxTable, TaxBracket[]>;
  yearly: TaxBracket[];
  /** 13th month pay and other benefits: free up to this much a year, together. */
  benefitsFreeCentavos: number;
  sources: TaxSourceKey[];
}

/** From pesos as printed: [over, tax on that, percent of the rest]. The first bracket pays nothing. */
const brackets = (...printed: [number, number, number][]): TaxBracket[] => [
  { over: 0, base: 0, percent: 0 },
  ...printed.map(([over, base, percent]) => ({ over: Math.round(over * 100), base: Math.round(base * 100), percent })),
];

/**
 * The BIR prints ranges such as "685 to 1,095" and "1,096 to 2,191". Something in between, 1,095.50, is in the lower
 * one. From 2023 both give the same tax there to the centavo, because each base is exactly what the bracket before
 * it comes to. In the table for 2018 to 2022 the bases are a little off, as printed.
 */
export const TAX_RULES: TaxRule[] = [
  {
    from: '2018-01-01',
    through: '2022-12-31',
    checkedOn: '2026-12-22',
    tables: {
      DAILY: brackets([685, 0, 20], [1_096, 82.19, 25], [2_192, 356.16, 30], [5_479, 1_342.47, 32], [21_918, 6_602.74, 35]),
      WEEKLY: brackets([4_808, 0, 20], [7_692, 576.92, 25], [15_385, 2_500, 30], [38_462, 9_423.08, 32], [153_846, 46_346.15, 35]),
      TWICE_A_MONTH: brackets([10_417, 0, 20], [16_667, 1_250, 25], [33_333, 5_416.67, 30], [83_333, 20_416.67, 32], [333_333, 100_416.67, 35]),
      MONTHLY: brackets([20_833, 0, 20], [33_333, 2_500, 25], [66_667, 10_833.33, 30], [166_667, 40_833.33, 32], [666_667, 200_833.33, 35]),
    },
    yearly: brackets([250_000, 0, 20], [400_000, 30_000, 25], [800_000, 130_000, 30], [2_000_000, 490_000, 32], [8_000_000, 2_410_000, 35]),
    benefitsFreeCentavos: 90_000_00,
    sources: ['annexD', 'rr11', 'train'],
  },
  {
    // Annex E has a printing error in the last daily bracket, "6,034.00.30". The BIR's own page says 6,034.30, and
    // so does the bracket before it: 1,102.60 + 30% of 16,439.
    from: '2023-01-01',
    through: '2026-12-31',
    checkedOn: '2026-12-22',
    tables: {
      DAILY: brackets([685, 0, 15], [1_096, 61.65, 20], [2_192, 280.85, 25], [5_479, 1_102.6, 30], [21_918, 6_034.3, 35]),
      WEEKLY: brackets([4_808, 0, 15], [7_692, 432.6, 20], [15_385, 1_971.2, 25], [38_462, 7_740.45, 30], [153_846, 42_355.65, 35]),
      TWICE_A_MONTH: brackets([10_417, 0, 15], [16_667, 937.5, 20], [33_333, 4_270.7, 25], [83_333, 16_770.7, 30], [333_333, 91_770.7, 35]),
      MONTHLY: brackets([20_833, 0, 15], [33_333, 1_875, 20], [66_667, 8_541.8, 25], [166_667, 33_541.8, 30], [666_667, 183_541.8, 35]),
    },
    yearly: brackets([250_000, 0, 15], [400_000, 22_500, 20], [800_000, 102_500, 25], [2_000_000, 402_500, 30], [8_000_000, 2_202_500, 35]),
    benefitsFreeCentavos: 90_000_00,
    sources: ['annexE', 'birPage', 'rr11', 'train', 'bill10345'],
  },
];

/** The tables for pay that is paid on a day. Null = nobody has checked that day. */
export const taxRuleOn = (paidOn: string): TaxRule | null =>
  TAX_RULES.find((r) => r.from <= paidOn && paidOn <= r.through) ?? null;

export type DeMinimisKey =
  | 'RICE' | 'LAUNDRY' | 'CLOTHING' | 'MEDICAL_CASH' | 'MEDICAL_HELP' | 'AWARDS' | 'GIFTS' | 'CBA_AND_PRODUCTIVITY'
  | 'UNUSED_LEAVE' | 'OVERTIME_MEALS';

export interface DeMinimisLimit {
  key: DeMinimisKey;
  name: string;
  /** Null = the limit is not an amount: see `limit`. */
  centavos: number | null;
  per: 'DAY' | 'MONTH' | 'HALF_YEAR' | 'YEAR';
  /** As the BIR says it, in short. */
  limit: string;
}

export interface DeMinimisRule {
  from: string;
  through: string;
  checkedOn: string;
  limits: DeMinimisLimit[];
  sources: TaxSourceKey[];
}

/**
 * Small benefits ("de minimis") that are free of tax up to a limit, for minimum wage earners and everyone else. What
 * is over the limit isn't taxed yet: it counts as other benefits, under the yearly 90,000 (RMC 50-2018, answer 5).
 * In force 15 days after the BIR put it on its website on December 22, 2025: January 6, 2026 (that date is as KPMG
 * and Grant Thornton give it). The limits before that aren't here.
 *
 * Only what is on this list. A meal or transport allowance of every day is not, so it is taxable.
 */
export const DE_MINIMIS_RULES: DeMinimisRule[] = [
  {
    from: '2026-01-06',
    through: '2026-12-31',
    checkedOn: '2026-12-22',
    limits: [
      { key: 'RICE', name: 'Rice allowance', centavos: 2_500_00, per: 'MONTH', limit: '2,500 or one 50 kg sack a month' },
      { key: 'LAUNDRY', name: 'Laundry allowance', centavos: 400_00, per: 'MONTH', limit: '400 a month' },
      { key: 'CLOTHING', name: 'Uniform and clothing allowance', centavos: 8_000_00, per: 'YEAR', limit: '8,000 a year' },
      { key: 'MEDICAL_CASH', name: 'Medical cash allowance for dependents', centavos: 2_000_00, per: 'HALF_YEAR', limit: '2,000 per half year, or 333 a month' },
      { key: 'MEDICAL_HELP', name: 'Medical assistance, for real costs', centavos: 12_000_00, per: 'YEAR', limit: '12,000 a year' },
      { key: 'AWARDS', name: 'Awards for years of service or safety, by a written plan', centavos: 12_000_00, per: 'YEAR', limit: '12,000 a year' },
      { key: 'GIFTS', name: 'Gifts at Christmas and big anniversaries', centavos: 6_000_00, per: 'YEAR', limit: '6,000 a year' },
      { key: 'CBA_AND_PRODUCTIVITY', name: 'Benefits from a union agreement and productivity bonuses, together', centavos: 12_000_00, per: 'YEAR', limit: '12,000 a year' },
      { key: 'UNUSED_LEAVE', name: 'Unused vacation leave paid out', centavos: null, per: 'YEAR', limit: '12 days a year' },
      { key: 'OVERTIME_MEALS', name: 'Meal allowance for overtime and night shifts', centavos: null, per: 'DAY', limit: "30% of the region's minimum wage a day" },
    ],
    sources: ['rr29', 'rmc50'],
  },
];

export const deMinimisOn = (paidOn: string): DeMinimisRule | null =>
  DE_MINIMIS_RULES.find((r) => r.from <= paidOn && paidOn <= r.through) ?? null;
