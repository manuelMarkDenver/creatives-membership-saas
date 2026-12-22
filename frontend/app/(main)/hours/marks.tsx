import { Badge } from '@/components/ui/badge'
import { daysText, minutesText } from '@/components/work-days/format'
import type { HoursPerson, HoursRow } from '@/lib/api/hours'
import type { DayMarks } from '@/lib/api/work-days'
import { displayName, LEAVE_WORDS, NEEDS_A_LOOK } from './format'

const ABSENT = 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-200'
const keyOf = (d: { memberId: string; date: string }) => `${d.memberId}|${d.date}`

/**
 * The hours with what each day was: marks on the days with taps, and a row of its own for days without, such as
 * absent or on leave. Without marks the rows are exactly what the server sent.
 */
export function withMarks(rows: HoursRow[], marks: DayMarks[], people: HoursPerson[], branchId: string | null): HoursRow[] {
  if (!marks.length) return rows
  const byKey = new Map(marks.map((m) => [keyOf(m), m]))
  const there = new Set(rows.map(keyOf))
  const nicknames = new Map(people.map((p) => [p.id, p.nickname]))
  const without = marks
    .filter((m) => !there.has(keyOf(m)) && (!branchId || m.branchId === branchId))
    .map((m): HoursRow => ({
      memberId: m.memberId, name: m.name, nickname: nicknames.get(m.memberId) ?? null, isStaff: m.isStaff, worksShifts: true, date: m.date,
      firstIn: null, lastOut: null, totalSeconds: 0, tapCount: 0, missingTapOut: false, taps: [], marks: m, noTaps: true,
    }))
  return [...rows.map((r) => ({ ...r, marks: byKey.get(keyOf(r)) })), ...without].sort(
    (a, b) => b.date.localeCompare(a.date) || displayName(a).localeCompare(displayName(b)),
  )
}

/** Only a rest day or a holiday: nothing about this person. */
export const isJustFree = (r: HoursRow) => !!r.noTaps && !r.marks?.absent && !r.marks?.leave

const leaveText = (leave: NonNullable<DayMarks['leave']>) => `${leave.name}${leave.share === 0.5 ? ', half day' : ''}`
const absentText = (m: DayMarks) => (m.leave ? 'Absent, other half' : 'Absent')

/** They tapped, but at no moment they had to be here. "Late 8h" would read as if they came in the evening. */
const isOutside = (m: DayMarks) =>
  !!m.schedule && m.lateMinutes > 0 && m.lateMinutes >= Math.floor(m.schedule.workMinutes * (1 - (m.leave?.share ?? 0)))

export function MarkBadges({ row, hideHolidays }: { row: HoursRow; hideHolidays?: boolean }) {
  const m = row.marks
  // The reason they gave on the tablet, with or without a schedule
  const reason = row.leaveReason && LEAVE_WORDS[row.leaveReason]
  if (!m) return reason ? <Badge variant="outline">Left early: {reason}</Badge> : null
  return (
    <>
      {m.absent && <Badge className={ABSENT}>{absentText(m)}</Badge>}
      {m.leave && <Badge variant="secondary" className="whitespace-normal">On leave: {leaveText(m.leave)}</Badge>}
      {!hideHolidays && m.holidays.map((h) => <Badge key={h.name} variant="outline" className="whitespace-normal">{h.name}</Badge>)}
      {m.restDay && <Badge variant="outline">Rest day</Badge>}
      {m.lateMinutes > 0 && (
        <Badge className={NEEDS_A_LOOK}>{isOutside(m) ? 'Not in work hours' : `Late ${minutesText(m.lateMinutes)}`}</Badge>
      )}
      {m.leftEarlyMinutes > 0 ? (
        <Badge className={NEEDS_A_LOOK}>
          Left early {minutesText(m.leftEarlyMinutes)}
          {reason && `: ${reason}`}
        </Badge>
      ) : (
        reason && <Badge variant="outline">Left early: {reason}</Badge>
      )}
    </>
  )
}

/** For someone's days together. */
export function MarkCounts({ rows }: { rows: HoursRow[] }) {
  const count = (has: (m: DayMarks) => boolean) => rows.filter((r) => r.marks && has(r.marks)).length
  const [absent, late, early] = [count((m) => m.absent), count((m) => m.lateMinutes > 0), count((m) => m.leftEarlyMinutes > 0)]
  const leave = rows.reduce((sum, r) => sum + (r.marks?.leave?.share ?? 0), 0)
  return (
    <>
      {absent > 0 && <Badge className={ABSENT}>{absent} absent</Badge>}
      {late > 0 && <Badge className={NEEDS_A_LOOK}>{late} late</Badge>}
      {early > 0 && <Badge className={NEEDS_A_LOOK}>{early} left early</Badge>}
      {leave > 0 && <Badge variant="secondary">{daysText(leave)} on leave</Badge>}
    </>
  )
}

export const MARK_COLUMNS = ['Day', 'Late (minutes)', 'Left early (minutes)']
export function markCells({ marks: m }: HoursRow): (string | number)[] {
  if (!m) return ['', 0, 0]
  const day = [
    m.absent && absentText(m),
    m.leave && `On leave: ${leaveText(m.leave)} (${m.leave.paid ? 'paid' : 'not paid'})`,
    ...m.holidays.map((h) => `Holiday: ${h.name}`),
    m.restDay && 'Rest day',
  ]
  return [day.filter(Boolean).join('; '), m.lateMinutes, m.leftEarlyMinutes]
}
