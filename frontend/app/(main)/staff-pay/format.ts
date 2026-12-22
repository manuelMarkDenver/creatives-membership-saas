import type { PayDay, PayRate, Period } from '@/lib/api/staff-pay'
import { manilaDay, manilaTime } from '@/lib/utils/manila-day'

const dayText = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', ...options }).format(
    new Date(`${date}T12:00:00Z`),
  )

export const shortDay = (date: string) => dayText(date, { weekday: 'short' })
export const fullDay = (date: string) => dayText(date, { year: 'numeric' })

/** "Dec 1 to 15, 2026" */
export function periodText({ from, to }: Period): string {
  if (from === to) return fullDay(from)
  if (from.slice(0, 7) === to.slice(0, 7)) return `${dayText(from, {})} to ${Number(to.slice(8))}, ${to.slice(0, 4)}`
  if (from.slice(0, 4) === to.slice(0, 4)) return `${dayText(from, {})} to ${fullDay(to)}`
  return `${fullDay(from)} to ${fullDay(to)}`
}

/** Always with cents, so a column lines up. */
export const money = (centavos: number) =>
  `₱${(centavos / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export const rateText = (r: PayRate) => `${money(r.centavos)} per ${r.unit === 'HOUR' ? 'hour' : 'day'}`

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
