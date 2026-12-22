import type { PayDay, PayPerson } from './pay-hours';
import {
  EarlierPay,
  FinalPay,
  finalPay,
  PayItem,
  payItems,
  TypedAmount,
} from './pay-benefits';
import { isOnFor, PlaceBenefit } from './pay-benefits.service';
import { estimate, isWorked, Rate, rateOn, ratesIn } from './pay-money';
import { MonthPlace, stretches } from './pay-month';
import type { Period } from './pay-periods';
import { personPremiums, PREMIUM, PremiumContext, PremiumLineDetail } from './pay-premiums';
import { employedOn, MonthSplit, salaryIn, salaryOn } from './pay-salary';
import { TAX, type TaxDetail, taxLine, type TaxPerson, type TaxPlace } from './pay-tax';
import { dayRange, duration, pesos, unitName } from './pay-text';

export interface PayDayView {
  date: string;
  taps: PayDay['taps'];
  paidSeconds: number;
  missingTapOut: boolean;
  inNow: boolean;
  /** Counts as a day worked. */
  worked: boolean;
  /** The missing tap out was taken as it is. */
  accepted: { by: string; at: string } | null;
}

/** What a period locked before there was final pay doesn't have. */
export interface LineDetail extends FinalPay, Partial<PremiumLineDetail> {
  employeeCode: string | null;
  startsOn: string | null;
  endsOn: string | null;
  flexible: boolean;
  /** Pay by the rate, before days taken off. Null = no rate. */
  basicCentavos: number | null;
  /** How that was worked out, a line per rate. */
  basicHow: string[];
  /** On monthly pay with normal hours: days without taps, and what someone typed to take off for them. */
  missed: {
    days: string[];
    centavos: number | null;
    by: string | null;
    at: string | null;
  } | null;
  items: PayItem[];
  /** Things to check about this person, in plain words. They don't hold up locking. */
  notes: string[];
  /** Only where the place works out the tax. The amount itself is one of the items. */
  tax?: TaxDetail;
}

export interface PayLine extends LineDetail {
  memberId: string;
  name: string;
  nickname: string | null;
  daysWorked: number;
  paidSeconds: number;
  /** After days taken off. Null = no rate. */
  grossCentavos: number | null;
  daysWithoutRate: number;
  rates: Rate[];
  days: PayDayView[];
}

export const NO_DETAIL: LineDetail = {
  employeeCode: null, startsOn: null, endsOn: null, flexible: false,
  basicCentavos: null, basicHow: [], missed: null, items: [], notes: [],
  additionsCentavos: 0, deductionsCentavos: 0, netCentavos: null, employerCentavos: 0,
};

export interface LineInput {
  period: Period;
  today: string;
  person: PayPerson;
  days: PayDayView[];
  /** All of this person's rates. */
  rates: Rate[];
  splitFor: (month: string) => MonthSplit;
  benefits: PlaceBenefit[];
  /** 'missed', or a benefit's id. */
  typedOf: (what: string) => TypedAmount | undefined;
  place: MonthPlace;
  earlier: EarlierPay[];
  /** Whether a locked period covers a day. */
  isLocked: (date: string) => boolean;
  /** Overtime, holidays, leave and lateness. Undefined when the place uses none of it, or for flexible hours. */
  premium?: PremiumContext;
  /** What someone typed an amount for: 'missed', benefits and premiums. */
  typedFor?: string[];
  /** Undefined when the place doesn't work out the tax. */
  tax?: { place: TaxPlace; person: TaxPerson };
}

/** "96h 20m x ₱80.00 an hour", "10 days x ₱610.00 a day" */
function hoursHow(days: PayDayView[], rates: Rate[]): string[] {
  return rates.flatMap((rate) => {
    if (rate.unit === 'MONTH') return [];
    const own = days.filter((d) => d.worked && rateOn(rates, d.date) === rate);
    if (!own.length) return [];
    const amount = `${pesos(rate.centavos)} ${rate.unit === 'HOUR' ? 'an hour' : 'a day'}`;
    return rate.unit === 'HOUR'
      ? [`${duration(own.reduce((n, d) => n + d.paidSeconds, 0))} x ${amount}`]
      : [`${own.length} ${own.length === 1 ? 'day' : 'days'} x ${amount}`];
  });
}

/** One person's pay for one period, from start to net. */
export function payLine(input: LineInput): PayLine {
  const { period, person, days, place } = input;
  const { from, to } = period;
  const { startsOn, endsOn, flexible } = person;
  const rates = ratesIn(input.rates, from, to);
  const notes: string[] = [];

  // Flexible hours: the time is shown, and never makes or breaks the pay
  const worked = estimate(
    flexible ? [] : days.map((d) => ({ ...d, missingTapOut: d.missingTapOut || d.inNow })),
    rates,
  );
  const salary = salaryIn(period, input.rates, person, input.splitFor);
  const hasMonthly = rates.some((r) => r.unit === 'MONTH');
  const fromHours = flexible && !hasMonthly ? null : worked.grossCentavos;
  const basicCentavos =
    fromHours === null && salary.centavos === null
      ? null
      : (fromHours ?? 0) + (salary.centavos ?? 0);
  if (flexible && rates.some((r) => r.unit !== 'MONTH'))
    notes.push('Flexible hours: not paid by the hour or day. Set a monthly rate if they are paid here.');
  if (hasMonthly) {
    if (startsOn && startsOn > from) notes.push(`Monthly pay counts from the start date, ${dayRange(startsOn, startsOn)}.`);
    if (endsOn && endsOn < to)
      notes.push(
        person.isRemoved
          ? `Taken off the list on ${dayRange(endsOn, endsOn)} without a last day. Monthly pay counts to that day: check it.`
          : `Monthly pay counts to the last day, ${dayRange(endsOn, endsOn)}.`,
      );
    const outside = days.filter(
      (d) => d.worked && !employedOn(person, d.date) && rateOn(rates, d.date)?.unit === 'MONTH',
    );
    if (outside.length)
      notes.push(`Tapped before the start date or after the last day: ${outside.map((d) => dayRange(d.date, d.date)).join(', ')}. Not in the monthly pay.`);
  }

  let missed: PayLine['missed'] = null;
  if (hasMonthly && !flexible) {
    const tapped = new Set(days.map((d) => d.date));
    const typed = input.typedOf('missed');
    missed = {
      days: stretches(
        from,
        to < input.today ? to : input.today,
        (date) => !tapped.has(date) && employedOn(person, date) && rateOn(rates, date)?.unit === 'MONTH',
      ).flatMap((s) => daysOf(s)),
      centavos: typed?.employeeCentavos ?? null,
      by: typed?.by ?? null,
      at: typed?.at ?? null,
    };
  }
  if (missed && input.premium?.rules.absent) missed = withoutAbsent(missed, input.premium, notes);
  const afterMissed = basicCentavos === null ? null : basicCentavos - (missed?.centavos ?? 0);
  const extra =
    input.premium &&
    personPremiums(
      input.premium,
      { rates: input.rates, startsOn, endsOn, flexible },
      from,
      afterMissed ?? 0,
      input.typedOf,
      (input.typedFor ?? []).filter((w) => w.startsWith(PREMIUM)),
    );
  if (extra) notes.push(...extra.notes, ...twoShiftsOnOneDay(input.premium!, days, rates));
  const grossCentavos = extra && (afterMissed !== null || extra.hasAmount) ? (afterMissed ?? 0) + extra.centavos : afterMissed;

  const lastDay = endsOn && endsOn < to ? endsOn : to;
  const rateNow = rateOn(input.rates, lastDay);
  const items = payItems(
    input.benefits.filter((b) => isOnFor(b, person.memberId)),
    input.typedOf,
    {
      name: person.name,
      period,
      place,
      isLast: place.isLast || (!!endsOn && endsOn <= to),
      grossCentavos,
      daysWithoutRate: worked.daysWithoutRate,
      salaryCentavos: salaryOn(input.rates, lastDay),
      paidBy: unitName(rateNow?.unit ?? 'HOUR'),
      earlier: input.earlier,
      notLocked: stretches(
        place.startsOn,
        from,
        (date) => date < from && employedOn(person, date) && !input.isLocked(date),
      ),
    },
  );
  const line: PayLine = {
    memberId: person.memberId,
    name: person.name,
    nickname: person.nickname,
    employeeCode: person.employeeCode,
    startsOn,
    endsOn,
    flexible,
    daysWorked: days.filter((d) => isWorked({ ...d, missingTapOut: d.missingTapOut || d.inNow })).length,
    paidSeconds: days.reduce((n, d) => n + d.paidSeconds, 0),
    daysWithoutRate: worked.daysWithoutRate,
    rates,
    days,
    basicCentavos,
    basicHow: [...(flexible ? [] : hoursHow(days, rates)), ...salary.how],
    missed,
    grossCentavos,
    items,
    notes,
    ...finalPay(grossCentavos, items),
    ...(extra && { premiums: extra.premiums, overtime: extra.overtime }),
  };
  if (!input.tax) return line;
  // Last: it goes by all the lines above, and none of them goes by it
  const typed = input.typedOf(TAX);
  const { item, tax } = taxLine(line, period, input.tax.place, input.tax.person, typed?.employeeCentavos != null ? { ...typed, centavos: typed.employeeCentavos } : null);
  const withTax = [...items, item];
  return { ...line, items: withTax, ...finalPay(grossCentavos, withTax), tax };
}

/**
 * Absent days are taken off by themselves, so only days nobody can say that of are left to type: without a
 * schedule. Without any of those, an amount typed before isn't used on top.
 */
function withoutAbsent(missed: NonNullable<PayLine['missed']>, premium: PremiumContext, notes: string[]): PayLine['missed'] {
  const planned = new Set(premium.days.filter((d) => d.schedule || d.restDay || d.holidays.length || d.leave).map((d) => d.date));
  const days = missed.days.filter((d) => !planned.has(d));
  if (days.length) {
    if (missed.centavos && days.length < missed.days.length)
      notes.push('Check the amount typed for days without taps: absent days are taken off by themselves now.');
    return { ...missed, days };
  }
  if (missed.centavos)
    notes.push(`${pesos(missed.centavos)} typed for days without taps is not used: absent days are taken off by themselves now.`);
  return null;
}

/** Two shifts can start on one day of Hours, and a daily rate pays that day once. */
function twoShiftsOnOneDay(premium: PremiumContext, days: PayDayView[], rates: Rate[]): string[] {
  return days.flatMap(({ date }) => {
    const shifts = new Set(premium.work.filter((w) => w.hoursDate === date).map((w) => w.date));
    return shifts.size > 1 && rateOn(rates, date)?.unit === 'DAY'
      ? [`Two shifts are on ${dayRange(date, date)}, and the daily rate counts one day for them. Check it.`]
      : [];
  });
}

const daysOf = (p: Period): string[] => {
  const all: string[] = [];
  stretches(p.from, p.to, (date) => !!all.push(date));
  return all;
};
