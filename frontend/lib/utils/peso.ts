/** ₱1,200 or ₱1,200.50: cents only when there are any. Prices come from the server as text. */
export function peso(amount: number | string | null | undefined): string {
  const n = Number(amount ?? 0) || 0
  const digits = Number.isInteger(n) ? 0 : 2
  return `₱${n.toLocaleString('en-PH', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
}
