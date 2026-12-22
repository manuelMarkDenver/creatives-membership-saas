import type { HolidayKind, Week, WorkHours, WorkSchedule } from '@/lib/api/work-days'

/** Monday first, as people read a week. The numbers are the places in a Week. */
export const WEEKDAYS: [number, string, string][] = [
  [1, 'Mon', 'Monday'], [2, 'Tue', 'Tuesday'], [3, 'Wed', 'Wednesday'], [4, 'Thu', 'Thursday'],
  [5, 'Fri', 'Friday'], [6, 'Sat', 'Saturday'], [0, 'Sun', 'Sunday'],
]
export const OFFICE_HOURS: WorkHours = { start: '08:00', end: '17:00', breakMinutes: 60 }
export const OFFICE_WEEK: Week = [null, OFFICE_HOURS, OFFICE_HOURS, OFFICE_HOURS, OFFICE_HOURS, OFFICE_HOURS, null]
export const DEFAULT_GRACE = 5

/** "8:00 AM" from 08:00 */
export function clock(time: string) {
  const h = Number(time.slice(0, 2))
  return `${h % 12 || 12}:${time.slice(3)} ${h < 12 ? 'AM' : 'PM'}`
}

export const minutesText = (minutes: number) => {
  const [h, m] = [Math.floor(minutes / 60), minutes % 60]
  return [h && `${h}h`, (m || !h) && `${m}m`].filter(Boolean).join(' ')
}

export const hoursText = ({ start, end, breakMinutes }: WorkHours) =>
  `${clock(start)} to ${clock(end)}${end <= start ? ' (next day)' : ''}${breakMinutes ? `, ${minutesText(breakMinutes)} break` : ''}`

/** One line per kind of day: "Mon to Fri: 8:00 AM to 5:00 PM, 1h break", then the rest days. */
export function weekLines(week: Week): string[] {
  const groups: { key: string; days: number[] }[] = []
  WEEKDAYS.forEach(([i], place) => {
    const key = week[i] ? hoursText(week[i]!) : 'Rest day'
    const same = groups.find((g) => g.key === key)
    if (same) same.days.push(place)
    else groups.push({ key, days: [place] })
  })
  const names = (days: number[]) => {
    const inARow = days.length > 2 && days.every((d, i) => i === 0 || d === days[i - 1] + 1)
    const name = (d: number) => WEEKDAYS[d][1]
    return inARow ? `${name(days[0])} to ${name(days[days.length - 1])}` : days.map(name).join(', ')
  }
  return groups.sort((a, b) => Number(a.key === 'Rest day') - Number(b.key === 'Rest day')).map((g) => `${names(g.days)}: ${g.key}`)
}

/** "Mon, Dec 7, 2026" from 2026-12-07 */
export const dayText = (date: string, weekday = true) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric', ...(weekday && { weekday: 'short' }),
  }).format(new Date(`${date}T12:00:00Z`))

export const daysText = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`

export const KIND_WORDS: Record<HolidayKind, string> = {
  REGULAR: 'Regular holiday',
  SPECIAL: 'Special day, no work',
  SPECIAL_WORKING: 'Special day, with work',
}

export const scheduleName = (schedules: Pick<WorkSchedule, 'id' | 'name'>[], id: string | null) =>
  id ? (schedules.find((s) => s.id === id)?.name ?? 'Removed schedule') : 'No schedule'
