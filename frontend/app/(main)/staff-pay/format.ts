import type { PayDay, PayRate, Period } from '@/lib/api/staff-pay'
import { manilaDay, manilaTime } from '@/lib/utils/manila-day'

const dayText = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', ...options }).format(
    new Date(`${date}T12:00:00Z`),
  )

export const shortDay = (date: string) => dayText(date, { weekday: 'short' })
export const fullDay = (date: string) => dayText(date, { year: 'numeric' })

/** "Nov 16 to 19, 22, Dec 1" from sorted days. */
export function daysText(dates: string[]): string {
  const runs: [string, string][] = []
  for (const d of dates) {
    const last = runs.at(-1)
    if (last && d.slice(0, 7) === last[1].slice(0, 7) && Number(d.slice(8)) === Number(last[1].slice(8)) + 1) last[1] = d
    else runs.push([d, d])
  }
  return runs
    .map(([a, b], i) => {
      const start = i && runs[i - 1][0].slice(0, 7) === a.slice(0, 7) ? `${Number(a.slice(8))}` : dayText(a, {})
      return a === b ? start : `${start} to ${Number(b.slice(8))}`
    })
    .join(', ')
}

/** "Dec 1 to 15, 2026" */
export function periodText({ from, to }: Period): string {
  if (from === to) return fullDay(from)
  if (from.slice(0, 7) === to.slice(0, 7)) return `${dayText(from, {})} to ${Number(to.slice(8))}, ${to.slice(0, 4)}`
  if (from.slice(0, 4) === to.slice(0, 4)) return `${dayText(from, {})} to ${fullDay(to)}`
  return `${fullDay(from)} to ${fullDay(to)}`
}

/** Always with cents, so a column lines up. */
export const money = (centavos: number) =>
  `${centavos < 0 ? '-' : ''}₱${(Math.abs(centavos) / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export const rateText = (r: PayRate) =>
  `${money(r.centavos)} per ${{ HOUR: 'hour', DAY: 'day', MONTH: 'month' }[r.unit]}`

/** "1,000.50" → 100050. null = not an amount of up to a million (or `max` pesos) with at most 2 decimals. */
export function toCentavos(text: string, max = 1_000_000): number | null {
  const plain = text.trim().replace(/,(?=\d{3})/g, '')
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(plain)) return null
  const centavos = Math.round(Number(plain) * 100)
  return centavos <= max * 100 ? centavos : null
}

/** For an input: 1000.5 → "1000.50" */
export const toInput = (centavos: number | null) => (centavos === null ? '' : (centavos / 100).toFixed(2))

/** "2026-12" → "December 2026" */
export const monthText = (month: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(
  new Date(`${month}-15T12:00:00Z`),
)

export function duration(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
}

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** "8:00 AM to 12:00 PM, 1:00 PM to 5:00 PM" */
export function tapsText(day: PayDay): string {
  const parts: string[] = []
  for (let i = 0; i < day.taps.length; i += 2) {
    const [start, end] = [day.taps[i], day.taps[i + 1]]
    const nextDay = end && manilaDay(end.at) !== day.date && manilaDay(start.at) === day.date
    parts.push(`${manilaTime(start.at)} to ${end ? manilaTime(end.at) + (nextDay ? ' (next day)' : '') : '...'}`)
  }
  return parts.join(', ')
}

/** Time in that isn't paid: breaks. */
export function unpaidSeconds(day: PayDay): number {
  let total = 0
  for (let i = 1; i < day.taps.length; i += 2) total += Date.parse(day.taps[i].at) - Date.parse(day.taps[i - 1].at)
  const unpaid = Math.round(total / 1000) - day.paidSeconds
  return unpaid >= 60 ? unpaid : 0
}

export function saveFile(file: Blob, name: string) {
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}
