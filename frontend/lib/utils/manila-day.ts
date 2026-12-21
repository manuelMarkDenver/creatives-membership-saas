// Days on screen are Manila days, whatever the browser's own time zone is.
// A day is a plain 'YYYY-MM-DD' string.
const TZ = 'Asia/Manila'

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
const dateFormat = new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric' })
const timeFormat = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' })
const time24Format = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit' })

export const manilaDay = (at: Date | string = new Date()) => dayFormat.format(new Date(at))
export const manilaDate = (at: Date | string) => dateFormat.format(new Date(at))
export const manilaTime = (at: Date | string) => timeFormat.format(new Date(at))
export const manilaTime24 = (at: Date | string) => time24Format.format(new Date(at))

export function addDays(day: string, days: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/** Whole Manila days from today to that moment's day: 0 = today, below 0 = past. */
export function manilaDaysUntil(at: Date | string, now: Date | string = new Date()) {
  return Math.round((Date.parse(manilaDay(at)) - Date.parse(manilaDay(now))) / 86_400_000)
}

/** What to say about a pass: it is good through midnight (Manila) of its end date. */
export function daysLeftText(days: number) {
  if (days < 0) return days === -1 ? 'Expired yesterday' : `Expired ${-days} days ago`
  if (days === 0) return 'Last day today'
  return days === 1 ? '1 day left' : `${days} days left`
}
