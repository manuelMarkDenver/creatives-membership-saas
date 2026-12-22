'use client'

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, Download, Pencil, Plus, RotateCcw, Timer, X } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { hoursApi, HoursRow } from '@/lib/api/hours'
import { activitiesApi } from '@/lib/api/activities'
import { usePlaceConfig } from '@/lib/place-types'
import { cn } from '@/lib/utils'
import { CorrectionDialog, EditSpec, HistoryDialog } from './corrections'

/** Taps are grouped into days in this timezone (the backend uses the same one). */
const DEFAULT_TIMEZONE = 'Asia/Manila'
const DAY_MS = 24 * 60 * 60 * 1000
const NEEDS_A_LOOK = 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200'

/** YYYY-MM-DD of an instant in a timezone. */
function dateIn(timeZone: string, at: Date): string {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
}

function lastSevenDays(timeZone: string) {
  const now = new Date()
  return { from: dateIn(timeZone, new Date(now.getTime() - 6 * DAY_MS)), to: dateIn(timeZone, now) }
}

function formatTime(iso: string | null, timeZone: string): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
}

function formatDate(date: string): string {
  // date is a plain local date; format it at UTC noon so no timezone shifts the day
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(`${date}T12:00:00Z`))
}

function formatDuration(totalSeconds: number): string {
  const minutes = Math.round(totalSeconds / 60)
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
}

function displayName(row: { name: string; nickname: string | null }): string {
  return row.nickname ? `${row.name} (${row.nickname})` : row.name
}

/** Seconds this row spent in one activity (0 when none). */
function activitySeconds(row: HoursRow, activityId: string): number {
  return row.activities?.find((a) => a.activityId === activityId)?.seconds ?? 0
}

function csvCell(value: string | number): string {
  const s = String(value)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export default function HoursPage() {
  const { tenantId, config } = usePlaceConfig()
  // A super admin picks the place in the menu. The filters belong to one place, so they start over.
  if (!tenantId) return <p className="text-muted-foreground">Pick a place first.</p>
  return <Hours key={`${tenantId}${config.features.staffHours}`} tenantId={tenantId} staffFirst={config.features.staffHours} peopleWord={config.words.people} />
}

function Hours({ tenantId, staffFirst, peopleWord }: { tenantId: string; staffFirst: boolean; peopleWord: string }) {
  const [wantStaff, setWantStaff] = useState(staffFirst)
  const [range, setRange] = useState(() => lastSevenDays(DEFAULT_TIMEZONE))
  const [branchFilter, setBranchFilter] = useState('all')
  const [personFilter, setPersonFilter] = useState('all')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  /** Open correction form (web-only edits) and the day whose history is shown. */
  const [edit, setEdit] = useState<{ row: HoursRow; spec: EditSpec } | null>(null)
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
  const addableActivities = useMemo(
    () => (activityList ?? []).filter((a) => a.kind === 'CUSTOM' && !a.archived),
    [activityList],
  )

  const timeZone = data?.timezone || DEFAULT_TIMEZONE
  const utcOffset = data?.utcOffset || '+08:00'
  // Where people work besides the place's own, the two are never mixed.
  const hasStaff = staffFirst || !!data?.rows.some((r) => r.isStaff) || !!data?.people.some((p) => p.isStaff)
  const inView = (p: { isStaff?: boolean }) => !hasStaff || !!p.isStaff === wantStaff
  const rows = (data?.rows ?? []).filter(inView)
  const people = (data?.people ?? []).filter(inView)
  const branches = useMemo(() => data?.branches ?? [], [data?.branches])
  const branchName = useMemo(() => new Map(branches.map((b) => [b.id, b.name])), [branches])
  const activities = (data?.activities ?? []).filter(
    (a) => !hasStaff || rows.some((r) => r.activityPeriods?.some((p) => p.activityId === a.id)),
  )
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

  const handleExport = () => {
    // One column per activity (hours, part of the total). No activities = the same CSV as before.
    const headers = [
      'Name',
      'Nickname',
      'Date',
      'First in',
      'Last out',
      'Total hours',
      ...activities.map((a) => `${a.name} hours`),
      'Missing tap out',
      ...(activities.length ? ['Activity still open'] : []),
      'Taps',
      ...(activities.length ? ['Activities'] : []),
      'Edited',
    ]
    const lines = rows.map((row) =>
      [
        row.name,
        row.nickname ?? '',
        row.date,
        formatTime(row.firstIn, timeZone),
        row.lastOut ? formatTime(row.lastOut, timeZone) : '',
        (row.totalSeconds / 3600).toFixed(2),
        ...activities.map((a) => (activitySeconds(row, a.id) / 3600).toFixed(2)),
        row.missingTapOut ? 'yes' : 'no',
        ...(activities.length ? [row.openActivity ? 'yes' : 'no'] : []),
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
  const days = [...new Set(rows.map((row) => row.date))].map((date) => ({
    date,
    rows: rows.filter((row) => row.date === date),
  }))
  const totalSeconds = rows.reduce((sum, row) => sum + row.totalSeconds, 0)

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Hours"
        about="From card taps. Open a day to see the taps or fix one."
        action={
          <Button variant="outline" onClick={handleExport} disabled={rows.length === 0}>
            <Download />
            Download CSV
          </Button>
        }
      />

      <div className="space-y-3">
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
            ? 'No staff yet. Add them on the people page, under Staff.'
            : 'No taps on these days.'}
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {personFilter !== 'all' && (
              <>
                <span className="font-semibold text-foreground">{formatDuration(totalSeconds)}</span> in {rows.length}{' '}
                {rows.length === 1 ? 'day' : 'days'}.{' '}
              </>
            )}
            Times are {timeZone} time.
            {activities.length > 0 && ' Activity time is part of the total, not extra.'}
          </p>
          {days.map((day) => (
            <section key={day.date} aria-label={formatDate(day.date)}>
              <h2 className="mb-2 text-sm font-semibold text-muted-foreground">{formatDate(day.date)}</h2>
              <ul className="divide-y rounded-xl border bg-card">
                {day.rows.map((row) => {
                  const key = rowKey(row)
                  const open = expanded.has(key)
                  const done = activities
                    .map((a) => ({ ...a, seconds: activitySeconds(row, a.id) }))
                    .filter((a) => a.seconds > 0)
                  return (
                    <li key={key}>
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => toggle(key)}
                        className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left hover:bg-accent/50"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="break-words font-semibold">{displayName(row)}</span>
                            {row.atWork ? (
                              <Badge variant="outline">In now</Badge>
                            ) : (
                              row.missingTapOut && <Badge className={NEEDS_A_LOOK}>Missing tap out</Badge>
                            )}
                            {row.openActivity && <Badge variant="outline">Activity not ended</Badge>}
                            {row.edited && <Badge variant="secondary">Edited</Badge>}
                          </span>
                          <span className="block text-sm text-muted-foreground">
                            {tapLabel('IN')} {formatTime(row.firstIn, timeZone)} · {tapLabel('OUT')}{' '}
                            {formatTime(row.lastOut, timeZone)}
                            {row.lastOut && dateIn(timeZone, new Date(row.lastOut)) !== row.date && ' (next day)'}
                          </span>
                          {done.length > 0 && (
                            <span className="block text-sm text-muted-foreground">
                              {done.map((a) => `${a.name} ${formatDuration(a.seconds)}`).join(' · ')}
                            </span>
                          )}
                        </span>
                        <span className="shrink-0 font-semibold tabular-nums">{formatDuration(row.totalSeconds)}</span>
                        <ChevronDown
                          className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
                        />
                      </button>
                      {open && (
                        <DayDetails
                          row={row}
                          timeZone={timeZone}
                          tapLabel={tapLabel}
                          branchLabel={(id) => (branches.length > 1 ? branchName.get(id) ?? '' : '')}
                          canAddActivity={addableActivities.length > 0}
                          onEdit={(spec) => setEdit({ row, spec })}
                          onHistory={() => setHistoryRow(row)}
                        />
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </>
      )}

      {edit && (
        <CorrectionDialog
          key={`${rowKey(edit.row)}|${edit.spec.type}|${edit.spec.title}`}
          row={edit.row}
          spec={edit.spec}
          timeZone={timeZone}
          utcOffset={utcOffset}
          branchId={edit.row.taps.at(-1)?.branchId ?? edit.row.cancelled?.at(-1)?.branchId ?? branches[0]?.id ?? ''}
          activities={addableActivities}
          onClose={() => setEdit(null)}
        />
      )}
      {historyRow && <HistoryDialog row={historyRow} timeZone={timeZone} onClose={() => setHistoryRow(null)} />}
    </div>
  )
}

/** One tap or activity of the open day, with its buttons on the right. */
function Line(props: { children: React.ReactNode; note?: string; actions?: React.ReactNode }) {
  return (
    <li className="flex min-h-11 items-center justify-between gap-2">
      <span className="min-w-0 text-sm">
        {props.children}
        {props.note && <span className="text-muted-foreground"> · {props.note}</span>}
      </span>
      <span className="flex shrink-0">{props.actions}</span>
    </li>
  )
}

function EditButton(props: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="text-muted-foreground"
      title={props.title}
      aria-label={props.title}
      onClick={props.onClick}
    >
      {props.children}
    </Button>
  )
}

/** The open day: taps and activities with their corrections, cancelled ones, and what can be added. */
function DayDetails({
  row,
  timeZone,
  tapLabel,
  branchLabel,
  canAddActivity,
  onEdit,
  onHistory,
}: {
  row: HoursRow
  timeZone: string
  tapLabel: (direction: 'IN' | 'OUT') => string
  branchLabel: (branchId: string) => string
  canAddActivity: boolean
  onEdit: (spec: EditSpec) => void
  onHistory: () => void
}) {
  const time = (iso: string) => formatTime(iso, timeZone)
  const periods = row.activityPeriods ?? []
  const openPeriod = periods.find((p) => p.end === null)
  const cancelled = row.cancelled ?? []
  const changes = row.corrections?.length ?? 0
  return (
    <div className="space-y-3 px-4 pb-4">
      <ul className="divide-y border-y">
        {row.taps.map((tap, i) => {
          const label = `${tapLabel(tap.direction)} ${time(tap.at)}`
          const edited = tap.edited && (tap.originalAt ? `edited, was ${time(tap.originalAt)}` : 'added on the web')
          return (
            <Line
              key={`${tap.at}-${i}`}
              note={[branchLabel(tap.branchId), edited].filter(Boolean).join(' · ')}
              actions={
                tap.ref && (
                  <>
                    <EditButton
                      title={`Change the time of ${label}`}
                      onClick={() => onEdit({ type: 'change', title: `Change ${label}`, target: tap.ref!, at: tap.at })}
                    >
                      <Pencil />
                    </EditButton>
                    <EditButton
                      title={`Cancel ${label}`}
                      onClick={() => onEdit({ type: 'cancel', title: `Cancel ${label}`, targets: [tap.ref!], what: label })}
                    >
                      <X />
                    </EditButton>
                  </>
                )
              }
            >
              <span className="font-medium">{tapLabel(tap.direction)}</span> {time(tap.at)}
            </Line>
          )
        })}
        {periods.map((p, i) => {
          const label = `${p.name} ${time(p.start)} to ${p.end ? time(p.end) : 'not ended'}`
          return (
            <Line
              key={`${p.start}-${i}`}
              note={[p.end && formatDuration(p.seconds), p.edited && 'edited'].filter(Boolean).join(' · ')}
              actions={
                <>
                  {p.startRef && (
                    <EditButton
                      title={`Change when ${p.name} started`}
                      onClick={() =>
                        onEdit({ type: 'change', title: `Change ${p.name} start`, target: p.startRef!, at: p.start })
                      }
                    >
                      <Pencil />
                    </EditButton>
                  )}
                  {p.endRef && p.end && (
                    <EditButton
                      title={`Change when ${p.name} ended`}
                      onClick={() => onEdit({ type: 'change', title: `Change ${p.name} end`, target: p.endRef!, at: p.end! })}
                    >
                      <Timer />
                    </EditButton>
                  )}
                  {p.startRef && (
                    <EditButton
                      title={`Cancel ${label}`}
                      onClick={() =>
                        onEdit({
                          type: 'cancel',
                          title: `Cancel ${p.name}`,
                          targets: [p.startRef!, ...(p.endRef ? [p.endRef] : [])],
                          what: label,
                        })
                      }
                    >
                      <X />
                    </EditButton>
                  )}
                </>
              }
            >
              <span className="font-medium">{p.name}</span> {time(p.start)} to {p.end ? time(p.end) : 'not ended'}
            </Line>
          )
        })}
        {cancelled.map((c) => {
          const what =
            c.kind === 'TAP'
              ? `Tap ${time(c.at)}`
              : `${c.activityName ?? 'Activity'} ${c.kind === 'ACTIVITY_START' ? 'start' : 'end'} ${time(c.at)}`
          return (
            <Line
              key={c.ref}
              note="cancelled"
              actions={
                <EditButton
                  title={`Bring back ${what}`}
                  onClick={() => onEdit({ type: 'restore', title: `Bring back ${what}`, target: c.ref, at: c.at })}
                >
                  <RotateCcw />
                </EditButton>
              }
            >
              <span className="text-muted-foreground line-through">{what}</span>
            </Line>
          )
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant={row.missingTapOut ? 'default' : 'outline'}
          onClick={() => onEdit({ type: 'add-tap', title: row.missingTapOut ? 'Add the missing tap out' : 'Add a tap' })}
        >
          <Plus />
          {row.missingTapOut ? 'Add tap out' : 'Add tap'}
        </Button>
        {openPeriod && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              onEdit({ type: 'add-activity-end', title: `End ${openPeriod.name}`, activityId: openPeriod.activityId })
            }
          >
            <Plus />
            End {openPeriod.name}
          </Button>
        )}
        {canAddActivity && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onEdit({ type: 'add-activity', title: 'Add an activity' })}
          >
            <Plus />
            Add activity
          </Button>
        )}
        {row.edited && (
          <Button type="button" size="sm" variant="ghost" onClick={onHistory}>
            See {changes} {changes === 1 ? 'change' : 'changes'}
          </Button>
        )}
      </div>
    </div>
  )
}
