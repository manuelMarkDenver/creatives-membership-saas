'use client'

import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { apiClient } from '@/lib/api/client'
import { Badge } from '@/components/ui/badge'
import type { PlaceConfig } from '@/lib/place-types'

/**
 * Dashboard widgets for places that track who is in (office, home, dorm...). All read
 * GET /admin/hours/dashboard, which is built from the Hours report (corrections included).
 */

interface Person {
  memberId: string
  name: string
  nickname: string | null
  isStaff?: boolean
}

export interface PresenceDashboard {
  timezone: string
  date: string
  weekFrom: string
  missingFrom: string
  labels: { in: string; out: string }
  inNow: (Person & { since: string; activity: { name: string; since: string } | null })[]
  today: (Person & { firstIn: string | null; lastOut: string | null; totalSeconds: number; isIn: boolean })[]
  week: (Person & { totalSeconds: number; days: number })[]
  missingTapOuts: (Person & { date: string })[]
}

export function usePresenceDashboard(enabled: boolean) {
  return useQuery({
    queryKey: ['hours', 'dashboard'],
    queryFn: async (): Promise<PresenceDashboard> => (await apiClient.get('/admin/hours/dashboard')).data,
    enabled,
    refetchInterval: 60 * 1000,
  })
}

const TZ = 'Asia/Manila'
const time = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat('en-PH', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) : '—'
const day = (date: string) =>
  new Intl.DateTimeFormat('en-PH', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(
    new Date(`${date}T12:00:00Z`),
  )
const duration = (seconds: number) => {
  const minutes = Math.round(seconds / 60)
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
}
const nameOf = (p: Person) => `${p.nickname ? `${p.name} (${p.nickname})` : p.name}${p.isStaff ? ', staff' : ''}`
/** "3 students, 1 staff". */
const countOf = (rows: Person[], place: PlaceConfig) => {
  const staff = rows.filter((p) => p.isStaff).length
  const own = rows.length - staff
  const { person, people } = place.words
  return `${own} ${(own === 1 ? person : people).toLowerCase()}${staff ? `, ${staff} staff` : ''}`
}

interface WidgetProps {
  data: PresenceDashboard | undefined
  isLoading: boolean
  isError: boolean
  place: PlaceConfig
}

function Shell(props: {
  title: string
  description?: React.ReactNode
  children: React.ReactNode
  isLoading: boolean
  isError: boolean
  empty: string | null
}) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">{props.title}</h2>
        {props.description && <p className="text-sm text-muted-foreground">{props.description}</p>}
      </div>
      {props.isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : props.isError ? (
        <p className="text-destructive">Could not load this. Refresh the page to try again.</p>
      ) : props.empty ? (
        <p className="text-muted-foreground">{props.empty}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card px-4 py-1">{props.children}</div>
      )}
    </section>
  )
}

/** Who is in right now, and what they are doing (their open activity). */
export function InNowWidget({ data, isLoading, isError, place }: WidgetProps) {
  const rows = data?.inNow ?? []
  const inWord = data?.labels.in ?? place.words.in
  return (
    <Shell
      title={`${inWord} now`}
      description={isLoading || isError ? undefined : countOf(rows, place)}
      isLoading={isLoading}
      isError={isError}
      empty={rows.length ? null : `Nobody is ${inWord.toLowerCase()} right now.`}
    >
      <ul className="divide-y">
        {rows.map((p) => (
          <li key={p.memberId} className="flex items-center justify-between gap-3 py-2.5">
            <span className="font-medium">{nameOf(p)}</span>
            <span className="flex flex-wrap items-center justify-end gap-2 text-sm text-muted-foreground">
              {p.activity && (
                <Badge variant="secondary">
                  {p.activity.name} since {time(p.activity.since)}
                </Badge>
              )}
              since {time(p.since)}
            </span>
          </li>
        ))}
      </ul>
    </Shell>
  )
}

/** Today's first in and last out per person. */
export function TodayWidget({ data, isLoading, isError, place }: WidgetProps) {
  const rows = data?.today ?? []
  const inWord = data?.labels.in ?? place.words.in
  const outWord = data?.labels.out ?? place.words.out
  return (
    <Shell
      title="Today"
      description={data ? day(data.date) : undefined}
      isLoading={isLoading}
      isError={isError}
      empty={rows.length ? null : 'No taps yet today.'}
    >
      <table className="w-full text-sm">
        <thead className="text-left text-muted-foreground">
          <tr>
            <th className="py-1 font-medium">Name</th>
            <th className="py-1 font-medium">First {inWord.toLowerCase()}</th>
            <th className="py-1 font-medium">Last {outWord.toLowerCase()}</th>
            <th className="py-1 text-right font-medium">Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.memberId} className="border-t">
              <td className="py-2.5 pr-3">{nameOf(p)}</td>
              <td className="py-2.5 pr-3">{time(p.firstIn)}</td>
              <td className="py-2.5 pr-3">{p.isIn ? <Badge variant="outline">{inWord}</Badge> : time(p.lastOut)}</td>
              <td className="py-2.5 pr-3 text-right">{duration(p.totalSeconds)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Shell>
  )
}

/** Hours per person this week (Monday to today, closed stints only). */
export function WeekHoursWidget({ data, isLoading, isError }: WidgetProps) {
  const rows = data?.week ?? []
  return (
    <Shell
      title="This week's hours"
      description={data ? `${day(data.weekFrom)} to today` : undefined}
      isLoading={isLoading}
      isError={isError}
      empty={rows.length ? null : 'No hours this week yet.'}
    >
      <ul className="divide-y">
        {rows.map((p) => (
          <li key={p.memberId} className="flex items-center justify-between gap-3 py-2.5">
            <span className="font-medium">{nameOf(p)}</span>
            <span className="shrink-0 text-sm text-muted-foreground">
              {duration(p.totalSeconds)} · {p.days} {p.days === 1 ? 'day' : 'days'}
            </span>
          </li>
        ))}
      </ul>
    </Shell>
  )
}

/** Earlier days that end on an IN, with a link to fix them on the Hours page. */
export function MissingTapOutsWidget({ data, isLoading, isError, place }: WidgetProps) {
  const rows = data?.missingTapOuts ?? []
  const outWord = (data?.labels.out ?? place.words.out).toLowerCase()
  return (
    <Shell
      title={`Missing tap ${outWord}s`}
      description="Last 7 days, not counting today"
      isLoading={isLoading}
      isError={isError}
      empty={rows.length ? null : `Every day has its tap ${outWord}.`}
    >
      <ul className="divide-y">
        {rows.map((p) => (
          <li key={`${p.memberId}|${p.date}`} className="flex items-center justify-between gap-3 py-2.5">
            <span className="font-medium">{nameOf(p)}</span>
            <span className="shrink-0 text-sm text-muted-foreground">{day(p.date)}</span>
          </li>
        ))}
      </ul>
      <Link href="/hours" className="inline-flex min-h-11 items-center font-semibold text-primary underline">
        Fix them on the Hours page
      </Link>
    </Shell>
  )
}

export const PRESENCE_WIDGETS = {
  'in-now': InNowWidget,
  today: TodayWidget,
  'week-hours': WeekHoursWidget,
  'missing-tap-outs': MissingTapOutsWidget,
} as const
