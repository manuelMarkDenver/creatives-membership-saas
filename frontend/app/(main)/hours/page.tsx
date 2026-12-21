'use client'

import { Fragment, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, Download, Pencil, Plus, RotateCcw, X } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { hoursApi, HoursRow } from '@/lib/api/hours'
import { activitiesApi } from '@/lib/api/activities'
import { CorrectionDialog, EditSpec, HistoryDialog } from './corrections'

/** Taps are grouped into days in this timezone (the backend uses the same one). */
const DEFAULT_TIMEZONE = 'Asia/Manila'
const DAY_MS = 24 * 60 * 60 * 1000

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
  const [range, setRange] = useState(() => lastSevenDays(DEFAULT_TIMEZONE))
  const [branchFilter, setBranchFilter] = useState('all')
  const [personFilter, setPersonFilter] = useState('all')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  /** Open correction form (web-only edits) and the day whose history is shown. */
  const [edit, setEdit] = useState<{ row: HoursRow; spec: EditSpec } | null>(null)
  const [historyRow, setHistoryRow] = useState<HoursRow | null>(null)

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['hours', range.from, range.to, branchFilter, personFilter],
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
    queryKey: ['activities'],
    queryFn: activitiesApi.list,
    refetchOnWindowFocus: false,
  })
  const addableActivities = useMemo(
    () => (activityList ?? []).filter((a) => a.kind === 'CUSTOM' && !a.archived),
    [activityList],
  )

  const timeZone = data?.timezone || DEFAULT_TIMEZONE
  const utcOffset = data?.utcOffset || '+08:00'
  const rows = data?.rows ?? []
  const people = data?.people ?? []
  const branches = useMemo(() => data?.branches ?? [], [data?.branches])
  const branchName = useMemo(() => new Map(branches.map((b) => [b.id, b.name])), [branches])
  const activities = useMemo(() => data?.activities ?? [], [data?.activities])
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
    'Failed to load hours'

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
    a.download = `hours-${range.from}-to-${range.to}.csv`
    a.click()
    window.URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Hours</h1>
          <p className="text-muted-foreground">
            First in and last out per person per day, from card taps ({timeZone} time)
          </p>
        </div>
        <Button onClick={handleExport} disabled={rows.length === 0}>
          <Download className="mr-2 h-4 w-4" />
          Download CSV
        </Button>
      </div>

      {/* Filters */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Filters</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-2">
              <Label>Date Range</Label>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="hours-from" className="text-sm">From</Label>
                  <Input
                    id="hours-from"
                    type="date"
                    value={range.from}
                    max={range.to}
                    onChange={(e) => e.target.value && setRange((prev) => ({ ...prev, from: e.target.value }))}
                  />
                </div>
                <div>
                  <Label htmlFor="hours-to" className="text-sm">To</Label>
                  <Input
                    id="hours-to"
                    type="date"
                    value={range.to}
                    min={range.from}
                    onChange={(e) => e.target.value && setRange((prev) => ({ ...prev, to: e.target.value }))}
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-2 mt-2">
                <Button variant="outline" size="sm" onClick={() => {
                  const today = dateIn(timeZone, new Date())
                  setRange({ from: today, to: today })
                }}>
                  Today
                </Button>
                <Button variant="outline" size="sm" onClick={() => setRange(lastSevenDays(timeZone))}>
                  Last 7 days
                </Button>
              </div>
            </div>

            {branches.length > 1 && (
              <div className="space-y-2">
                <Label>Branch</Label>
                <Select value={branchFilter} onValueChange={setBranchFilter}>
                  <SelectTrigger>
                    <SelectValue placeholder="All branches" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Branches</SelectItem>
                    {branches.map((branch) => (
                      <SelectItem key={branch.id} value={branch.id}>
                        {branch.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-2">
              <Label>Person</Label>
              <Select value={personFilter} onValueChange={setPersonFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="Everyone" />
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
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Hours Table */}
      <Card>
        <CardHeader>
          <CardTitle>Days</CardTitle>
          <CardDescription>
            {rows.length} {rows.length === 1 ? 'day' : 'days'} with taps. Taps alternate {tapLabel('IN')}, {tapLabel('OUT')} starting with {tapLabel('IN')}.
            {activities.length > 0 && ' Activity time is part of the total, not extra.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {range.from > range.to ? (
            <div className="text-center py-12">
              <p className="text-muted-foreground">&quot;From&quot; must be on or before &quot;To&quot;</p>
            </div>
          ) : isLoading ? (
            <div className="flex items-center justify-center h-64">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-gray-900"></div>
            </div>
          ) : isError ? (
            <div className="text-center py-12">
              <p className="text-destructive">{errorMessage}</p>
            </div>
          ) : rows.length === 0 ? (
            <div className="text-center py-12">
              <p className="text-muted-foreground">No taps found for the selected filters</p>
            </div>
          ) : (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8"></TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>First in</TableHead>
                    <TableHead>Last out</TableHead>
                    <TableHead>Total</TableHead>
                    {activities.map((a) => (
                      <TableHead key={a.id} className="text-muted-foreground">
                        {a.name}
                      </TableHead>
                    ))}
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => {
                    const key = rowKey(row)
                    const open = expanded.has(key)
                    return (
                      <Fragment key={key}>
                        <TableRow className="cursor-pointer" onClick={() => toggle(key)}>
                          <TableCell>
                            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          </TableCell>
                          <TableCell className="font-medium">{displayName(row)}</TableCell>
                          <TableCell>{formatDate(row.date)}</TableCell>
                          <TableCell>{formatTime(row.firstIn, timeZone)}</TableCell>
                          <TableCell>{formatTime(row.lastOut, timeZone)}</TableCell>
                          <TableCell>{formatDuration(row.totalSeconds)}</TableCell>
                          {activities.map((a) => {
                            const seconds = activitySeconds(row, a.id)
                            return (
                              <TableCell key={a.id} className="text-muted-foreground">
                                {seconds > 0 ? formatDuration(seconds) : '—'}
                              </TableCell>
                            )
                          })}
                          <TableCell>
                            <div className="flex flex-wrap gap-1">
                              {row.missingTapOut && <Badge variant="destructive">Missing tap out</Badge>}
                              {row.openActivity && <Badge variant="outline">Activity not ended</Badge>}
                              {row.edited && (
                                <Badge
                                  variant="secondary"
                                  className="cursor-pointer underline-offset-2 hover:underline"
                                  title="Show the edit history"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setHistoryRow(row)
                                  }}
                                >
                                  edited
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                        {open && (
                          <TableRow className="bg-muted/40 hover:bg-muted/40">
                            <TableCell></TableCell>
                            <TableCell colSpan={6 + activities.length}>
                              <DayDetails
                                row={row}
                                timeZone={timeZone}
                                tapLabel={tapLabel}
                                branchLabel={(id) => (branches.length > 1 ? branchName.get(id) ?? '' : '')}
                                canAddActivity={addableActivities.length > 0}
                                onEdit={(spec) => setEdit({ row, spec })}
                              />
                            </TableCell>
                          </TableRow>
                        )}
                      </Fragment>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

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

/** Small icon button for a correction (web-only edits). */
function EditButton({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button type="button" variant="ghost" size="icon" className="h-6 w-6" title={title} aria-label={title} onClick={onClick}>
      {children}
    </Button>
  )
}

/** The expanded day: taps and activity periods with their corrections, cancelled ones, and add shortcuts. */
function DayDetails({
  row,
  timeZone,
  tapLabel,
  branchLabel,
  canAddActivity,
  onEdit,
}: {
  row: HoursRow
  timeZone: string
  tapLabel: (direction: 'IN' | 'OUT') => string
  branchLabel: (branchId: string) => string
  canAddActivity: boolean
  onEdit: (spec: EditSpec) => void
}) {
  const time = (iso: string) => formatTime(iso, timeZone)
  const openPeriod = row.activityPeriods?.find((p) => p.end === null)
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {row.taps.map((tap, i) => {
          const label = `${tapLabel(tap.direction)} ${time(tap.at)}`
          return (
            <span key={`${tap.at}-${i}`} className="inline-flex items-center gap-0.5">
              <Badge
                variant={tap.direction === 'IN' ? 'secondary' : 'outline'}
                title={
                  tap.edited
                    ? tap.originalAt
                      ? `Edited. Really tapped at ${time(tap.originalAt)}`
                      : 'Added on the web'
                    : undefined
                }
              >
                {label}
                {tap.edited && ' ✎'}
                {branchLabel(tap.branchId) && ` · ${branchLabel(tap.branchId)}`}
              </Badge>
              {tap.ref && (
                <>
                  <EditButton
                    title={`Change the time of ${label}`}
                    onClick={() => onEdit({ type: 'change', title: `Change ${label}`, target: tap.ref!, at: tap.at })}
                  >
                    <Pencil className="h-3 w-3" />
                  </EditButton>
                  <EditButton
                    title={`Cancel ${label}`}
                    onClick={() => onEdit({ type: 'cancel', title: `Cancel ${label}`, targets: [tap.ref!], what: label })}
                  >
                    <X className="h-3 w-3" />
                  </EditButton>
                </>
              )}
            </span>
          )
        })}
      </div>
      {(row.activityPeriods?.length ?? 0) > 0 && (
        <div className="flex flex-wrap gap-2">
          {row.activityPeriods!.map((p, i) => {
            const label = `${p.name} ${time(p.start)}–${p.end ? time(p.end) : 'not ended'}`
            return (
              <span key={`${p.start}-${i}`} className="inline-flex items-center gap-0.5">
                <Badge variant="outline" className="border-dashed">
                  {p.name} {time(p.start)}–
                  {p.end ? `${time(p.end)} · ${formatDuration(p.seconds)}` : 'not ended'}
                  {p.edited && ' ✎'}
                </Badge>
                {p.startRef && (
                  <EditButton
                    title={`Change when ${p.name} started`}
                    onClick={() =>
                      onEdit({ type: 'change', title: `Change ${p.name} start`, target: p.startRef!, at: p.start })
                    }
                  >
                    <Pencil className="h-3 w-3" />
                  </EditButton>
                )}
                {p.endRef && p.end && (
                  <EditButton
                    title={`Change when ${p.name} ended`}
                    onClick={() => onEdit({ type: 'change', title: `Change ${p.name} end`, target: p.endRef!, at: p.end! })}
                  >
                    <Pencil className="h-3 w-3 rotate-90" />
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
                    <X className="h-3 w-3" />
                  </EditButton>
                )}
              </span>
            )
          })}
        </div>
      )}
      {(row.cancelled?.length ?? 0) > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">Cancelled:</span>
          {row.cancelled!.map((c) => {
            const what =
              c.kind === 'TAP'
                ? `Tap ${time(c.at)}`
                : `${c.activityName ?? 'Activity'} ${c.kind === 'ACTIVITY_START' ? 'start' : 'end'} ${time(c.at)}`
            return (
              <span key={c.ref} className="inline-flex items-center gap-0.5">
                <Badge variant="outline" className="line-through text-muted-foreground">
                  {what}
                </Badge>
                <EditButton
                  title={`Bring back ${what}`}
                  onClick={() => onEdit({ type: 'restore', title: `Bring back ${what}`, target: c.ref, at: c.at })}
                >
                  <RotateCcw className="h-3 w-3" />
                </EditButton>
              </span>
            )
          })}
        </div>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button
          type="button"
          size="sm"
          variant={row.missingTapOut ? 'default' : 'outline'}
          onClick={() => onEdit({ type: 'add-tap', title: row.missingTapOut ? 'Add the missing tap out' : 'Add a tap' })}
        >
          <Plus className="h-3 w-3" />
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
            <Plus className="h-3 w-3" />
            End {openPeriod.name}
          </Button>
        )}
        {canAddActivity && (
          <Button type="button" size="sm" variant="outline" onClick={() => onEdit({ type: 'add-activity', title: 'Add an activity' })}>
            <Plus className="h-3 w-3" />
            Add activity
          </Button>
        )}
        {row.edited && (
          <span className="self-center text-xs text-muted-foreground">
            Edited · {row.corrections?.length ?? 0} {(row.corrections?.length ?? 0) === 1 ? 'change' : 'changes'}
          </span>
        )}
      </div>
    </div>
  )
}
