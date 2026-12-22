import { HoursRow, LeaveReason } from '@/lib/api/hours'

/** Taps are grouped into days in this timezone (the backend uses the same one). */
export const DEFAULT_TIMEZONE = 'Asia/Manila'
const DAY_MS = 24 * 60 * 60 * 1000
export const NEEDS_A_LOOK = 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200'

/** YYYY-MM-DD of an instant in a timezone. */
export function dateIn(timeZone: string, at: Date): string {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
}

export function lastSevenDays(timeZone: string) {
  const now = new Date()
  return { from: dateIn(timeZone, new Date(now.getTime() - 6 * DAY_MS)), to: dateIn(timeZone, now) }
}

export function formatTime(iso: string | null, timeZone: string): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
}

export function formatDate(date: string): string {
  // date is a plain local date; format it at UTC noon so no timezone shifts the day
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(`${date}T12:00:00Z`))
}

export function formatDuration(totalSeconds: number): string {
  const minutes = Math.round(totalSeconds / 60)
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
}

export function displayName(row: { name: string; nickname: string | null }): string {
  return row.nickname ? `${row.name} (${row.nickname})` : row.name
}

/** Seconds this row spent in one activity (0 when none). */
export function activitySeconds(row: HoursRow, activityId: string): number {
  return row.activities?.find((a) => a.activityId === activityId)?.seconds ?? 0
}

/** What counts: without the unpaid breaks. */
export const paidSeconds = (row: HoursRow) => row.paidSeconds ?? row.totalSeconds

export const MARK_WORDS = { SHORT: 'Short', LONG: 'Long' } as const
export const LEAVE_WORDS: Record<LeaveReason, string> = {
  SICK: 'Not feeling well',
  EMERGENCY: 'Emergency',
  PERSONAL: 'Personal',
}
