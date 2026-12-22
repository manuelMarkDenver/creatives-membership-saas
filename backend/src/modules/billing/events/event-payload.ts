import type { TenantInvoice } from '@prisma/client';
import {
  addDays,
  Day,
  fromDbDate,
  GRACE_DAYS,
  manilaDay,
} from '../billing-rules';
import {
  billingUrl,
  countText,
  dayText,
  lastDayOf,
  moneyText,
  payUrl,
  qrImageUrl,
  whatForText,
} from '../invoice-text';

/**
 * What the email tool (GoHighLevel) gets. The app decides who gets an email and when; the tool only
 * picks the email by `type` and sends it. THE NAMES HERE ARE A CONTRACT: workflows over there use
 * them, so never rename or remove one. See docs/billing-events.md.
 */
export const EVENT_TYPES = [
  'tap1k.invoice.created',
  'tap1k.invoice.paid',
  'tap1k.invoice.cancelled',
  'tap1k.period.ending',
  'tap1k.period.ended',
  'tap1k.taps.stopping',
] as const;
export type BillingEventType = (typeof EVENT_TYPES)[number];

export interface EventOwner {
  email: string;
  firstName: string;
  lastName: string;
}

export type EventInvoice = Pick<
  TenantInvoice,
  | 'id'
  | 'number'
  | 'type'
  | 'amount'
  | 'currency'
  | 'cycle'
  | 'previousBlocks'
  | 'blocks'
  | 'branches'
  | 'periodStart'
  | 'periodEnd'
  | 'paidAt'
  | 'paymentMethod'
  | 'payToken'
>;

export interface EventFacts {
  /** The first day after the period that is paid (or free) for. */
  periodEnd: Day;
  /** Today included: 1 on the last day. */
  daysLeft: number;
  onTrial: boolean;
  howToPay: string;
  /** What the event is about; for the period events the unpaid invoice, if there is one. */
  invoice: EventInvoice | null;
}

const oneLine = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(', ');

/** `data`: always the same keys, always text, '' when there is nothing to say. Ready to print. */
function eventData(type: BillingEventType, facts: EventFacts) {
  const { invoice, periodEnd, daysLeft } = facts;
  const aboutPeriod = !type.startsWith('tap1k.invoice.');
  const canPay = aboutPeriod || type === 'tap1k.invoice.created';
  const paid = type === 'tap1k.invoice.paid' ? invoice : null;
  const stopsOn = addDays(periodEnd, GRACE_DAYS);
  return {
    invoiceNumber: invoice ? String(invoice.number) : '',
    amountText: invoice ? moneyText(invoice.amount, invoice.currency) : '',
    whatForText: invoice ? whatForText(invoice) : '',
    // Never empty, so the button in an email always goes somewhere.
    payUrl: invoice ? payUrl(invoice.payToken) : billingUrl(),
    qrImageUrl: invoice && canPay ? qrImageUrl(invoice.payToken) : '',
    billingUrl: billingUrl(),
    howToPayText: canPay ? oneLine(facts.howToPay) : '',
    paidOnText: paid?.paidAt ? dayText(manilaDay(paid.paidAt)) : '',
    paidWithText: paid?.paymentMethod ?? '',
    /** The last day that is paid for. */
    lastDayText: dayText(addDays(periodEnd, -1)),
    /** The last day taps still work. */
    renewByText: aboutPeriod ? dayText(addDays(stopsOn, -1)) : '',
    /** The first day taps are off. */
    stopsOnText: aboutPeriod ? dayText(stopsOn) : '',
    daysLeftText:
      type === 'tap1k.period.ending' ? countText(daysLeft, 'day') : '',
  };
}

/** The plain values, for anything that needs to calculate. Emails use `data`. */
function eventRaw({ invoice, ...facts }: EventFacts) {
  return {
    invoiceId: invoice?.id ?? '',
    amount: invoice?.amount ?? 0,
    currency: invoice?.currency ?? '',
    coversFrom: invoice ? fromDbDate(invoice.periodStart) : '',
    coversTo: invoice ? lastDayOf(invoice) : '',
    lastDay: addDays(facts.periodEnd, -1),
    stopsOn: addDays(facts.periodEnd, GRACE_DAYS),
    daysLeft: Math.max(0, facts.daysLeft),
    onTrial: facts.onTrial,
  };
}

export function eventPayload(event: {
  id: string;
  type: BillingEventType;
  occurredAt: Date;
  place: { id: string; name: string };
  owner: EventOwner;
  facts: EventFacts;
}) {
  const { owner, place, facts, type } = event;
  return {
    id: event.id,
    type,
    version: 1,
    occurredAt: event.occurredAt.toISOString(),
    contact: {
      email: owner.email,
      firstName: owner.firstName,
      lastName: owner.lastName,
      ownerName: `${owner.firstName} ${owner.lastName}`.trim(),
      placeName: place.name,
      tenantId: place.id,
    },
    data: eventData(type, facts),
    raw: eventRaw(facts),
  };
}
export type EventPayload = ReturnType<typeof eventPayload>;

export interface Notice {
  type: BillingEventType;
  /** Tells two notices of the same type apart. */
  stage: string;
}

/**
 * The notice a place is due, by the days left in its period (today included, so 1 is the last day).
 * One at most, and always one that is true today: a day the server slept through is caught up the
 * next day, but nobody hears "ends soon" after the end.
 */
export function noticeFor(daysLeft: number): Notice | null {
  if (daysLeft >= 2 && daysLeft <= 7) {
    return { type: 'tap1k.period.ending', stage: '7-days' };
  }
  if (daysLeft === 1) return { type: 'tap1k.period.ending', stage: '1-day' };
  const lastDayOfGrace = 1 - GRACE_DAYS;
  if (daysLeft === lastDayOfGrace) {
    return { type: 'tap1k.taps.stopping', stage: 'stopping' };
  }
  if (daysLeft <= 0 && daysLeft > lastDayOfGrace) {
    return { type: 'tap1k.period.ended', stage: 'ended' };
  }
  return null;
}
