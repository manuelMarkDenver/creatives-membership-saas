'use client'

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CalendarPlus, Download, Plus } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { hoursApi, HoursPerson, HoursRow } from '@/lib/api/hours'
import { activitiesApi } from '@/lib/api/activities'
import { workDaysApi } from '@/lib/api/work-days'
import { LeaveDialog } from '@/components/work-days/leave-dialog'
import { workDaysKey } from '@/lib/hooks/use-work-days'
import { hasStaffBreaks, usePlaceConfig } from '@/lib/place-types'
import { AddDayDialog } from './add-day'
import { ByPerson } from './by-person'
import { CorrectionDialog, EditSpec, HistoryDialog } from './corrections'
import { DayRow } from './day'
import { DevicesNote } from './devices-note'
import { isJustFree, MARK_COLUMNS, markCells, withMarks } from './marks'
import {
  activitySeconds,
  dateIn,
  DEFAULT_TIMEZONE,
  displayName,
  formatDate,
  formatDuration,
  formatTime,
  lastSevenDays,
  LEAVE_WORDS,
  MARK_WORDS,
  paidSeconds,
} from './format'

function csvCell(value: string | number): string {
  const s = String(value)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** The days in the address (?from=2026-12-01&to=2026-12-15), as Staff pay links to them. */
function askedDays(): { from: string; to: string } | null {
  if (typeof window === 'undefined') return null
  const p = new URLSearchParams(window.location.search)
  const [from, to] = [p.get('from') ?? '', p.get('to') ?? '']
  return [from, to].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) && from <= to ? { from, to } : null
}

export default function HoursPage() {
  const { tenantId, config } = usePlaceConfig()
  // A super admin picks the place in the menu. The filters belong to one place, so they start over.
  if (!tenantId) return <p className="text-muted-foreground">Pick a place first.</p>
  return (
    <Hours
      key={`${tenantId}${config.features.staffHours}`}
      tenantId={tenantId}
      staffFirst={config.features.staffHours}
      timeClock={config.group === 'time-clock'}
      staffBreaks={hasStaffBreaks(config)}
      peopleWord={config.words.people}
    />
  )
}

function Hours({
  tenantId,
  staffFirst,
  timeClock,
  staffBreaks,
  peopleWord,
}: {
  tenantId: string
  staffFirst: boolean
  timeClock: boolean
  /** The place has a list of breaks for its staff. */
  staffBreaks: boolean
  peopleWord: string
}) {
  const [view, setView] = useState<'person' | 'day'>('person')
  const [wantStaff, setWantStaff] = useState(staffFirst)
  const [range, setRange] = useState(() => askedDays() ?? lastSevenDays(DEFAULT_TIMEZONE))
  const [branchFilter, setBranchFilter] = useState('all')
  const [personFilter, setPersonFilter] = useState('all')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  /** Open correction form (web-only edits) and the day whose history is shown. */
  const [edit, setEdit] = useState<{ row: HoursRow; spec: EditSpec } | null>(null)
  /** Adding a day without taps, for this person and day when known. */
  const [addDay, setAddDay] = useState<{ memberId: string; date: string } | null>(null)
  const [addLeave, setAddLeave] = useState(false)
  const [historyRow, setHistoryRow] = useState<HoursRow | null>(null)

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['hours', tenantId, range.from, range.to, branchFilter, personFilter],
    queryFn: () =>
      hoursApi.get({
        from: range.from,
        to: range.to,
        ...(branchFilter !== 'all' && { branchId: branchFilter }),
        ...(personFilter !== 'all' && { memberId: personFilter }),
      }),
    enabled: !!range.from && !!range.to && range.from <= range.to,
    refetchOnWindowFocus: false,
  })

  // Activities that can be added in a correction (custom, not removed).
  const { data: activityList } = useQuery({
    queryKey: ['activities', tenantId],
    queryFn: activitiesApi.list,
    refetchOnWindowFocus: false,
  })
  const { data: breakList } = useQuery({
    queryKey: ['staff-breaks', tenantId],
    queryFn: activitiesApi.listStaff,
    enabled: staffBreaks,
    refetchOnWindowFocus: false,
  })
  // Marks and leave are for people who work here: the same places as staff breaks. Hours don't wait for them.
  const { data: marks, isError: noMarks } = useQuery({
    queryKey: ['hours', tenantId, 'marks', range.from, range.to, personFilter],
    queryFn: () => workDaysApi.marks({ from: range.from, to: range.to, ...(personFilter !== 'all' && { memberId: personFilter }) }),
    enabled: staffBreaks && !!range.from && !!range.to && range.from <= range.to,
    refetchOnWindowFocus: false,
  })
  const { data: leaveKinds } = useQuery({
    queryKey: workDaysKey(tenantId, 'leave-kinds'),
    queryFn: workDaysApi.leaveKinds,
    enabled: staffBreaks,
    refetchOnWindowFocus: false,
  })
  const hasLeave = !!leaveKinds?.kinds.some((k) => !k.archived)
  const worksShifts = (p: { isStaff?: boolean }) => !!p.isStaff || timeClock
  /** The same choices they have on the tablet. */
  const addable = (row: { isStaff?: boolean; worksShifts?: boolean }) => {
    const normal = row.isStaff && !timeClock ? [] : (activityList ?? []).filter((a) => a.kind === 'CUSTOM' && !a.archived)
    const breaks = row.worksShifts ? (breakList ?? []).filter((b) => !b.archived) : []
    const kind = normal.length ? ('activity' as const) : breaks.length ? ('break' as const) : null
    // Both lists can have a Lunch.
    return { kind, options: [...normal.map((a) => ({ id: a.id, name: a.name, paid: true })), ...breaks.map((b) => ({ id: b.id, name: b.name, paid: b.paid }))] }
  }

  const timeZone = data?.timezone || DEFAULT_TIMEZONE
  const utcOffset = data?.utcOffset || '+08:00'
  // Where people work besides the place's own, the two are never mixed.
  const hasStaff = staffFirst || !!data?.rows.some((r) => r.isStaff) || !!data?.people.some((p) => p.isStaff)
  const inView = (p: { isStaff?: boolean }) => !hasStaff || !!p.isStaff === wantStaff
  const rows = withMarks(data?.rows ?? [], marks ?? [], data?.people ?? [], branchFilter === 'all' ? null : branchFilter).filter(inView)
  const people = (data?.people ?? []).filter(inView)
  const branches = useMemo(() => data?.branches ?? [], [data?.branches])
  const branchName = useMemo(() => new Map(branches.map((b) => [b.id, b.name])), [branches])
  const activities = (data?.activities ?? []).filter(
    (a) => !hasStaff || rows.some((r) => r.activityPeriods?.some((p) => p.activityId === a.id)),
  )
  /** Colors chosen in Settings → Activities. */
  const colorOf = (activityId: string) => activityList?.find((a) => a.id === activityId)?.color ?? null
  // The place's own names for IN / OUT (Settings → Activities → Defaults).
  const tapLabel = (direction: 'IN' | 'OUT') =>
    (direction === 'IN' ? data?.labels?.in : data?.labels?.out) || direction

  const rowKey = (row: HoursRow) => `${row.memberId}|${row.date}`
  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const errorMessage =
    (error as { response?: { data?: { message?: string } } } | null)?.response?.data?.message ||
    'Could not load hours. Refresh the page to try again.'

  const anyUnpaid = rows.some((r) => r.unpaidSeconds)
  const anyMark = rows.some((r) => r.activityPeriods?.some((p) => p.mark))
  const anyLeave = rows.some((r) => r.leaveReason)
  const anyDayMark = rows.some((r) => r.marks)

  const handleExport = () => {
    // One column per activity (hours, part of the total), and for what these days have. Without any = the same CSV as before.
    const headers = [
      'Name',
      'Nickname',
      'Date',
      'First in',
      'Last out',
      'Total hours',
      ...(anyUnpaid ? ['Paid hours'] : []),
      ...activities.map((a) => `${a.name} hours`),
      'Missing tap out',
      ...(anyMark ? ['Breaks to check'] : []),
      ...(anyLeave ? ['Left early'] : []),
      ...(activities.length ? ['Activity still open'] : []),
      ...(anyDayMark ? MARK_COLUMNS : []),
      'Taps',
      ...(activities.length ? ['Activities'] : []),
      'Edited',
    ]
    const lines = rows.map((row) =>
      [
        row.name,
        row.nickname ?? '',
        row.date,
        row.firstIn || !row.noTaps ? formatTime(row.firstIn, timeZone) : '',
        row.lastOut ? formatTime(row.lastOut, timeZone) : '',
        (row.totalSeconds / 3600).toFixed(2),
        ...(anyUnpaid ? [(paidSeconds(row) / 3600).toFixed(2)] : []),
        ...activities.map((a) => (activitySeconds(row, a.id) / 3600).toFixed(2)),
        row.atWork ? 'in now' : row.missingTapOut ? 'yes' : 'no',
        ...(anyMark
          ? [(row.activityPeriods ?? []).flatMap((p) => (p.mark ? `${p.name}: ${MARK_WORDS[p.mark]}` : [])).join('; ')]
          : []),
        ...(anyLeave ? [row.leaveReason ? LEAVE_WORDS[row.leaveReason] : ''] : []),
        ...(activities.length ? [row.openActivity ? 'yes' : 'no'] : []),
        ...(anyDayMark ? markCells(row) : []),
        row.taps.map((t) => `${tapLabel(t.direction)} ${formatTime(t.at, timeZone)}`).join('; '),
        ...(activities.length
          ? [
              (row.activityPeriods ?? [])
                .map((p) => `${p.name} ${formatTime(p.start, timeZone)}-${p.end ? formatTime(p.end, timeZone) : 'open'}`)
                .join('; '),
            ]
          : []),
        row.edited ? 'yes' : 'no',
      ]
        .map(csvCell)
        .join(','),
    )
    const blob = new Blob([[headers.join(','), ...lines].join('\n')], { type: 'text/csv' })
    const url = window.URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${hasStaff ? `${wantStaff ? 'staff' : peopleWord.toLowerCase()}-` : ''}hours-${range.from}-to-${range.to}.csv`
    a.click()
    window.URL.revokeObjectURL(url)
  }

  const today = dateIn(timeZone, new Date())
  const week = lastSevenDays(timeZone)
  const isRange = (r: { from: string; to: string }) => range.from === r.from && range.to === r.to
  // One heading per day, in the order the server sent them.
  const byDay = rows.filter((row) => !isJustFree(row))
  const days = [...new Set(byDay.map((row) => row.date))].map((date) => ({
    date,
    rows: byDay.filter((row) => row.date === date),
    holidays: [...new Set(rows.flatMap((row) => (row.date === date ? (row.marks?.holidays ?? []).map((h) => h.name) : [])))],
  }))
  const daysWithTaps = rows.filter((row) => !row.noTaps).length
  const totalSeconds = rows.reduce((sum, row) => sum + paidSeconds(row), 0)
  const dayProps = (row: HoursRow) => ({
    row,
    open: expanded.has(rowKey(row)),
    onToggle: () => toggle(rowKey(row)),
    activities,
    colorOf,
    timeZone,
    tapLabel,
    branchLabel: (id: string) => (branches.length > 1 ? branchName.get(id) ?? '' : ''),
    canAdd: addable(row).kind,
    onEdit: (spec: EditSpec) => setEdit({ row, spec }),
    onHistory: () => setHistoryRow(row),
    onAddTime: row.date <= today && people.some((p) => p.id === row.memberId) ? () => setAddDay({ memberId: row.memberId, date: row.date }) : null,
  })

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Hours"
        about={`From card taps. Open ${view === 'person' ? 'a person, then a day,' : 'a day'} to see the taps or fix one.`}
        action={
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={people.length === 0}
              onClick={() =>
                setAddDay({
                  memberId: personFilter === 'all' ? '' : personFilter,
                  date: range.from === range.to && range.to <= today ? range.to : '',
                })
              }
            >
              <Plus />
              Add time
            </Button>
            {hasLeave && (
              <Button variant="outline" disabled={!people.some(worksShifts)} onClick={() => setAddLeave(true)}>
                <CalendarPlus />
                Add leave
              </Button>
            )}
            <Button variant="outline" onClick={handleExport} disabled={rows.length === 0}>
              <Download />
              Download CSV
            </Button>
          </div>
        }
      />
      <DevicesNote tenantId={tenantId} branchId={branchFilter} to={range.to} />

      <div className="space-y-3">
        <div className="flex flex-wrap justify-between gap-x-6 gap-y-3">
          {hasStaff && (
            <div className="flex gap-2" role="group" aria-label="Whose hours">
              {['Staff', peopleWord].map((name, i) => (
                <Button
                  key={i}
                  variant={wantStaff === (i === 0) ? 'secondary' : 'outline'}
                  aria-pressed={wantStaff === (i === 0)}
                  onClick={() => {
                    setWantStaff(i === 0)
                    setPersonFilter('all')
                  }}
                >
                  {name}
                </Button>
              ))}
            </div>
          )}
          <div className="flex gap-2" role="group" aria-label="View">
            {(['person', 'day'] as const).map((v) => (
              <Button
                key={v}
                variant={view === v ? 'secondary' : 'outline'}
                aria-pressed={view === v}
                onClick={() => setView(v)}
              >
                {v === 'person' ? 'By person' : 'By day'}
              </Button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex gap-2 max-sm:w-full">
            {(
              [
                ['Today', { from: today, to: today }],
                ['Last 7 days', week],
              ] as const
            ).map(([name, r]) => (
              <Button
                key={name}
                variant={isRange(r) ? 'secondary' : 'outline'}
                aria-pressed={isRange(r)}
                className="max-sm:flex-1"
                onClick={() => setRange(r)}
              >
                {name}
              </Button>
            ))}
          </div>
          <div className="grid flex-1 grid-cols-2 gap-2">
            <div>
              <Label htmlFor="hours-from" className="mb-1.5">
                From
              </Label>
              <Input
                id="hours-from"
                type="date"
                value={range.from}
                max={range.to}
                onChange={(e) => e.target.value && setRange((prev) => ({ ...prev, from: e.target.value }))}
              />
            </div>
            <div>
              <Label htmlFor="hours-to" className="mb-1.5">
                To
              </Label>
              <Input
                id="hours-to"
                type="date"
                value={range.to}
                min={range.from}
                onChange={(e) => e.target.value && setRange((prev) => ({ ...prev, to: e.target.value }))}
              />
            </div>
          </div>
        </div>
        <div className="flex gap-2">
          <Select value={personFilter} onValueChange={setPersonFilter}>
            <SelectTrigger className="min-w-0 flex-1" aria-label="Person">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Everyone</SelectItem>
              {people.map((person) => (
                <SelectItem key={person.id} value={person.id}>
                  {displayName(person)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {branches.length > 1 && (
            <Select value={branchFilter} onValueChange={setBranchFilter}>
              <SelectTrigger className="min-w-0 flex-1" aria-label="Branch">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All branches</SelectItem>
                {branches.map((branch) => (
                  <SelectItem key={branch.id} value={branch.id}>
                    {branch.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>

      {range.from > range.to ? (
        <p className="text-muted-foreground">&quot;From&quot; must be on or before &quot;To&quot;.</p>
      ) : isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <p className="text-destructive">{errorMessage}</p>
      ) : rows.length === 0 ? (
        <p className="text-muted-foreground">
          {hasStaff && wantStaff && people.length === 0
            ? 'No staff yet. Add them on the Staff page.'
            : 'No taps on these days.'}
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {view === 'day' && personFilter !== 'all' && (
              <>
                <span className="font-semibold text-foreground">{formatDuration(totalSeconds)}</span> in {daysWithTaps}{' '}
                {daysWithTaps === 1 ? 'day' : 'days'}.{' '}
              </>
            )}
            Times are {timeZone} time.
            {anyUnpaid
              ? ' Unpaid breaks are taken out of the hours.'
              : activities.length > 0 && ' Activity time is part of the total, not extra.'}
            {noMarks && ' Could not load late, absent and leave. Refresh the page to try again.'}
          </p>
          {view === 'person' && <ByPerson rows={rows} dayProps={dayProps} onAddDay={(memberId) => setAddDay({ memberId, date: '' })} />}
          {view === 'day' && days.map((day) => (
            <section key={day.date} aria-label={formatDate(day.date)}>
              <div className="mb-1 flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-muted-foreground">
                  {formatDate(day.date)}
                  {day.holidays.length > 0 && ` · ${day.holidays.join(', ')}`}
                </h2>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Add time on ${formatDate(day.date)}`}
                  onClick={() => setAddDay({ memberId: '', date: day.date })}
                >
                  <Plus />
                  Add time
                </Button>
              </div>
              <ul className="divide-y rounded-xl border bg-card">
                {day.rows.map((row) => (
                  <DayRow key={rowKey(row)} title={displayName(row)} hideHolidays {...dayProps(row)} />
                ))}
              </ul>
            </section>
          ))}
        </>
      )}

      {addDay && (
        <AddDayDialog
          people={people}
          start={{ ...addDay, memberId: people.some((p) => p.id === addDay.memberId) ? addDay.memberId : '' }}
          today={today}
          utcOffset={utcOffset}
          branches={branches}
          rows={rows}
          worksShifts={worksShifts}
          breaksOf={(p: HoursPerson) => addable({ isStaff: p.isStaff, worksShifts: worksShifts(p) }).options}
          onClose={() => setAddDay(null)}
          onAdded={(date) => (date < range.from || date > range.to) && setRange({ from: date, to: date })}
        />
      )}
      {addLeave && (
        <LeaveDialog
          tenantId={tenantId}
          people={people.filter(worksShifts).map((p) => ({ id: p.id, name: displayName(p) }))}
          start={{ memberId: personFilter === 'all' ? '' : personFilter, date: range.from === range.to ? range.from : '' }}
          onClose={() => setAddLeave(false)}
        />
      )}
      {edit && (
        <CorrectionDialog
          key={`${rowKey(edit.row)}|${edit.spec.type}|${edit.spec.title}`}
          row={edit.row}
          spec={edit.spec}
          timeZone={timeZone}
          utcOffset={utcOffset}
          branchId={edit.row.taps.at(-1)?.branchId ?? edit.row.cancelled?.at(-1)?.branchId ?? branches[0]?.id ?? ''}
          activities={addable(edit.row).options.map((a) => ({ id: a.id, name: a.paid ? a.name : `${a.name} (not paid)` }))}
          onClose={() => setEdit(null)}
        />
      )}
      {historyRow && <HistoryDialog row={historyRow} timeZone={timeZone} onClose={() => setHistoryRow(null)} />}
    </div>
  )
}
