'use client'

import { Fragment, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, Download } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { hoursApi, HoursRow } from '@/lib/api/hours'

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

  const timeZone = data?.timezone || DEFAULT_TIMEZONE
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
                            </div>
                          </TableCell>
                        </TableRow>
                        {open && (
                          <TableRow className="bg-muted/40 hover:bg-muted/40">
                            <TableCell></TableCell>
                            <TableCell colSpan={6 + activities.length}>
                              <div className="flex flex-wrap gap-2">
                                {row.taps.map((tap, i) => (
                                  <Badge key={`${tap.at}-${i}`} variant={tap.direction === 'IN' ? 'secondary' : 'outline'}>
                                    {tapLabel(tap.direction)} {formatTime(tap.at, timeZone)}
                                    {branches.length > 1 && ` · ${branchName.get(tap.branchId) ?? ''}`}
                                  </Badge>
                                ))}
                              </div>
                              {(row.activityPeriods?.length ?? 0) > 0 && (
                                <div className="flex flex-wrap gap-2 mt-2">
                                  {row.activityPeriods!.map((p, i) => (
                                    <Badge key={`${p.start}-${i}`} variant="outline" className="border-dashed">
                                      {p.name} {formatTime(p.start, timeZone)}–
                                      {p.end ? `${formatTime(p.end, timeZone)} · ${formatDuration(p.seconds)}` : 'not ended'}
                                    </Badge>
                                  ))}
                                </div>
                              )}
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
    </div>
  )
}
