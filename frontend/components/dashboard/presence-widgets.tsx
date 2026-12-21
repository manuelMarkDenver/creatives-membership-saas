'use client'

import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CalendarRange, Clock, DoorOpen } from 'lucide-react'
import { apiClient } from '@/lib/api/client'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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
const nameOf = (p: Person) => (p.nickname ? `${p.name} (${p.nickname})` : p.name)

interface WidgetProps {
  data: PresenceDashboard | undefined
  isLoading: boolean
  place: PlaceConfig
}

function Shell({
  icon: Icon,
  title,
  description,
  children,
  isLoading,
  empty,
}: {
  icon: React.ComponentType<{ className?: string }>
  title: string
  description?: React.ReactNode
  children: React.ReactNode
  isLoading: boolean
  empty: string | null
}) {
  return (
    <Card className="border-2 shadow-md">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Icon className="h-5 w-5 text-blue-500" />
          {title}
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="h-16 animate-pulse rounded bg-gray-100 dark:bg-gray-800" />
        ) : empty ? (
          <p className="text-sm text-muted-foreground">{empty}</p>
        ) : (
          children
        )}
      </CardContent>
    </Card>
  )
}

/** Who is in right now, and what they are doing (their open activity). */
export function InNowWidget({ data, isLoading, place }: WidgetProps) {
  const rows = data?.inNow ?? []
  const inWord = data?.labels.in ?? place.words.in
  return (
    <Shell
      icon={DoorOpen}
      title={`${inWord} now`}
      description={`${rows.length} ${rows.length === 1 ? place.words.person.toLowerCase() : place.words.people.toLowerCase()}`}
      isLoading={isLoading}
      empty={rows.length ? null : `Nobody is ${inWord.toLowerCase()} right now.`}
    >
      <ul className="divide-y">
        {rows.map((p) => (
          <li key={p.memberId} className="flex items-center justify-between py-2 text-sm">
            <span className="font-medium">{nameOf(p)}</span>
            <span className="flex items-center gap-2 text-muted-foreground">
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
export function TodayWidget({ data, isLoading, place }: WidgetProps) {
  const rows = data?.today ?? []
  const inWord = data?.labels.in ?? place.words.in
  const outWord = data?.labels.out ?? place.words.out
  return (
    <Shell
      icon={Clock}
      title="Today"
      description={data ? day(data.date) : undefined}
      isLoading={isLoading}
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
              <td className="py-1.5">{nameOf(p)}</td>
              <td className="py-1.5">{time(p.firstIn)}</td>
              <td className="py-1.5">{p.isIn ? <Badge variant="outline">{inWord}</Badge> : time(p.lastOut)}</td>
              <td className="py-1.5 text-right">{duration(p.totalSeconds)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Shell>
  )
}

/** Hours per person this week (Monday to today, closed stints only). */
export function WeekHoursWidget({ data, isLoading }: WidgetProps) {
  const rows = data?.week ?? []
  return (
    <Shell
      icon={CalendarRange}
      title="This week's hours"
      description={data ? `${day(data.weekFrom)} to today` : undefined}
      isLoading={isLoading}
      empty={rows.length ? null : 'No hours this week yet.'}
    >
      <ul className="divide-y">
        {rows.map((p) => (
          <li key={p.memberId} className="flex items-center justify-between py-2 text-sm">
            <span className="font-medium">{nameOf(p)}</span>
            <span className="text-muted-foreground">
              {duration(p.totalSeconds)} · {p.days} {p.days === 1 ? 'day' : 'days'}
            </span>
          </li>
        ))}
      </ul>
    </Shell>
  )
}

/** Earlier days that end on an IN, with a link to fix them on the Hours page. */
export function MissingTapOutsWidget({ data, isLoading, place }: WidgetProps) {
  const rows = data?.missingTapOuts ?? []
  const outWord = (data?.labels.out ?? place.words.out).toLowerCase()
  return (
    <Shell
      icon={AlertTriangle}
      title={`Missing tap ${outWord}s`}
      description="Last 7 days, not counting today"
      isLoading={isLoading}
      empty={rows.length ? null : `Every day has its tap ${outWord}.`}
    >
      <ul className="divide-y">
        {rows.map((p) => (
          <li key={`${p.memberId}|${p.date}`} className="flex items-center justify-between py-2 text-sm">
            <span className="font-medium">{nameOf(p)}</span>
            <span className="text-muted-foreground">{day(p.date)}</span>
          </li>
        ))}
      </ul>
      <Link href="/hours" className="mt-3 inline-block text-sm text-blue-600 underline hover:text-blue-800">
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
