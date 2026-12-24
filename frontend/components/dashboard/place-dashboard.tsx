'use client'

import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { GymWidgets } from '@/components/dashboard/gym-widgets'
import { PRESENCE_WIDGETS, usePresenceDashboard } from '@/components/dashboard/presence-widgets'
import { DeviceNotices } from '@/components/dashboard/device-notices'
import { PageHeader } from '@/components/layout/page-header'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { standingOf, usePeople } from '@/lib/hooks/use-people'
import { usePlaceConfig, type DashboardWidgetKey } from '@/lib/place-types'

const isPresence = (w: DashboardWidgetKey): w is keyof typeof PRESENCE_WIDGETS => w in PRESENCE_WIDGETS

/** Splits the widget list into runs: money widgets go together (shared filters), others one by one. */
function runs(widgets: DashboardWidgetKey[]): DashboardWidgetKey[][] {
  const out: DashboardWidgetKey[][] = []
  for (const w of widgets) {
    const last = out[out.length - 1]
    if (!isPresence(w) && last && !isPresence(last[0])) last.push(w)
    else out.push([w])
  }
  return out
}

/** The first page: what needs doing, then the place type's own widgets for owners and managers. */
export function PlaceDashboard() {
  const { data: profile } = useProfile()
  const { config: place, isLoaded, tenantId } = usePlaceConfig()
  const role = profile?.role as string
  // The money widgets are the owner's; staff don't see who is in.
  const widgets =
    role === 'OWNER' ? place.dashboard : role === 'MANAGER' ? place.dashboard.filter(isPresence) : []
  const presence = usePresenceDashboard(isLoaded && widgets.some(isPresence))

  if (!isLoaded) return <p className="text-muted-foreground">Loading...</p>

  return (
    <div className="max-w-3xl space-y-8">
      <PageHeader title={`Hello${profile?.firstName ? `, ${profile.firstName}` : ''}`} />
      {['OWNER', 'MANAGER'].includes(role) && <DeviceNotices tenantId={tenantId ?? ''} />}
      {['OWNER', 'MANAGER', 'STAFF'].includes(role) && <ToDo />}
      {runs(widgets).map((run) => {
        const first = run[0]
        if (!isPresence(first)) return <GymWidgets key="money" widgets={run} place={place} tenantId={tenantId ?? ''} />
        const Widget = PRESENCE_WIDGETS[first]
        return <Widget key={first} data={presence.data} isLoading={presence.isLoading} isError={presence.isError} place={place} />
      })}
    </div>
  )
}

/** People who need something, each line opening the list already filtered. */
function ToDo() {
  const { config } = usePlaceConfig()
  const { people, isLoading, isError } = usePeople()
  const expires = config.features.expiry
  const standings = people.map((p) => standingOf(p, expires)).filter((s) => !s.deleted)
  const lines = [
    ...(expires
      ? [
          { status: 'ending', label: 'Ending soon', count: standings.filter((s) => s.pass === 'ending').length },
          { status: 'expired', label: 'Expired', count: standings.filter((s) => s.pass === 'expired').length },
          { status: 'none', label: 'No plan', count: standings.filter((s) => s.pass === 'none').length },
        ]
      : []),
    { status: 'no-card', label: 'No card', count: standings.filter((s) => s.card !== 'active').length },
  ].filter((l) => l.count > 0)
  const word = (n: number) => (n === 1 ? config.words.person : config.words.people).toLowerCase()

  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Needs a look</h2>
      {isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <p className="text-destructive">Could not load this. Refresh the page to try again.</p>
      ) : lines.length === 0 ? (
        <p className="text-muted-foreground">
          {people.length === 0 ? (
            <>
              No {config.words.people.toLowerCase()} yet.{' '}
              <Link href="/members" className="font-semibold text-primary underline">
                Go to {config.words.people}
              </Link>
            </>
          ) : (
            'Nothing right now.'
          )}
        </p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {lines.map((l) => (
            <li key={l.status}>
              <Link href={`/members?status=${l.status}`} className="flex min-h-12 items-center gap-3 px-4 py-2 hover:bg-accent/50">
                <span className="flex-1 font-semibold">{l.label}</span>
                <span className="text-amber-700 dark:text-amber-400">
                  {l.count} {word(l.count)}
                </span>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
