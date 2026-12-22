import type { Rate } from './pay-money';

/** Money and dates in words, for how an amount was worked out, for payslips and for exports. */
const MONTHS = 'January February March April May June July August September October November December'.split(' ');

const plain = (centavos: number) =>
  `${Math.floor(centavos / 100)}.${String(centavos % 100).padStart(2, '0')}`;

/** 1234.05, with a minus when it is below zero. */
export const money = (centavos: number) =>
  `${centavos < 0 ? '-' : ''}${plain(Math.abs(centavos))}`;

/** ₱1,234.05 */
export const pesos = (centavos: number) =>
  `${centavos < 0 ? '-' : ''}₱${plain(Math.abs(centavos)).replace(/\B(?=(\d{3})+\.)/g, ',')}`;

/** ₱18,000, and ₱18,249.99 when there are centavos: for running text. */
export const roundPesos = (centavos: number) => pesos(centavos).replace(/\.00$/, '');

/** 8h 05m */
export function duration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/** 2.5% from 250 */
export const percent = (rate: number) => `${rate / 100}%`;

/** "2026-12" → "December 2026" */
export const monthName = (month: string) =>
  `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

const short = (date: string) =>
  `${MONTHS[Number(date.slice(5, 7)) - 1].slice(0, 3)} ${Number(date.slice(8))}`;

/** "Dec 8 to 15", "Nov 30 to Dec 6", "Dec 8" */
export const dayRange = (from: string, to: string) =>
  from === to
    ? short(from)
    : `${short(from)} to ${from.slice(0, 7) === to.slice(0, 7) ? Number(to.slice(8)) : short(to)}`;

const UNIT = { HOUR: 'hour', DAY: 'day', MONTH: 'month' } as const;
export const unitName = (unit: Rate['unit']) => UNIT[unit];
export const rateText = (r: Rate) => `${money(r.centavos)} per ${UNIT[r.unit]}`;
