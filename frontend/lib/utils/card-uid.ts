/** The card number the tablet uses, from what a card reader types. Readers differ in length and in digit order. */
export function normalizeCardUid(raw: string): string {
  const typed = raw.trim().toUpperCase()
  if (typed.length < 8 || !/^\d+$/.test(typed)) return typed

  const digits =
    typed.length === 20
      ? [2, 3, 4, 6, 8, 10, 12, 14, 16, 18].map((i) => typed[i]).join('')
      : typed.padStart(10, '0').substring(0, 10)
  if (digits.startsWith('000')) return digits
  const reversed = digits.split('').reverse().join('')
  return reversed.startsWith('000') ? reversed : digits
}
