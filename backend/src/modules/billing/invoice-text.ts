import type { TenantInvoice } from '@prisma/client';
import { addDays, Day, fromDbDate } from './billing-rules';

/** Invoices and dates in words, for the pay page, the provider's checkout and emails. */

export const countText = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** Same words as the Billing page (frontend/components/billing/invoices.tsx). */
export function whatForText(
  i: Pick<
    TenantInvoice,
    'type' | 'cycle' | 'previousBlocks' | 'blocks' | 'branches'
  >,
): string {
  if (i.type === 'ADD_BLOCKS') {
    return `${countText(i.blocks - i.previousBlocks, 'more block')}, ${i.previousBlocks} to ${i.blocks}`;
  }
  const branches = i.branches > 1 ? `, ${i.branches} branches` : '';
  return `One ${i.cycle === 'YEARLY' ? 'year' : 'month'}, ${countText(i.blocks, 'block')}${branches}`;
}

/** 1497, PHP -> "₱1,497" */
export function moneyText(amount: number, currency: string): string {
  const figure = new Intl.NumberFormat('en-US').format(amount);
  return currency === 'PHP' ? `₱${figure}` : `${currency} ${figure}`;
}

/** 2026-12-29 -> "December 29, 2026" */
export function dayText(day: Day): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(`${day}T12:00:00Z`));
}

export const lastDayOf = (i: Pick<TenantInvoice, 'periodEnd'>): Day =>
  addDays(fromDbDate(i.periodEnd), -1);

const web = () =>
  (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');

/** The address in emails. It stays the same whatever happens to the provider's own checkout. */
export const payUrl = (payToken: string) => `${web()}/pay/${payToken}`;
/** The QR of payUrl. The web app draws it: it never sleeps, so the picture in an email always loads. */
export const qrImageUrl = (payToken: string) => `${payUrl(payToken)}/qr.png`;
export const billingUrl = () => `${web()}/billing`;
