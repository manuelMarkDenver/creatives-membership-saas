import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/**
 * Philippine phone numbers: which ones are real, how they are kept (+63 and the rest) and how they are
 * found again. The website has the same rule in frontend/lib/utils/ph-phone.ts; change both together.
 */

export const PHONE_PROBLEM =
  'Please check the number. Example: 0917 123 4567 or 02 8123 4567';

/** Of every landline outside Metro Manila, which is 2. */
const AREA_CODES = '3[2-8]|4[2-9]|5[2-6]|6[2-8]|7[24578]|8[2-8]';
/** The number after 0 or +63. */
const MOBILE = /^9\d{9}$/;
const LANDLINE = new RegExp(`^(?:2[3-8]\\d{7}|(?:${AREA_CODES})\\d{7})$`);

/** Spaces, dashes, dots and parentheses are only for reading. */
const strip = (typed: string) => typed.replace(/[\s().\p{Pd}]/gu, '');

/** "0917 123 4567" -> "+639171234567", "(02) 8123-4567" -> "+63281234567". Null when it isn't a Philippine number. */
export function toPhPhone(typed: string): string | null {
  const number = strip(typed);
  // A mobile number may come without its 0 (a spreadsheet drops it). A landline can't: it needs its area code.
  if (MOBILE.test(number)) return `+63${number}`;
  const rest = /^(?:\+?63|0)(\d+)$/.exec(number)?.[1];
  return rest && (MOBILE.test(rest) || LANDLINE.test(rest))
    ? `+63${rest}`
    : null;
}

/**
 * What to save for a phone someone typed. undefined = not sent, null = empty. One that is already saved
 * stays as it is, right or wrong, so old records can still be changed. Anything else must be a real number.
 */
export function phoneToSave(
  typed: unknown,
  saved?: string | null,
  country = 'PH',
): string | null | undefined {
  if (typed === undefined || typed === null) return typed;
  if (typeof typed !== 'string') throw new BadRequestException(PHONE_PROBLEM);
  const value = typed.trim();
  if (!value) return null;
  if (saved && value === saved.trim()) return saved;
  // Only Philippine numbers are known here, so places elsewhere keep what they type
  if (country.toUpperCase() !== 'PH') return value;
  const number = toPhPhone(value);
  if (!number) throw new BadRequestException(PHONE_PROBLEM);
  return number;
}

/** The country of a place (Tenant.country), for phoneToSave. A login without a place counts as the Philippines. */
export async function countryOf(
  db: Prisma.TransactionClient,
  tenantId?: string | null,
): Promise<string> {
  if (!tenantId) return 'PH';
  const place = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { country: true },
  });
  return place?.country ?? 'PH';
}

/** The way people here type it: "+639171234567" -> "09171234567". Anything else stays as it is. */
export const localPhone = (saved: string | null) =>
  saved?.replace(/^\+63(?=\d{9,10}$)/, '0') ?? null;

/**
 * What to look for in saved numbers when someone types all or the start of one, since the same number may
 * be saved as +63917... or, from before, as 0917... Only the text itself when it isn't a number.
 */
export function phoneSearches(typed: string): string[] {
  const number = strip(typed);
  if (!/^\+?\d+$/.test(number)) return [typed];
  const rest = /^(?:\+?63|0)(\d+)$/.exec(number)?.[1];
  return [
    ...new Set([typed, number, ...(rest ? [`+63${rest}`, `0${rest}`] : [])]),
  ];
}
