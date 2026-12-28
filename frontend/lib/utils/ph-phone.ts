/**
 * Philippine phone numbers. The server has the same rule and the last word (backend/src/common/utils/ph-phone.ts);
 * change both together.
 */

export const PHONE_PROBLEM = 'Please check the number. Example: 0917 123 4567 or 02 8123 4567'

/** Of every landline outside Metro Manila, which is 2. */
const AREA_CODES = '3[2-8]|4[2-9]|5[2-6]|6[2-8]|7[24578]|8[2-8]'
/** The number after 0 or +63. */
const MOBILE = /^9\d{9}$/
const LANDLINE = new RegExp(`^(?:2[3-8]\\d{7}|(?:${AREA_CODES})\\d{7})$`)

/** Spaces, dashes, dots and parentheses are only for reading. */
const strip = (typed: string) => typed.replace(/[\s().\p{Pd}]/gu, '')
const afterPrefix = (number: string) => /^(?:\+?63|0)(\d+)$/.exec(number)?.[1]

/** "0917 123 4567" -> "+639171234567". Null when it isn't a Philippine number. */
export function toPhPhone(typed: string): string | null {
  const number = strip(typed)
  if (MOBILE.test(number)) return `+63${number}`
  const rest = afterPrefix(number)
  return rest && (MOBILE.test(rest) || LANDLINE.test(rest)) ? `+63${rest}` : null
}

/** Fine to save: empty, the same as before (old wrong ones too), a real number, or a place in another country. */
export function goodPhone(typed: string, saved?: string | null, country = 'PH'): boolean {
  const value = typed.trim()
  return !value || value === saved?.trim() || country.toUpperCase() !== 'PH' || toPhPhone(value) !== null
}

/** Whether a saved number has what someone typed in a search box: 0917... also finds +63917..., and the other way around. */
export function phoneHas(saved: string | null | undefined, typed: string): boolean {
  const number = strip(typed)
  if (!saved || !/^\+?\d+$/.test(number)) return false
  const kept = strip(saved)
  const rest = afterPrefix(kept)
  return [kept, ...(rest ? [`+63${rest}`, `0${rest}`] : [])].some((n) => n.includes(number))
}
