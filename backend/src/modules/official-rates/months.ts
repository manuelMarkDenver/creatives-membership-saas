import { localDateOf } from '../access/hours-report';

/** Months are YYYY-MM, so they sort and compare as text. */
export const isMonth = (m: unknown): m is string =>
  typeof m === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(m);

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const at = y * 12 + (m - 1) + n;
  return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, '0')}`;
}

/** Today in Manila, YYYY-MM-DD. */
export const today = (now = new Date()) => localDateOf(now);

const NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December',
];
/** "January 2027" */
export const monthName = (month: string) =>
  `${NAMES[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
