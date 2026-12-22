import { Rate, rateOn, roundedShare } from './pay-money';
import type { OvertimeView, PremiumItem } from './pay-premiums';
import { addDays, dayNumber, isDay, lastDayOf } from './pay-periods';
import { dayRange, duration, pesos } from './pay-text';
import type { Source } from './premium-rates';

/**
 * 13th month pay for employees of a private business in the Philippines: one twelfth of the basic salary they earned
 * in the calendar year.
 *
 * WHAT COUNTS AS BASIC SALARY, by the lines of a payday (`basicForThirteenth`). The law's words: "all remunerations
 * or earnings paid by his or her employer for services rendered", without "allowances and monetary benefits which are
 * not considered or integrated as part of the regular or basic salary, such as the cash equivalent of unused vacation
 * and sick leave credits, overtime, premium, night shift differential and holiday pay, and cost of living allowance".
 * - Counts: basic pay, less days typed off, late, absent and unpaid leave. Paid leave: the handbook's own
 *   example has a month with "5 days leave with pay" in full.
 * - Doesn't: overtime, night pay, the extra for rest days, special days and holidays, regular holidays without
 *   work, and additions such as allowances and commissions.
 * - By the hour, basic pay has overtime hours in it once, at 100%. All of overtime pay is left out, so that comes off.
 * - A monthly salary counts in full, with the holidays it pays for: so does the handbook's example.
 *
 * What the law leaves out counts anyway when "individual or collective agreement, company practice or policy" makes
 * it part of the basic salary: `also` and `partOfBasic`. The law gives a minimum. More is always fine.
 *
 * NOT CLEAR, so a payroll person should look at it:
 * - Paid leave of people paid by the day. The Supreme Court (San Miguel, quoted in Boie-Takeda) left payments for
 *   sick and vacation leave out; the handbook of 2024 has them in. Here they count: that is never too little.
 * - Commissions. The 1987 guidelines and the 2025 advisory count them, Boie-Takeda and the 2026 advisory don't when
 *   they are not part of basic salary. The place says so for each addition.
 * - Maternity leave: the salary differential counts (handbook, page 43). There is no line for it, so it is typed.
 *
 * WHO: rank-and-file employees who worked at least a month in the year, also those who left. The law doesn't ask it
 * for managers; the place decides. WHEN: by December 24. Half may be paid before the school year opens.
 *
 * ROUNDING: once, on the twelfth, to the nearest centavo, as in the examples: 184,219.96 / 12 = 15,351.66.
 *
 * Nothing is guessed: what isn't known gives no amount, and `missing` says why. Nothing here throws.
 */
export const THIRTEENTH_SOURCES = {
  decree: {
    name: 'Presidential Decree No. 851',
    date: '1975-12-16',
    url: 'https://lawphil.net/statutes/presdecs/pd1975/pd_851_1975.html',
    read: 'LAW_TEXT',
  },
  guidelines1987: {
    name: 'Revised Guidelines on the Implementation of the 13th Month Pay Law',
    date: '1987-11-16',
    url: 'https://chanrobles.com/PDF.LAWS/REVISED%20GUIDELINES%20ON%20THE%20IMPLEMENTATION%20OF%20THE%2013TH%20MONTH%20PAY%20LAW.pdf',
    read: 'LAW_TEXT',
  },
  handbook: {
    name: "DOLE Handbook on Workers' Statutory Monetary Benefits, 2024 edition, pages 40 to 44",
    date: '2024-09-11',
    url: 'https://nwpc.dole.gov.ph/wp-content/uploads/2024/11/Workers-Statutory-Monetary-Benefits-Handbook-2024-Edition.pdf',
    read: 'ORIGINAL',
  },
  monthOf30Days: {
    name: 'CIR v. Primetown Property Group, G.R. No. 162155 (quotes the Administrative Code: a month is 30 days)',
    date: '2007-08-28',
    url: 'https://lawphil.net/judjuris/juri2007/aug2007/gr_162155_2007.html',
    read: 'LAW_TEXT',
  },
  boieTakeda: {
    name: 'Boie-Takeda Chemicals v. De la Serna, G.R. No. 92174 (commissions; quotes San Miguel v. Inciong)',
    date: '1993-12-10',
    url: 'https://lawphil.net/judjuris/juri1993/dec1993/gr_92174_1993.html',
    read: 'LAW_TEXT',
  },
  advisory2025: {
    name: 'DOLE labor advisory on 13th month pay for 2025, as Grant Thornton gives it',
    date: '2025',
    url: 'https://www.grantthornton.com.ph/technical-alerts/outsourcing-alert/2025/guidelines-on-the-payment-of-13th-month-pay/',
    read: 'SECONDARY',
  },
  advisory2026: {
    name: 'DOLE Labor Advisory No. 21, series of 2026, as the Philippine News Agency gives it',
    date: '2026-11-06',
    url: 'https://www.sunstar.com.ph/manila/dole-clarifies-13th-month-pay-rules-ensures-workers-receive-rightful-benefits',
    read: 'SECONDARY',
  },
} satisfies Record<string, Source>;

/**
 * The years someone checked. To go on: look for a new DOLE labor advisory (they come out in October or November) and
 * for a law on 14th month pay (only bills so far), then move `through`.
 */
export const THIRTEENTH_CHECKED = { from: 2023, through: 2027, checkedOn: '2026-12-22' };

const isAmount = (n: number) => Number.isInteger(n) && Math.abs(n) <= 100_000_000_000;
const sum = (numbers: number[]) => numbers.reduce((n, x) => n + x, 0);

// ---- what counts ----

/** Lines that change basic pay itself. LATE, ABSENT and UNPAID_LEAVE come off; the two limits give some of that back. */
const COUNTS: PremiumItem['kind'][] = ['PAID_LEAVE', 'LATE', 'ABSENT', 'UNPAID_LEAVE', 'TAKEN_OFF_LIMIT', 'LIMIT'];
/** Lines the law leaves out, unless the place treats them as basic salary. */
export type NotBasic = Extract<
  PremiumItem['kind'],
  'OVERTIME' | 'NIGHT' | 'REST_DAY' | 'SPECIAL_DAY' | 'REGULAR_HOLIDAY' | 'HOLIDAY_NOT_WORKED'
>;

export interface BasicInput {
  /** PayLine.basicCentavos. Null = no rate. */
  basicCentavos: number | null;
  /** PayLine.daysWithoutRate. */
  daysWithoutRate: number;
  /** PayLine.missed.centavos: typed for days without taps. */
  missedCentavos: number;
  /** PayLine.premiums, with typed amounts in it. */
  premiums: Pick<PremiumItem, 'kind' | 'name' | 'direction' | 'centavos'>[];
  /** PayLine.overtime and PayLine.rates: to take the plain pay of overtime out of hourly pay. */
  overtime: Pick<OvertimeView, 'date' | 'minutes' | 'counts'>[];
  rates: Rate[];
  /** Only additions the place treats as basic salary make a difference. */
  additions?: { name: string; centavos: number | null; partOfBasic: boolean }[];
  /** What this place counts too, by agreement or habit. */
  also?: NotBasic[];
}

export interface BasicEarned {
  centavos: number | null;
  how: string[];
  /** Lines that were left out, for showing. */
  notCounted: { name: string; centavos: number }[];
  missing: string | null;
}

/** The basic salary someone earned in one payday, for 13th month pay. */
export function basicForThirteenth(input: BasicInput): BasicEarned {
  const { basicCentavos: basic, missedCentavos: missed, premiums, overtime, rates, additions = [], also = [] } = input;
  const unknown = (missing: string): BasicEarned => ({ centavos: null, how: [], notCounted: [], missing });
  if (basic === null || input.daysWithoutRate > 0) return unknown('There are days without a rate, so basic pay is not known.');
  const counts = (l: { kind: PremiumItem['kind'] }) => COUNTS.includes(l.kind) || also.includes(l.kind as NotBasic);
  const own = [...premiums.filter(counts), ...additions.filter((a) => a.partOfBasic).map((a) => ({ ...a, direction: 'ADD' as const }))];
  const noAmount = own.filter((l) => l.centavos === null);
  if (noAmount.length) return unknown(`${[...new Set(noAmount.map((l) => l.name))].join(', ')} has no amount.`);
  if (![basic, missed, ...own.map((l) => l.centavos!)].every(isAmount)) return unknown('The amounts are not right.');

  const how = [`Basic pay ${pesos(basic)}`];
  if (missed) how.push(`Days taken off: -${pesos(missed)}`);
  let centavos = basic - missed;
  if (!also.includes('OVERTIME'))
    for (const { date, minutes, counts: isPaid } of overtime) {
      const rate = isPaid ? rateOn(rates, date) : null;
      if (rate?.unit !== 'HOUR') continue;
      const plain = roundedShare(rate.centavos * minutes, 60);
      centavos -= plain;
      how.push(`Overtime on ${dayRange(date, date)} is in basic pay once: ${duration(minutes * 60)} x ${pesos(rate.centavos)} = -${pesos(plain)}`);
    }
  for (const l of own) {
    const amount = l.direction === 'TAKE' ? -l.centavos! : l.centavos!;
    if (!amount) continue;
    centavos += amount;
    how.push(`${l.name}: ${pesos(amount)}`);
  }
  return {
    centavos,
    how,
    notCounted: [...premiums.filter((p) => !counts(p)), ...additions.filter((a) => !a.partOfBasic)].flatMap((l) =>
      l.centavos ? [{ name: l.name, centavos: l.centavos }] : [],
    ),
    missing: null,
  };
}

// ---- the amount ----

export interface Earned {
  from: string;
  to: string;
  /** From basicForThirteenth. Null = not known. */
  basicCentavos: number | null;
  isLocked: boolean;
}

export interface ThirteenthInput {
  year: number;
  /** Manila day. */
  today: string;
  /** First and last day employed. Null = not known, and still here. */
  startsOn: string | null;
  endsOn: string | null;
  /**
   * Pay periods, in any order. One that crosses New Year has to be cut there, with each part's own basic pay:
   * the law counts what was earned in the calendar year.
   */
  earned: Earned[];
  /** Typed: basic pay earned this year on days before the first of `earned`. Null = not typed. */
  earlierCentavos: number | null;
  /** 13th month pay already paid for this year. */
  paidCentavos: number;
}

export interface ThirteenthMonth {
  /** Basic pay of this year so far. Null = not known. */
  basicCentavos: number | null;
  /** The part of it that isn't locked: an estimate. */
  notLockedCentavos: number;
  /** One twelfth. Null = not known. */
  centavos: number | null;
  /** Still to pay, never below zero. */
  leftCentavos: number | null;
  /** Paid beyond it. */
  overPaidCentavos: number;
  /** The days it counts. A year that isn't over has more to come. */
  countedTo: string | null;
  how: string[];
  missing: string | null;
}

const nothing = {
  basicCentavos: null, notLockedCentavos: 0, centavos: null, leftCentavos: null, overPaidCentavos: 0, countedTo: null, how: [],
};

/**
 * "At least one month": 30 days, or all of a calendar month such as February. A month in a law is 30 days unless it
 * names one (Administrative Code of 1987, book I, section 31; CIR v. Primetown).
 */
const workedAMonth = (from: string, to: string) =>
  dayNumber(to) - dayNumber(from) + 1 >= 30 || (from.endsWith('-01') && lastDayOf(from.slice(0, 7)) <= to);

export function thirteenthMonth(input: ThirteenthInput): ThirteenthMonth {
  const { year, startsOn, endsOn, earlierCentavos: earlier, paidCentavos: paid } = input;
  const ask = (missing: string): ThirteenthMonth => ({ ...nothing, how: [], missing });
  if (!(year >= THIRTEENTH_CHECKED.from && year <= THIRTEENTH_CHECKED.through))
    return ask(`Nobody has checked the 13th month pay rules for ${year}. Type the amount.`);
  const dates = [input.today, startsOn, endsOn, ...input.earned.flatMap((e) => [e.from, e.to])].filter((d) => d !== null);
  if (!dates.every(isDay)) return ask('A date is not right. Type the amount.');
  if (![earlier ?? 0, paid, ...input.earned.map((e) => e.basicCentavos ?? 0)].every(isAmount) || paid < 0 || (earlier ?? 0) < 0)
    return ask('The amounts are not right. Type the amount.');

  const [newYear, lastDay] = [`${year}-01-01`, `${year}-12-31`];
  const from = startsOn && startsOn > newYear ? startsOn : newYear;
  const to = endsOn && endsOn < lastDay ? endsOn : lastDay;
  const paidText = paid ? [`Already paid: ${pesos(paid)}`] : [];
  if (from > to)
    return {
      ...nothing, basicCentavos: 0, centavos: 0, leftCentavos: 0, overPaidCentavos: paid, missing: null,
      how: [`Not employed here in ${year}`, ...paidText],
    };

  const earned = input.earned.filter((e) => e.to >= newYear && e.from <= lastDay).sort((a, b) => a.from.localeCompare(b.from));
  const crossing = earned.find((e) => e.from < newYear || e.to > lastDay);
  if (crossing) return ask(`${dayRange(crossing.from, crossing.to)} is in two years. What was earned in ${year} is not known. Type the amount.`);
  if (earned.some((e, i) => i > 0 && e.from <= earned[i - 1].to)) return ask('Some days are in two pay periods. Type the amount.');
  const noBasic = earned.find((e) => e.basicCentavos === null);
  if (noBasic) return ask(`Basic pay of ${dayRange(noBasic.from, noBasic.to)} is not known.`);

  const first = earned.length ? earned[0].from : null;
  if (earlier === null && (first === null || first > from))
    return ask(
      first === null
        ? `No basic pay of ${year} is known here. Type what was earned.`
        : `Basic pay from ${dayRange(from, addDays(first, -1))} is not known${startsOn ? '' : ', and neither is the start date'}. Type what was earned before ${dayRange(first, first)}.`,
    );
  // Only days they were employed: nothing is missing before they came or after they left
  const gap = earned.find((e, i) => i > 0 && addDays(earned[i - 1].to, 1) < e.from && e.from > from && earned[i - 1].to < to);
  if (gap) {
    const before = earned[earned.indexOf(gap) - 1];
    return ask(`Basic pay from ${dayRange(addDays(before.to, 1), addDays(gap.from, -1))} is not known.`);
  }
  // Left already, and their last days are in no period
  const last = earned.at(-1)?.to ?? null;
  if (endsOn && last && endsOn < input.today && last < to)
    return ask(`Basic pay from ${dayRange(addDays(last, 1), to)} is not known.`);

  const typed = first !== null && first <= from ? 0 : (earlier ?? 0);
  const basic = typed + sum(earned.map((e) => e.basicCentavos!));
  const notLocked = sum(earned.filter((e) => !e.isLocked).map((e) => e.basicCentavos!));
  const base = { basicCentavos: basic, notLockedCentavos: notLocked, countedTo: last, missing: null };
  if (!workedAMonth(from, to))
    return {
      ...base, centavos: 0, leftCentavos: 0, overPaidCentavos: paid,
      how: [`Worked ${dayRange(from, to)}, less than a month in ${year}: the law does not ask for 13th month pay. The place may give it`, ...paidText],
    };

  const centavos = roundedShare(Math.max(basic, 0), 12);
  return {
    ...base,
    centavos,
    leftCentavos: Math.max(centavos - paid, 0),
    overPaidCentavos: Math.max(paid - centavos, 0),
    how: [
      ...(typed ? [`Typed, earned before${first ? ` ${dayRange(first, first)}` : ' in the year'}: ${pesos(typed)}`] : []),
      ...(earlier && !typed ? [`${pesos(earlier)} typed for earlier days is not used: there are no earlier days this year`] : []),
      ...(first && last ? [`Basic pay from ${dayRange(first, last)}: ${pesos(basic - typed)}${notLocked ? `, ${pesos(notLocked)} of it not locked yet` : ''}`] : []),
      `${pesos(basic)} / 12 = ${pesos(centavos)}`,
      ...paidText,
    ],
  };
}
