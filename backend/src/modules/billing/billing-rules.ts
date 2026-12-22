/**
 * Billing arithmetic: no database, no clock. Days are plain Asia/Manila calendar days
 * ("YYYY-MM-DD"). A period runs from its start day up to, but not including, its end day:
 * the end day is the first day of the next period.
 */
import type { UnitPrices } from '../place-types/price-groups';
import { localDateOf } from '../access/hours-report';

export type Day = string;
export type Cycle = 'MONTHLY' | 'YEARLY';

export const WARNING_DAYS = 7;
export const GRACE_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The Manila calendar day of an instant. */
export const manilaDay = (at: Date): Day => localDateOf(at);

/** For @db.Date columns, which Prisma reads and writes as UTC midnight. */
export const toDbDate = (day: Day): Date => new Date(`${day}T00:00:00.000Z`);
export const fromDbDate = (date: Date): Day => date.toISOString().slice(0, 10);

export function addDays(day: Day, days: number): Day {
  return fromDbDate(new Date(toDbDate(day).getTime() + days * DAY_MS));
}

/** Whole days from a to b (negative when b is earlier). */
export function daysBetween(a: Day, b: Day): number {
  return Math.round((toDbDate(b).getTime() - toDbDate(a).getTime()) / DAY_MS);
}

export const dayOfMonth = (day: Day): number => Number(day.slice(8, 10));

const later = (a: Day, b: Day): Day => (a > b ? a : b);

/**
 * The same day some months later. `anchorDay` is the day of the month the place bills on, so
 * 31 Jan -> 28 Feb -> 31 Mar instead of drifting to the 28th for good.
 */
export function addMonths(day: Day, months: number, anchorDay: number): Day {
  const [y, m] = day.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return fromDbDate(
    new Date(Date.UTC(y, m - 1 + months, Math.min(anchorDay, lastDay))),
  );
}

export function nextPeriodEnd(start: Day, cycle: Cycle, anchorDay: number) {
  return addMonths(start, cycle === 'YEARLY' ? 12 : 1, anchorDay);
}

/** Blocks that cover this many people. Never less than one. */
export function blocksNeeded(people: number, blockSize: number): number {
  return Math.max(1, Math.ceil(people / blockSize));
}

export function monthlyPrice(
  p: UnitPrices,
  blocks: number,
  branches: number,
): number {
  return (
    p.firstBlockPrice +
    Math.max(0, blocks - 1) * p.extraBlockPrice +
    Math.max(0, branches - 1) * p.extraBranchPrice
  );
}

/** The price of one whole period (a month or a year). */
export function periodPrice(
  p: UnitPrices,
  cycle: Cycle,
  blocks: number,
  branches: number,
): number {
  const month = monthlyPrice(p, blocks, branches);
  return cycle === 'YEARLY' ? month * p.yearlyMonths : month;
}

/** The parts of a billing record the rules need. */
export interface BillingTerms extends UnitPrices {
  cycle: Cycle;
  /** Blocks for the period periodStart..periodEnd. */
  blocks: number;
  /** Blocks still in use until periodStart, when the next period was paid early. */
  carryBlocks: number | null;
  /** Blocks the owner chose for the next period (a reduction). */
  nextBlocks: number | null;
  periodStart: Day;
  periodEnd: Day;
  trialEndsOn: Day | null;
}

/** Blocks in use on a day. */
export function blocksOn(t: BillingTerms, today: Day): number {
  return t.carryBlocks !== null && today < t.periodStart
    ? t.carryBlocks
    : t.blocks;
}

/** Nothing has been paid yet: the current period is the free trial. */
export function isTrial(t: Pick<BillingTerms, 'periodEnd' | 'trialEndsOn'>) {
  return t.trialEndsOn !== null && t.trialEndsOn === t.periodEnd;
}

export type PeriodState = 'trial' | 'active' | 'warning' | 'grace' | 'ended';

/**
 * warning: the last 7 days of the period (or trial). grace: the first 7 days after it.
 * ended: taps are refused and the website is view-only (place-stop.ts).
 */
export function periodState(
  t: Pick<BillingTerms, 'periodEnd' | 'trialEndsOn'>,
  today: Day,
): PeriodState {
  const daysLeft = daysBetween(today, t.periodEnd);
  if (daysLeft <= -GRACE_DAYS) return 'ended';
  if (daysLeft <= 0) return 'grace';
  if (daysLeft <= WARNING_DAYS) return 'warning';
  return isTrial(t) ? 'trial' : 'active';
}

export interface AddBlocksCharge {
  amount: number;
  daysLeft: number;
  daysInPeriod: number;
}

/**
 * One-time charge for going up to `toBlocks` now:
 * (new period price - old period price) x days left / days in the period, in whole pesos.
 * Today counts as a day left. Trial days are free. Branches cost the same before and after, so
 * they cancel out.
 *
 * When the next period is already paid, the days before it starts are priced against the blocks
 * in use now, and the rest against the blocks paid for it.
 */
export function addBlocksCharge(
  t: BillingTerms,
  toBlocks: number,
  today: Day,
): AddBlocksCharge {
  const daysInPeriod = Math.max(1, daysBetween(t.periodStart, t.periodEnd));
  const from = later(today, t.trialEndsOn ?? today);
  const daysBefore = Math.max(0, daysBetween(from, t.periodStart));
  const daysWithin = Math.max(
    0,
    daysBetween(later(from, t.periodStart), t.periodEnd),
  );
  const price = (blocks: number) => periodPrice(t, t.cycle, blocks, 1);
  const extra = (fromBlocks: number) =>
    Math.max(0, price(toBlocks) - price(fromBlocks));
  return {
    amount: Math.round(
      (extra(blocksOn(t, today)) * daysBefore + extra(t.blocks) * daysWithin) /
        daysInPeriod,
    ),
    daysLeft: daysBefore + daysWithin,
    daysInPeriod,
  };
}

/** The fewest blocks the next period can have: what people need now, but never an automatic raise. */
export function lowestNextBlocks(blocks: number, needed: number): number {
  return Math.max(1, Math.min(blocks, needed));
}
