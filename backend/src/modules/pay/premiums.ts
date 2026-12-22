import type { HolidayKind } from '@prisma/client';
import { Rate, rateOn } from './pay-money';
import { addDays } from './pay-periods';
import { dayRange, duration, pesos } from './pay-text';
import {
  NIGHT_ENDS_HOUR,
  NIGHT_STARTS_HOUR,
  NORMAL_DAY_HOURS,
  PERCENTAGE_RULES,
  Percentages,
  percentagesOn,
  SalaryCovers,
  salaryCovers,
} from './premium-rates';

/**
 * What overtime, night work, rest days, holidays, paid leave, being late and absence add to or take off one
 * person's basic pay (pay-money.ts and pay-salary.ts) in one period. Philippine rules; the percentages and
 * their sources are in premium-rates.ts.
 *
 * Every line is the difference with basic pay, so nothing is paid twice. What basic pay already has:
 * - HOUR: every hour once. So 125% overtime adds 25%, and a 200% holiday adds 100%.
 * - DAY: one day's pay for each day worked, for the first 8 hours. Overtime is not in it, so it adds 125%.
 * - MONTH: the salary. Ordinary days are in it. Rest days, special days and regular holidays are in it or not
 *   depending on the working days per year (`salaryCovers`): in it, a worked holiday adds 100%; not in it, 200%.
 *
 * How the hours are counted:
 * - A shift belongs to the day it began: its rate, its overtime and its lateness. But rest day, holiday and night
 *   go by the clock: from midnight on, hours count for the day they are really in.
 * - Overtime is the end of a shift: the time after the schedule's end, or past 8 paid hours, whichever is more.
 *   It counts when it is ticked, or always when the place says so. Under a minute is nothing.
 * - Overtime that isn't ticked: hourly pay has it already as plain hours. For daily and monthly pay the time past
 *   8 hours is left out, and the page shows it as possible overtime. With overtime switched off it still counts
 *   for night pay, which is for every hour worked.
 * - An hour's pay, for daily and monthly pay, is the day's pay divided by 8, or by the schedule's hours if shorter.
 * - Late and left early never take more than the hours missing from the schedule. Overtime that is paid doesn't
 *   make up for them (Labor Code art. 88); time that isn't paid as overtime does.
 *
 * - Someone who worked that day, but at no time during their schedule: only the time past 8 hours can be overtime,
 *   and being late isn't taken off by itself. It asks, because the schedule or the hours are probably wrong.
 *
 * Rounding: every line once, `rounded`, the same way as `roundedShare`. Before that everything is exact.
 *
 * What the law or the facts leave open is a line without an amount and with the reason: someone types it.
 */
export interface Stretch {
  /** The day the shift began, YYYY-MM-DD. */
  date: string;
  startsAt: string;
  endsAt: string;
}

/** What WorkDaysService.daysFor gives for a day, and whether a tap out is missing. */
export interface PremiumDay {
  date: string;
  schedule: {
    startsAt: string;
    endsAt: string;
    breakMinutes: number;
    graceMinutes: number;
    workMinutes: number;
  } | null;
  restDay: boolean;
  holidays: { name: string; kind: HolidayKind }[];
  leave: { name: string; paid: boolean; share: 1 | 0.5 } | null;
  lateMinutes: number;
  leftEarlyMinutes: number;
  absent: boolean;
  missingTapOut?: boolean;
}

/** Each on or off by itself. */
export interface PremiumRules {
  overtime: boolean;
  night: boolean;
  restDay: boolean;
  specialDay: boolean;
  regularHoliday: boolean;
  /** Regular holidays without work. */
  holidayNotWorked: boolean;
  paidLeave: boolean;
  /** Daily and monthly pay. */
  late: boolean;
  /** Monthly pay. Unpaid leave too. */
  absent: boolean;
}

export const NO_PREMIUMS: PremiumRules = {
  overtime: false, night: false, restDay: false, specialDay: false, regularHoliday: false,
  holidayNotWorked: false, paidLeave: false, late: false, absent: false,
};

export interface PremiumInput {
  from: string;
  to: string;
  work: Stretch[];
  /**
   * The period's days, the one after it (a shift can end there), and enough before it to find the last working day
   * before a holiday: two weeks is plenty.
   */
  days: PremiumDay[];
  rates: Rate[];
  /** First and last day employed. Null = not known. */
  startsOn: string | null;
  endsOn: string | null;
  /** Flexible hours: none of this counts for them. */
  flexible: boolean;
  rules: PremiumRules;
  /** The place's own, where higher than the official ones. */
  percentages?: Partial<Percentages>;
  /** Shifts whose overtime was ticked, by the day they began. ALL = it counts by itself. */
  overtime: string[] | 'ALL';
  /** Monthly pay: working days per year. Null = not picked yet. */
  daysPerYear: number | null;
  /** Only with a number of days of the place's own: what the salary covers. */
  covers?: SalaryCovers;
  /** The monthly part of this period's basic pay: no more than this is taken off it. */
  salaryCentavos: number | null;
  /** Off = a regular holiday without work is paid even after an absence. Better than the law asks. */
  needsDayBefore?: boolean;
}

export type PremiumKind =
  | 'OVERTIME'
  | 'NIGHT'
  | 'REST_DAY'
  | 'SPECIAL_DAY'
  | 'REGULAR_HOLIDAY'
  | 'HOLIDAY_NOT_WORKED'
  | 'PAID_LEAVE'
  | 'LATE'
  | 'ABSENT'
  | 'UNPAID_LEAVE'
  /** Gives back what was taken off beyond the salary. */
  | 'TAKEN_OFF_LIMIT';

export interface PremiumLine {
  kind: PremiumKind;
  /** The day it is for: of work, the day the shift began. */
  date: string;
  /** The day these hours are really in. The same as `date` unless it is past midnight. */
  clockDate: string;
  /** For showing. The amount counts to the second. */
  minutes: number;
  /** Of an hour's or day's pay, as added here: 25 = 25%. Null when it isn't a percentage of time. */
  percent: number | null;
  /** Below zero = taken off. Null = needs an amount: `how` says why. */
  centavos: number | null;
  how: string;
}

export interface Premiums {
  lines: PremiumLine[];
  /** Time that can be overtime, whether it is ticked or not. */
  possibleOvertime: { date: string; minutes: number; seconds: number; counted: boolean }[];
  /** What was decided without an amount, such as a holiday that isn't paid. */
  notes: string[];
}

const HOUR = 3600;
const MINUTE = 60;
const DAY = 24 * HOUR;
const EIGHT_HOURS = NORMAL_DAY_HOURS * HOUR;
/** The Philippines has no daylight saving. */
const MANILA = 8 * HOUR;

/** An exact fraction: products of percentages and rates don't fit a normal number. */
interface Exact {
  top: bigint;
  bottom: bigint;
}
const ONE: Exact = { top: 1n, bottom: 1n };
const times = (a: Exact, b: Exact): Exact => ({ top: a.top * b.top, bottom: a.bottom * b.bottom });
const minus = (a: Exact, b: Exact): Exact => ({
  top: a.top * b.bottom - b.top * a.bottom,
  bottom: a.bottom * b.bottom,
});
const whole = (n: number): Exact => ({ top: BigInt(n), bottom: 1n });
const over = (top: number, bottom: number): Exact => ({ top: BigInt(top), bottom: BigInt(bottom) });
/** 100% and this much, in hundredths of a percent. */
const plus = (rate: number) => over(10_000 + rate, 10_000);
const isZero = (a: Exact) => a.top === 0n;
const asPercent = (a: Exact) => Number((a.top * 1_000_000n) / a.bottom) / 10_000;

/** To the nearest centavo, half a centavo up: as `roundedShare` in pay-money.ts, for numbers of any size. */
function rounded({ top, bottom }: Exact): number {
  const twice = 2n * bottom;
  const n = 2n * top + bottom;
  return Number(n >= 0n ? n / twice : -((-n + twice - 1n) / twice));
}

const secondOf = (iso: string) => Math.floor(Date.parse(iso) / 1000);
/** Manila day and second of the day. */
const dayOf = (second: number) => new Date((second + MANILA) * 1000).toISOString().slice(0, 10);
const timeOf = (second: number) => (((second + MANILA) % DAY) + DAY) % DAY;

interface Shift {
  date: string;
  parts: { from: number; to: number }[];
  seconds: number;
}

/** Shifts, oldest first. Time given twice counts once. */
function shiftsOf(work: Stretch[]): Shift[] {
  const shifts = new Map<string, Shift>();
  let until = -Infinity;
  const sorted = work
    .map((w) => ({ date: w.date, from: secondOf(w.startsAt), to: secondOf(w.endsAt) }))
    .sort((a, b) => a.from - b.from);
  for (const { date, from, to } of sorted) {
    const start = Math.max(from, until);
    if (!(to > start)) continue;
    until = to;
    const shift = shifts.get(date) ?? { date, parts: [], seconds: 0 };
    shift.parts.push({ from: start, to });
    shift.seconds += to - start;
    shifts.set(date, shift);
  }
  return [...shifts.values()];
}

/** The hours of one shift on one real day, overtime apart from the rest. */
interface Piece {
  clockDate: string;
  overtime: boolean;
  seconds: number;
  /** How many of them are at night. */
  nightSeconds: number;
}

function piecesOf(shift: Shift, overtimeFrom: number, until: number): Piece[] {
  const pieces = new Map<string, Piece>();
  let done = 0;
  for (const part of shift.parts) {
    let at = part.from;
    while (at < part.to && done < until) {
      const time = timeOf(at);
      const nightEnds = NIGHT_ENDS_HOUR * HOUR;
      const nightStarts = NIGHT_STARTS_HOUR * HOUR;
      const nextChange = time < nightEnds ? nightEnds : time < nightStarts ? nightStarts : DAY;
      const overtime = done >= overtimeFrom;
      const seconds = Math.min(part.to - at, nextChange - time, (overtime ? until : Math.min(overtimeFrom, until)) - done);
      const clockDate = dayOf(at);
      const key = `${clockDate}|${overtime}`;
      const piece = pieces.get(key) ?? { clockDate, overtime, seconds: 0, nightSeconds: 0 };
      piece.seconds += seconds;
      if (time < nightEnds || time >= nightStarts) piece.nightSeconds += seconds;
      pieces.set(key, piece);
      at += seconds;
      done += seconds;
    }
  }
  return [...pieces.values()];
}

/** The rate of a day for hours worked on it, by the rules that are on. */
interface DayRate {
  kind: 'REST_DAY' | 'SPECIAL_DAY' | 'REGULAR_HOLIDAY' | null;
  /** 1 on an ordinary day, 2 on a regular holiday. */
  rate: Exact;
  name: string;
}

const regularsOn = (day: PremiumDay) => day.holidays.filter((h) => h.kind === 'REGULAR');
const specialsOn = (day: PremiumDay) => day.holidays.filter((h) => h.kind === 'SPECIAL');
const namesOf = (holidays: { name: string }[]) => holidays.map((h) => h.name).join(' and ');

function dayRate(day: PremiumDay, rules: PremiumRules, p: Percentages): DayRate {
  const regulars = regularsOn(day);
  const specials = specialsOn(day);
  const rest = day.restDay && rules.restDay;
  const onRest = rest ? ' on a rest day' : '';
  // On a day that is both, the regular holiday counts: it is the higher one
  if (regulars.length && rules.regularHoliday) {
    const rate = plus(regulars.length > 1 ? p.twoRegularHolidays : p.regularHoliday);
    return {
      kind: 'REGULAR_HOLIDAY',
      rate: rest ? times(rate, plus(p.regularHolidayRestDay)) : rate,
      name: `${namesOf(regulars)}, ${regulars.length > 1 ? 'regular holidays' : 'a regular holiday'}${onRest}`,
    };
  }
  if (specials.length && rules.specialDay) {
    // Never less than one of them alone, when a place raised only that one
    const one = Math.max(p.specialDay, rest ? Math.max(p.specialRestDay, p.restDay) : 0);
    const two = rest ? Math.max(p.twoSpecialRestDay, p.twoSpecialDays) : p.twoSpecialDays;
    return {
      kind: 'SPECIAL_DAY',
      rate: plus(specials.length > 1 ? Math.max(two, one) : one),
      name: `${namesOf(specials)}, ${specials.length > 1 ? 'two special days' : 'a special day'}${onRest}`,
    };
  }
  if (rest) return { kind: 'REST_DAY', rate: plus(p.restDay), name: 'a rest day' };
  const isOff = day.restDay || regulars.length || specials.length;
  return { kind: null, rate: ONE, name: isOff ? 'a day that counts as an ordinary one here' : 'an ordinary day' };
}

/** Whether a monthly salary already pays for a day. Null = not known. */
function isInSalary(day: PremiumDay, covers: SalaryCovers): boolean | null {
  const holiday = regularsOn(day).length
    ? covers.regularHolidays
    : specialsOn(day).length
      ? covers.specialDays
      : null;
  if (!regularsOn(day).length && !specialsOn(day).length) return day.restDay ? covers.restDays : true;
  if (!day.restDay) return holiday;
  // In the one and not in the other: no rule says which it is then
  return holiday === covers.restDays ? holiday : null;
}

const anyOn = (rules: PremiumRules) => Object.values(rules).some(Boolean);

export function premiums(input: PremiumInput): Premiums {
  const result: Premiums = { lines: [], possibleOvertime: [], notes: [] };
  if (input.flexible || !anyOn(input.rules)) return result;
  new Calculation(input, result).run();
  result.lines.sort((a, b) => a.date.localeCompare(b.date) || a.clockDate.localeCompare(b.clockDate));
  return result;
}

/** A rate made ready: a day's pay, exact, and what a salary covers. */
interface Pay {
  unit: Rate['unit'];
  /** Null for hourly pay: their day has no price of its own. */
  day: Exact | null;
  hour: (dayLength: number) => Exact;
  covers: SalaryCovers;
  text: string;
}

class Calculation {
  private readonly days: Map<string, PremiumDay>;
  private readonly shifts: Shift[];
  /** Seconds worked by the clock, per real day. */
  private readonly clock = new Map<string, number>();
  private readonly usualLength: number | null | 'VARIES';

  constructor(
    private readonly input: PremiumInput,
    private readonly result: Premiums,
  ) {
    this.days = new Map(input.days.map((d) => [d.date, d]));
    this.shifts = shiftsOf(input.work);
    for (const shift of this.shifts)
      for (const p of piecesOf(shift, Infinity, Infinity))
        this.clock.set(p.clockDate, (this.clock.get(p.clockDate) ?? 0) + p.seconds);
    const lengths = new Set(
      input.days.flatMap((d) => (d.schedule ? [Math.min(d.schedule.workMinutes * MINUTE, EIGHT_HOURS)] : [])),
    );
    this.usualLength = lengths.size > 1 ? 'VARIES' : ([...lengths][0] ?? null);
  }

  run() {
    const { from, to } = this.input;
    for (const shift of this.shifts) if (shift.date >= from && shift.date <= to) this.worked(shift);
    for (let date = from; date <= to; date = addDays(date, 1)) {
      const day = this.days.get(date);
      if (!day) continue;
      if (day.missingTapOut) this.missingTapOut(day);
      if (!this.isEmployed(date)) continue;
      this.holidayNotWorked(day);
      this.leave(day);
      this.timeOff(day);
    }
    this.limitTakenOff();
  }

  private isEmployed(date: string) {
    const { startsOn, endsOn } = this.input;
    return (!startsOn || startsOn <= date) && (!endsOn || date <= endsOn);
  }

  // ---- lines ----

  private add(line: Omit<PremiumLine, 'minutes'> & { seconds: number }) {
    const { seconds, ...rest } = line;
    this.result.lines.push({ ...rest, minutes: Math.round(seconds / MINUTE) });
  }

  /** Someone has to type this one. The same thing about the same day is asked once. */
  private ask(kind: PremiumKind, date: string, how: string, clockDate = date, seconds = 0) {
    const asked = this.result.lines.find(
      (l) => l.kind === kind && l.date === date && l.clockDate === clockDate && l.centavos === null && l.how === how,
    );
    if (asked) asked.minutes += Math.round(seconds / MINUTE);
    else this.add({ kind, date, clockDate, seconds, percent: null, centavos: null, how });
  }

  // ---- rates ----

  /** What someone is paid on a day, or why that can't be said. */
  private payOn(date: string): Pay | string {
    const rate = rateOn(this.input.rates, date);
    if (!rate) return `No rate on ${dayRange(date, date)}`;
    const text = `${pesos(rate.centavos)} ${{ HOUR: 'an hour', DAY: 'a day', MONTH: 'a month' }[rate.unit]}`;
    const none: SalaryCovers = { restDays: false, specialDays: false, regularHolidays: false };
    if (rate.unit === 'HOUR')
      return { unit: rate.unit, day: null, hour: () => whole(rate.centavos), covers: none, text };
    if (rate.unit === 'DAY') return this.byDay(rate, whole(rate.centavos), none, text);
    const { daysPerYear, covers } = this.input;
    if (!daysPerYear || !(daysPerYear > 0)) return "Pick the working days per year, to get a day's pay from the salary";
    // Two decimals: 394.4 is a real one
    const day = over(rate.centavos * 12 * 100, Math.round(daysPerYear * 100));
    return this.byDay(rate, day, covers ?? salaryCovers(daysPerYear), `${text} x 12 / ${daysPerYear} days`);
  }

  private byDay(rate: Rate, day: Exact, covers: SalaryCovers, text: string): Pay {
    return { unit: rate.unit, day, hour: (length) => times(day, over(HOUR, length)), covers, text };
  }

  /** Seconds in this person's working day, 8 hours at most, or why that can't be said. */
  private lengthOf(date: string, unit: Rate['unit']): number | string {
    const own = this.days.get(date)?.schedule;
    if (own && own.workMinutes > 0) return Math.min(own.workMinutes * MINUTE, EIGHT_HOURS);
    if (this.usualLength === 'VARIES')
      return `Their working days are not all as long, so a day's pay for ${dayRange(date, date)} is not known`;
    if (this.usualLength) return this.usualLength;
    // The handbook divides a day's pay by 8. How long an hourly person's day would have been is not known.
    return unit === 'HOUR' ? `No schedule, so how many hours a day's pay is for ${dayRange(date, date)} is not known` : EIGHT_HOURS;
  }

  /** The same for a whole day off: a day's pay is a day's pay, so there the length is only for showing. */
  private dayOffLength(date: string, unit: Rate['unit']): number | string {
    const length = this.lengthOf(date, unit);
    return typeof length === 'string' && unit !== 'HOUR' ? EIGHT_HOURS : length;
  }

  private percentages(date: string) {
    return percentagesOn(date, this.input.percentages);
  }

  // ---- time worked ----

  private overtimeOf(shift: Shift): number {
    const schedule = this.days.get(shift.date)?.schedule;
    const endsAt = schedule && !this.isOutside(shift) ? secondOf(schedule.endsAt) : Infinity;
    const past = shift.parts.reduce((n, p) => n + Math.max(0, p.to - Math.max(p.from, endsAt)), 0);
    const seconds = Math.max(past, shift.seconds - EIGHT_HOURS);
    return seconds < MINUTE ? 0 : seconds;
  }

  /** They have a schedule that day and worked at no time during it. */
  private isOutside(shift: Shift): boolean {
    const schedule = this.days.get(shift.date)?.schedule;
    if (!schedule) return false;
    const [from, to] = [secondOf(schedule.startsAt), secondOf(schedule.endsAt)];
    return shift.parts.every((p) => p.to <= from || p.from >= to);
  }

  private counts(shift: Shift) {
    const { overtime, rules } = this.input;
    return rules.overtime && (overtime === 'ALL' || overtime.includes(shift.date));
  }

  private worked(shift: Shift) {
    const { rules } = this.input;
    const { date } = shift;
    const possible = this.overtimeOf(shift);
    const counted = possible > 0 && this.counts(shift);
    if (rules.overtime && possible)
      this.result.possibleOvertime.push({ date, minutes: Math.round(possible / MINUTE), seconds: possible, counted });
    if (!counted && !rules.night && !rules.restDay && !rules.specialDay && !rules.regularHoliday) return;

    const pay = this.payOn(date);
    const isHourly = typeof pay !== 'string' && pay.unit === 'HOUR';
    const overtimeFrom = counted ? shift.seconds - possible : Infinity;
    // Not counted: hourly pay has those hours, a day's pay or a salary only the first 8
    if (counted || isHourly || typeof pay === 'string')
      for (const piece of piecesOf(shift, overtimeFrom, Infinity)) this.piece(date, piece, pay);
    else {
      const first8 = piecesOf(shift, Infinity, EIGHT_HOURS);
      if (rules.overtime) return first8.forEach((piece) => this.piece(date, piece, pay));
      for (const piece of piecesOf(shift, Infinity, Infinity)) {
        const seconds = first8.find((f) => f.clockDate === piece.clockDate)?.seconds ?? 0;
        this.piece(date, { ...piece, seconds }, pay, piece.seconds - seconds);
      }
    }
  }

  private piece(date: string, piece: Piece, pay: Pay | string, past8Hours = 0) {
    const { rules } = this.input;
    const { clockDate, overtime, nightSeconds } = piece;
    const day = this.days.get(clockDate);
    const byDay = rules.restDay || rules.specialDay || rules.regularHoliday;
    const p = this.percentages(clockDate);
    const isNight = nightSeconds > 0 && rules.night;
    const secondsOf = (kind: PremiumKind) => (kind === 'NIGHT' ? nightSeconds : piece.seconds);
    const ask = (kind: PremiumKind, why: string) => this.ask(kind, date, why, clockDate, secondsOf(kind));
    const kinds = (type: DayRate): PremiumKind[] => [
      ...(overtime ? (['OVERTIME'] as const) : type.kind && piece.seconds ? [type.kind] : []),
      ...(isNight ? (['NIGHT'] as const) : []),
    ];

    if (!day && byDay) {
      const why = `Whether ${dayRange(clockDate, clockDate)} is a rest day or a holiday is not known`;
      return kinds({ kind: 'REST_DAY', rate: ONE, name: '' }).forEach((k) => ask(k, why));
    }
    if (day && regularsOn(day).length > 2 && rules.regularHoliday)
      return kinds({ kind: 'REGULAR_HOLIDAY', rate: ONE, name: '' }).forEach((k) =>
        ask(k, 'Three regular holidays on one day: no rule says what that pays'),
      );
    if (day && specialsOn(day).length > 2 && rules.specialDay && !(regularsOn(day).length && rules.regularHoliday))
      return kinds({ kind: 'SPECIAL_DAY', rate: ONE, name: '' }).forEach((k) =>
        ask(k, 'Three special days on one day: no rule says what that pays'),
      );
    if (!p) {
      const type = day ? dayRate(day, rules, PERCENTAGE_RULES[0].percentages) : null;
      const why = `Nobody has checked the official percentages for ${dayRange(clockDate, clockDate)}, ${clockDate.slice(0, 4)}`;
      return kinds(type ?? { kind: null, rate: ONE, name: '' }).forEach((k) => ask(k, why));
    }
    const type: DayRate = day ? dayRate(day, rules, p) : { kind: null, rate: ONE, name: 'an ordinary day' };
    if (past8Hours && type.kind)
      this.result.notes.push(
        `${duration(past8Hours)} past 8 hours on ${type.name} (${dayRange(clockDate, clockDate)}): overtime is off, so nothing is added for it`,
      );
    const all = kinds(type);
    if (!all.length) return;
    if (typeof pay === 'string') return all.forEach((k) => ask(k, pay));
    if (pay.unit === 'MONTH' && !this.isEmployed(date))
      return all.forEach((k) => ask(k, 'Worked before the start date or after the last day'));
    const length = pay.unit === 'HOUR' ? EIGHT_HOURS : this.lengthOf(date, pay.unit);
    if (typeof length === 'string') return all.forEach((k) => ask(k, length));

    const hour = pay.hour(length);
    const onTop = overtime ? plus(type.kind ? p.overtimeOnRestOrHoliday : p.overtime) : ONE;
    const rate = times(type.rate, onTop);
    const line = (kind: PremiumKind, share: Exact, why: string) => {
      if (isZero(share)) return;
      const seconds = secondsOf(kind);
      this.add({
        kind, date, clockDate, seconds,
        percent: asPercent(share),
        centavos: rounded(times(times(hour, share), over(seconds, HOUR))),
        how: `${duration(seconds)} x ${pesos(rounded(hour))} x ${asPercent(share)}%. ${why}${clockDate === date ? '' : `, after midnight on ${dayRange(clockDate, clockDate)}`}${pay.unit === 'HOUR' ? '' : `. An hour is ${pay.text} / ${length / HOUR} hours`}`,
      });
    };
    const total = `${asPercent(rate)}%`;

    if (overtime) {
      // Only hourly pay already has these hours in it
      const paid = pay.unit === 'HOUR';
      line('OVERTIME', paid ? minus(rate, ONE) : rate, `Overtime on ${type.name}: ${total}${paid ? ', and 100% is in the basic pay' : ''}`);
    } else if (type.kind && piece.seconds) {
      const inPay = pay.unit !== 'MONTH' ? true : regularsOn(day!).length > 1 ? null : isInSalary(day!, pay.covers);
      if (inPay === null)
        ask(type.kind, `Worked on ${type.name}: ${total} in all. Whether the salary already pays for this day is not known`);
      else
        line(type.kind, inPay ? minus(rate, ONE) : rate, `Work on ${type.name}: ${total}${inPay ? ', and 100% is in the basic pay' : ', and the salary does not pay for this day'}`);
    }
    if (isNight)
      line('NIGHT', times(rate, over(p.night, 10_000)), `Night work, 10 PM to 6 AM: ${p.night / 100}% of ${total}${overtime ? ', overtime' : ''}${type.kind ? ` on ${type.name}` : ''}`);
  }

  /** Worked, but nobody knows how long: on a rest day or holiday that is worth more than basic pay has. */
  private missingTapOut(day: PremiumDay) {
    const p = this.percentages(day.date);
    const type = p && dayRate(day, this.input.rules, p);
    if (type?.kind)
      this.ask(type.kind, day.date, `Worked on ${type.name}, but a tap out is missing, so the hours are not known`);
  }

  // ---- regular holidays without work ----

  private holidayNotWorked(day: PremiumDay) {
    const { date } = day;
    const regulars = regularsOn(day);
    if (!this.input.rules.holidayNotWorked || !regulars.length || day.missingTapOut) return;
    const kind = 'HOLIDAY_NOT_WORKED';
    const name = `${namesOf(regulars)}, ${regulars.length > 1 ? 'regular holidays' : 'a regular holiday'}`;
    const pay = this.payOn(date);
    const workedHere = this.clock.get(date) ?? 0;
    // Worked, and the hours can't be priced: their own line asks already
    if (workedHere && this.input.rules.regularHoliday && (typeof pay === 'string' || !this.percentages(date) || regulars.length > 2)) return;
    if (typeof pay === 'string') return this.ask(kind, date, pay);
    /** Seconds in a shift that is all on this day. Anything else crosses midnight. */
    const shift = this.shifts.find((s) => s.date === date);
    const allHere = shift?.parts.every((s) => dayOf(s.to - 1) === date) ? shift.seconds : 0;
    // One day's pay is in the basic pay, and the hours on it have their own line
    if (pay.unit === 'DAY' && allHere) return;

    if (pay.unit === 'MONTH') {
      if (workedHere) return;
      if (regulars.length > 1)
        return this.ask(kind, date, `${name}: 200% in all without work. Whether the salary pays for both is not known`);
      if (pay.covers.regularHolidays) return;
      if (pay.covers.regularHolidays === null)
        return this.ask(kind, date, `${name}, without work. Whether the salary already pays for it is not known`);
    }
    const p = this.percentages(date);
    if (!p) return this.ask(kind, date, `Nobody has checked the official percentages for ${dayRange(date, date)}, ${date.slice(0, 4)}`);
    if (regulars.length > 2) return this.ask(kind, date, 'Three regular holidays on one day: no rule says what that pays');
    let length = workedHere ? this.lengthOf(date, pay.unit) : this.dayOffLength(date, pay.unit);
    // However long their day is: 8 hours is the most it can be
    if (typeof length === 'string' && workedHere >= EIGHT_HOURS) length = EIGHT_HOURS;
    if (typeof length === 'string') return this.ask(kind, date, length);
    const share = over(p.holidayNotWorked * regulars.length, 10_000);
    const daysPay = pay.day ?? times(pay.hour(length), over(length, HOUR));
    const howDay = pay.day ? `a day's pay (${pay.text})` : `${duration(length)} x ${pay.text}`;

    if (workedHere) {
      const worth = times(dayRate(day, this.input.rules, p).rate, whole(workedHere));
      const missing = minus(times(share, whole(length)), worth);
      if (missing.top <= 0n) return;
      if (pay.unit === 'DAY' || allHere !== workedHere)
        return this.ask(kind, date, `${name}. Worked ${duration(workedHere)} of it, in a shift past midnight. That pays less than the day without work, and no rule says which counts`, date, workedHere);
      const centavos = rounded(times(pay.hour(length), times(missing, over(1, HOUR))));
      return this.add({
        kind, date, clockDate: date, seconds: rounded(missing), percent: 100, centavos,
        how: `${name}. Worked ${duration(workedHere)}, which pays less than the day without work: up to ${asPercent(share)}% of ${howDay}`,
      });
    }

    if (this.input.needsDayBefore !== false) {
      const before = this.wasThereBefore(date);
      if (before !== true) {
        if (before.known) this.result.notes.push(`${name} (${dayRange(date, date)}) is not paid: ${before.why}`);
        else this.ask(kind, date, `${name}, without work. It is paid when they worked or had paid leave on the working day before. ${before.why}`);
        return;
      }
    }
    this.add({
      kind, date, clockDate: date, seconds: length,
      percent: asPercent(share),
      centavos: rounded(times(daysPay, share)),
      how: `${name}, without work: ${asPercent(share)}% of ${howDay}`,
    });
  }

  /**
   * Whether they worked or had paid leave on the last working day before a holiday (Omnibus Rules, book III, rule
   * IV, sections 6 and 10). Rest days and special days in between don't count, and neither does a holiday before
   * it, unless they worked on it.
   */
  private wasThereBefore(holiday: string): true | { known: boolean; why: string } {
    for (let date = addDays(holiday, -1); ; date = addDays(date, -1)) {
      const on = dayRange(date, date);
      const day = this.days.get(date);
      if (this.clock.get(date) || this.shifts.some((s) => s.date === date) || day?.missingTapOut) return true;
      if (!this.isEmployed(date)) return { known: false, why: `They started after ${on}, and no rule says what counts then` };
      if (!day) return { known: false, why: `What they did on ${on} is not known` };
      if (day.leave?.paid) return true;
      if (day.restDay || regularsOn(day).length || specialsOn(day).length) continue;
      if (day.leave) return { known: true, why: `on leave without pay on ${on}` };
      if (day.absent) return { known: true, why: `absent on ${on}` };
      return { known: false, why: day.schedule ? `Nothing says why they were not there on ${on}` : `No schedule, so whether ${on} was a working day is not known` };
    }
  }

  // ---- leave, late and absent ----

  private leave(day: PremiumDay) {
    const { date, leave } = day;
    if (!this.input.rules.paidLeave || !leave?.paid || day.restDay || regularsOn(day).length) return;
    if (rateOn(this.input.rates, date)?.unit === 'MONTH') return; // in the salary
    const pay = this.payOn(date);
    if (typeof pay === 'string') return this.ask('PAID_LEAVE', date, pay);
    const shift = this.shifts.find((s) => s.date === date);
    if (pay.unit === 'DAY' && (shift || day.missingTapOut)) return; // the day worked is paid whole
    const length = this.dayOffLength(date, pay.unit);
    if (typeof length === 'string') return this.ask('PAID_LEAVE', date, `${leave.name}. ${length}`);
    if (day.missingTapOut) return this.ask('PAID_LEAVE', date, `${leave.name}. A tap out is missing, so how much of the day was worked is not known`);
    // Work and leave together are one day at most
    const seconds = Math.min(length * leave.share, Math.max(0, length - (shift?.seconds ?? 0)));
    if (!seconds) return;
    this.add({
      kind: 'PAID_LEAVE', date, clockDate: date, seconds, percent: 100,
      centavos: rounded(times(pay.hour(length), over(seconds, HOUR))),
      how: `${leave.name}, ${leave.share === 1 ? 'whole' : 'half'} day: ${duration(seconds)} of ${pay.unit === 'DAY' ? pay.text : `${duration(length)} x ${pay.text}`}`,
    });
  }

  private timeOff(day: PremiumDay) {
    const { rules } = this.input;
    const { date, leave, schedule } = day;
    if ((!rules.late && !rules.absent) || day.restDay || regularsOn(day).length) return;
    const rate = rateOn(this.input.rates, date);
    if (rate?.unit === 'HOUR') return; // only time worked is in it
    const isMonthly = rate?.unit === 'MONTH';
    // A salary pays for a special day whether or not they come
    if (isMonthly && specialsOn(day).length) return;
    const shift = this.shifts.find((s) => s.date === date);
    const unpaidLeave = leave && !leave.paid ? leave.share : 0;

    const takeOff = (kind: PremiumKind, seconds: number, length: number, what: string) => {
      const pay = this.payOn(date);
      if (typeof pay === 'string') return this.ask(kind, date, pay);
      this.add({
        kind, date, clockDate: date, seconds, percent: null,
        centavos: rounded(times(pay.day!, over(-seconds, length))),
        how: `${what}: ${duration(seconds)} of the ${duration(length)} of that day. A day is ${pay.text}`,
      });
    };
    const length = (schedule?.workMinutes ?? 0) * MINUTE || EIGHT_HOURS;

    // A day's pay counts only for days worked, so without work there is nothing to take off it
    const wasPaid = isMonthly || !!shift || !!day.missingTapOut;
    if (unpaidLeave && wasPaid && (isMonthly ? rules.absent : rules.late))
      takeOff('UNPAID_LEAVE', length * unpaidLeave, length, `${leave!.name}, without pay`);
    if (isMonthly && rules.absent && day.absent && !shift && !day.missingTapOut && leave?.share !== 1)
      takeOff('ABSENT', length * (1 - (leave?.share ?? 0)), length, 'Absent');

    const marked = (day.lateMinutes + day.leftEarlyMinutes) * MINUTE;
    if (!rules.late || !schedule || marked <= 0) return;
    if (day.missingTapOut)
      return this.ask('LATE', date, 'Late, but a tap out is missing, so whether the time was made up is not known');
    if (!shift) return;
    if (this.isOutside(shift))
      return this.ask('LATE', date, 'Worked that day, but not during their schedule. Check the hours and the schedule, and type what to take off, or 0');
    const overtime = this.counts(shift) ? this.overtimeOf(shift) : 0;
    const missing = length * (1 - (leave?.share ?? 0)) - (shift.seconds - overtime);
    const seconds = Math.min(marked, Math.max(0, missing));
    if (seconds) takeOff('LATE', seconds, length, day.lateMinutes ? (day.leftEarlyMinutes ? 'Late and left early' : 'Late') : 'Left early');
  }

  /** 23 working days off at 12/261 of a salary each is more than the month's pay. */
  private limitTakenOff() {
    const { salaryCentavos, to } = this.input;
    if (salaryCentavos === null) return;
    const off = this.result.lines
      .filter((l) => (l.centavos ?? 0) < 0 && rateOn(this.input.rates, l.date)?.unit === 'MONTH')
      .reduce((n, l) => n - l.centavos!, 0);
    if (off > salaryCentavos)
      this.add({
        kind: 'TAKEN_OFF_LIMIT', date: to, clockDate: to, seconds: 0, percent: null,
        centavos: off - salaryCentavos,
        how: `The days and hours taken off come to ${pesos(off)}, more than the ${pesos(salaryCentavos)} of this period. Not more than that is taken off`,
      });
  }
}
