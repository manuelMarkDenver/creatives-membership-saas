'use client'

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { hoursApi, HoursRow } from '@/lib/api/hours'
import { activitiesApi } from '@/lib/api/activities'
import { usePlaceConfig } from '@/lib/place-types'
import { ByPerson } from './by-person'
import { CorrectionDialog, EditSpec, HistoryDialog } from './corrections'
import { DayRow } from './day'
import { activitySeconds, dateIn, DEFAULT_TIMEZONE, displayName, formatDate, formatDuration, formatTime, lastSevenDays } from './format'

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
  const [view, setView] = useState<'person' | 'day'>('person')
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
        row.atWork ? 'in now' : row.missingTapOut ? 'yes' : 'no',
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
  const dayProps = (row: HoursRow) => ({
    row,
    open: expanded.has(rowKey(row)),
    onToggle: () => toggle(rowKey(row)),
    activities,
    timeZone,
    tapLabel,
    branchLabel: (id: string) => (branches.length > 1 ? branchName.get(id) ?? '' : ''),
    canAddActivity: addableActivities.length > 0,
    onEdit: (spec: EditSpec) => setEdit({ row, spec }),
    onHistory: () => setHistoryRow(row),
  })

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Hours"
        about="From card taps. Open a person, then a day, to see the taps or fix one."
        action={
          <Button variant="outline" onClick={handleExport} disabled={rows.length === 0}>
            <Download />
            Download CSV
          </Button>
        }
      />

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
            ? 'No staff yet. Add them on the people page, under Staff.'
            : 'No taps on these days.'}
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {view === 'day' && personFilter !== 'all' && (
              <>
                <span className="font-semibold text-foreground">{formatDuration(totalSeconds)}</span> in {rows.length}{' '}
                {rows.length === 1 ? 'day' : 'days'}.{' '}
              </>
            )}
            Times are {timeZone} time.
            {activities.length > 0 && ' Activity time is part of the total, not extra.'}
          </p>
          {view === 'person' && <ByPerson rows={rows} dayProps={dayProps} />}
          {view === 'day' && days.map((day) => (
            <section key={day.date} aria-label={formatDate(day.date)}>
              <h2 className="mb-2 text-sm font-semibold text-muted-foreground">{formatDate(day.date)}</h2>
              <ul className="divide-y rounded-xl border bg-card">
                {day.rows.map((row) => (
                  <DayRow key={rowKey(row)} title={displayName(row)} {...dayProps(row)} />
                ))}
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
