'use client'

import Link from 'next/link'
import { AwayDevices } from '@/components/admin/away-devices'
import { BillingPill } from '@/components/billing/billing-pill'
import { PlaceDashboard } from '@/components/dashboard/place-dashboard'
import { PageHeader } from '@/components/layout/page-header'
import { useBillingList } from '@/lib/hooks/use-billing'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { useSystemStats, useTenants } from '@/lib/hooks/use-tenants'
import { pesos } from '@/lib/utils/billing-format'
import { manilaDate, manilaDaysUntil } from '@/lib/utils/manila-day'
import type { Tenant } from '@/types'

const SOON = 7

export default function DashboardPage() {
  const { data: profile } = useProfile()
  if (!profile) return <p className="text-muted-foreground">Loading...</p>
  return (profile.role as string) === 'SUPER_ADMIN' ? <AllPlaces /> : <PlaceDashboard />
}

/** Super admin: every place in figures, then the ones whose billing needs a look. */
function AllPlaces() {
  const stats = useSystemStats()
  const tenants = useTenants()
  const list = useBillingList()
  const places = (tenants.data ?? []) as Tenant[]
  const billing = list.data

  // A figure that didn't load shows a dash, never zero
  const figures = [
    { name: 'Places', value: stats.data?.overview.totalTenants },
    { name: 'Branches', value: stats.data?.overview.totalBranches },
    { name: 'Paying', value: billing?.filter((b) => !b.complimentary && !b.onTrial).length },
    { name: 'On a trial', value: billing?.filter((b) => !b.complimentary && b.onTrial).length },
    { name: 'To collect', value: billing && pesos(billing.reduce((sum, b) => sum + (b.unpaid ?? 0), 0)) },
    { name: 'People and logins', value: stats.data?.overview.totalUsers },
  ]
  const ofPlace = (id: string) => billing?.find((b) => b.tenantId === id)
  const toLookAt = places.filter((p) => {
    const b = ofPlace(p.id)
    return b && !b.complimentary && (b.unpaid !== null || b.state === 'grace' || b.state === 'ended' || manilaDaysUntil(b.lastDay) <= SOON)
  })
  const newest = [...places].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5)

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Overview" about="All places together." />
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-3">
        {figures.map((f) => (
          <div key={f.name} className="bg-card px-4 py-3">
            <dt className="text-sm text-muted-foreground">{f.name}</dt>
            <dd className="text-2xl font-bold tabular-nums">{f.value ?? '–'}</dd>
          </div>
        ))}
      </dl>
      <AwayDevices />
      {(tenants.isError || list.isError || stats.isError) && (
        <p className="text-destructive">Some of this could not load. Refresh the page to try again.</p>
      )}
      {!tenants.isLoading && !tenants.isError && (
        <>
          {billing && (
            <PlaceList
              title="Billing to look at"
              empty="Nothing due in the next 7 days."
              places={toLookAt}
              href={(p) => `/billing?tenantId=${p.id}`}
              about={(p) => <BillingPill row={ofPlace(p.id)} />}
            />
          )}
          <PlaceList
            title="Newest places"
            empty="No places yet."
            places={newest}
            href={(p) => `/tenants/${p.id}`}
            about={(p) => (
              <span className="text-sm text-muted-foreground">
                {p.placeConfig?.label} · Since {manilaDate(p.createdAt)}
              </span>
            )}
          />
        </>
      )}
    </div>
  )
}

function PlaceList(props: {
  title: string
  empty: string
  places: Tenant[]
  href: (place: Tenant) => string
  about: (place: Tenant) => React.ReactNode
}) {
  return (
    <section>
      <h2 className="mb-2 font-semibold">{props.title}</h2>
      {props.places.length === 0 ? (
        <p className="text-muted-foreground">{props.empty}</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {props.places.map((place) => (
            <li key={place.id}>
              <Link href={props.href(place)} className="block space-y-1 px-4 py-3 hover:bg-muted">
                <span className="block break-words font-semibold">{place.name}</span>
                {props.about(place)}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
