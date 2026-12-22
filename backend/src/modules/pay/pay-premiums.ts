import type { TypedAmount } from './pay-benefits';
import { pesos } from './pay-text';
import type { SalaryCovers, Percentages } from './premium-rates';
import {
  PremiumDay,
  PremiumInput,
  PremiumKind,
  PremiumLine,
  PremiumRules,
  premiums,
  Stretch,
} from './premiums';

/**
 * The lines of premiums.ts as they are on the payslip: one for each kind and percentage, with its days under it.
 * Each can be typed by hand, as a benefit can. Everything here is only for a place that switched something on.
 */
export interface PremiumPart {
  /** The day the shift began. */
  date: string;
  /** The day the hours are in: the next one after midnight. */
  clockDate: string;
  minutes: number;
  centavos: number | null;
  how: string;
}

export interface PremiumItem {
  /** What PUT amounts calls it, as `what`. */
  key: string;
  kind: PremiumKind | 'LIMIT';
  name: string;
  /** TAKE = taken off the pay. Amounts are never below zero. */
  direction: 'ADD' | 'TAKE';
  days: string[];
  minutes: number;
  /** Of an hour's or a day's pay, as added here. Null when it isn't one. */
  percent: number | null;
  /** Null = someone has to type it. Not in the pay until then. */
  centavos: number | null;
  /** What it would be without a typed amount. */
  calculatedCentavos: number | null;
  typed: { by: string; at: string } | null;
  missing: boolean;
  /** Why it has to be typed. */
  note: string | null;
  how: string[];
  parts: PremiumPart[];
  canType: boolean;
}

/** Overtime that is possible in one shift, whether it counts or not. */
export interface OvertimeView {
  date: string;
  minutes: number;
  counts: boolean;
  /** What the pay goes up by when it counts, with what being late then takes off. Null = not known. */
  addsCentavos: number | null;
  ticked: { by: string; at: string } | null;
  /** It was ticked, and then the hours changed: it doesn't count until it is ticked again. */
  before: { minutes: number; by: string; at: string } | null;
}

export interface PremiumLineDetail {
  premiums: PremiumItem[];
  overtime: OvertimeView[];
}

export interface OvertimeTick {
  date: string;
  seconds: number;
  by: string;
  at: string;
}

/** What this needs to know about one person, besides rates and employment (pay-premiums.service.ts). */
export interface PremiumContext {
  /** Last day to count: today, in a period that isn't over. */
  to: string;
  work: (Stretch & { hoursDate: string })[];
  days: PremiumDay[];
  ticks: OvertimeTick[];
  rules: PremiumRules;
  percentages: Partial<Percentages>;
  overtimeByItself: boolean;
  needsDayBefore: boolean;
  daysPerYear: number | null;
  covers: SalaryCovers | undefined;
}

export const PREMIUM = 'premium:';

const NAMES: Record<PremiumItem['kind'], string> = {
  OVERTIME: 'Overtime',
  NIGHT: 'Night pay',
  REST_DAY: 'Rest day work',
  SPECIAL_DAY: 'Special day work',
  REGULAR_HOLIDAY: 'Regular holiday work',
  HOLIDAY_NOT_WORKED: 'Regular holiday, not worked',
  PAID_LEAVE: 'Paid leave',
  LATE: 'Late or left early',
  ABSENT: 'Absent',
  UNPAID_LEAVE: 'Leave without pay',
  TAKEN_OFF_LIMIT: 'Limit',
  LIMIT: 'Not taken off: more than the pay',
};
const TAKES: PremiumItem['kind'][] = ['LATE', 'ABSENT', 'UNPAID_LEAVE'];
/** The order on the payslip. */
export const PREMIUM_KINDS = Object.keys(NAMES) as PremiumItem['kind'][];
export const premiumName = (kind: PremiumItem['kind']) => NAMES[kind];

const sum = (numbers: number[]) => numbers.reduce((n, x) => n + x, 0);

/** Asked for: one a day. Worked out: one for each percentage. */
const keyOf = (l: PremiumLine) =>
  PREMIUM + (l.centavos === null ? `${l.kind}:${l.date}:${l.clockDate}` : `${l.kind}${l.percent === null ? '' : `:${l.percent}`}`);

function itemsOf(lines: PremiumLine[], typedOf: (what: string) => TypedAmount | undefined): PremiumItem[] {
  const groups = new Map<string, PremiumLine[]>();
  for (const l of lines) groups.set(keyOf(l), [...(groups.get(keyOf(l)) ?? []), l]);
  return [...groups]
    .map(([key, own]): PremiumItem => {
      const [first] = own;
      const calculated = first.centavos === null ? null : Math.abs(sum(own.map((l) => l.centavos!)));
      const typed = typedOf(key);
      const amount = typed?.employeeCentavos ?? calculated;
      return {
        key,
        kind: first.kind,
        name: NAMES[first.kind],
        direction: TAKES.includes(first.kind) ? 'TAKE' : 'ADD',
        days: [...new Set(own.map((l) => l.date))],
        minutes: sum(own.map((l) => l.minutes)),
        percent: first.percent,
        centavos: amount,
        calculatedCentavos: calculated,
        typed: typed ? { by: typed.by, at: typed.at } : null,
        missing: amount === null,
        note: amount === null ? [...new Set(own.map((l) => l.how))].join('. ') : null,
        how: own.map((l) => l.how),
        parts: own.map(({ date, clockDate, minutes, centavos, how }) => ({
          date, clockDate, minutes, how, centavos: centavos === null ? null : Math.abs(centavos),
        })),
        canType: true,
      };
    })
    .sort((a, b) => PREMIUM_KINDS.indexOf(a.kind) - PREMIUM_KINDS.indexOf(b.kind) || (a.percent ?? 0) - (b.percent ?? 0) || a.days[0].localeCompare(b.days[0]));
}

export interface PremiumResult extends PremiumLineDetail {
  /** Added less taken off. */
  centavos: number;
  /** Anything with an amount: also makes pay for someone without a rate. */
  hasAmount: boolean;
  notes: string[];
  /** Of possible overtime, by day: what a tick is good for. */
  seconds: Map<string, number>;
}

export function personPremiums(
  c: PremiumContext,
  person: Pick<PremiumInput, 'rates' | 'startsOn' | 'endsOn' | 'flexible'>,
  from: string,
  /** Basic pay after typed days off: no more than this is taken off for late, absent and unpaid leave. */
  payCentavos: number,
  typedOf: (what: string) => TypedAmount | undefined,
  /** Every premium key someone typed an amount for in this period. */
  typedKeys: string[],
): PremiumResult {
  const base: PremiumInput = {
    ...person,
    from,
    to: c.to,
    work: c.work,
    days: c.days,
    rules: c.rules,
    percentages: c.percentages,
    overtime: [],
    daysPerYear: c.daysPerYear,
    covers: c.covers,
    // Limited below instead: a typed amount can change what is taken off
    salaryCentavos: null,
    needsDayBefore: c.needsDayBefore,
  };
  const possible = premiums({ ...base, overtime: 'ALL' }).possibleOvertime;
  const good = (date: string, seconds: number) => c.ticks.find((t) => t.date === date && t.seconds === seconds);
  const counted = c.overtimeByItself ? possible : possible.filter((p) => good(p.date, p.seconds));
  const result = premiums({ ...base, overtime: counted.map((p) => p.date) });
  const items = itemsOf(result.lines, typedOf);
  const notes = [...result.notes];

  const taken = items.filter((i) => i.direction === 'TAKE');
  const excess = sum(taken.map((i) => i.centavos ?? 0)) - Math.max(payCentavos, 0);
  // Only what was worked out is held back. A typed amount stays as typed
  const back = Math.min(excess, sum(taken.filter((i) => !i.typed).map((i) => i.centavos ?? 0)));
  if (back > 0)
    items.push({
      key: `${PREMIUM}LIMIT`,
      kind: 'LIMIT',
      name: NAMES.LIMIT,
      direction: 'ADD',
      days: [],
      minutes: 0,
      percent: null,
      centavos: back,
      calculatedCentavos: back,
      typed: null,
      missing: false,
      note: null,
      how: [`Late, absent and unpaid leave come to ${pesos(back)} more than the pay of ${pesos(Math.max(payCentavos, 0))}. Not more than the pay is taken off`],
      parts: [],
      canType: false,
    });

  for (const key of typedKeys)
    if (!items.some((i) => i.key === key)) {
      const [kind, at] = key.slice(PREMIUM.length).split(':');
      const amount = typedOf(key)?.employeeCentavos ?? 0;
      notes.push(
        `${pesos(amount)} typed for ${NAMES[kind as PremiumKind] ?? 'a line'}${at ? ` (${/^[\d.]+$/.test(at) ? `${at}%` : at})` : ''} is not used: that line is not here any more. Check the amounts.`,
      );
    }

  return {
    premiums: items,
    overtime: possible.map(({ date, minutes, seconds }) => {
      const tick = c.ticks.find((t) => t.date === date);
      const isGood = tick?.seconds === seconds;
      return {
        date,
        minutes,
        counts: counted.some((p) => p.date === date),
        addsCentavos: addedBy({ ...base, from: date, to: date }, date),
        ticked: tick && isGood ? { by: tick.by, at: tick.at } : null,
        before: tick && !isGood ? { minutes: Math.round(tick.seconds / 60), by: tick.by, at: tick.at } : null,
      };
    }),
    centavos: sum(items.map((i) => (i.direction === 'ADD' ? 1 : -1) * (i.centavos ?? 0))),
    hasAmount: items.some((i) => i.centavos !== null),
    notes,
    seconds: new Map(possible.map((p) => [p.date, p.seconds])),
  };
}

function addedBy(day: PremiumInput, date: string): number | null {
  const [off, on] = [premiums({ ...day, overtime: [] }).lines, premiums({ ...day, overtime: [date] }).lines];
  if (on.some((l) => l.kind === 'OVERTIME' && l.centavos === null)) return null;
  const total = (lines: PremiumLine[]) => sum(lines.map((l) => l.centavos ?? 0));
  return total(on) - total(off);
}
