'use client'

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Eye, LogIn, MoreVertical, Pencil, Plus, Receipt } from 'lucide-react'
import { HolidayNotices } from '@/components/admin/holiday-notices'
import { RateNotices } from '@/components/admin/rate-notices'
import { SuperOnly } from '@/components/admin/super-only'
import { BillingPill } from '@/components/billing/billing-pill'
import { PaymentProblems } from '@/components/billing/payment-problems'
import { PageHeader } from '@/components/layout/page-header'
import { AddPlaceDialog } from '@/components/places/add-place-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Pager } from '@/components/ui/pager'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useBillingList } from '@/lib/hooks/use-billing'
import { usePlacesFeatures, type PlaceInShort } from '@/lib/hooks/use-place-features'
import { useTenants } from '@/lib/hooks/use-tenants'
import { useViewAsOwner } from '@/lib/hooks/use-view-as'
import { useTenantContext } from '@/lib/providers/tenant-context'
import { manilaDate } from '@/lib/utils/manila-day'
import type { Tenant } from '@/types'

const PAGE_SIZE = 25

export default function PlacesPage() {
  return (
    <SuperOnly>
      <Suspense>
        <Places />
      </Suspense>
    </SuperOnly>
  )
}

function Places() {
  const router = useRouter()
  const { setCurrentTenant } = useTenantContext()
  const { data, isLoading, isError } = useTenants()
  const { data: billing } = useBillingList()
  const params = useSearchParams()
  const [search, setSearch] = useState(params?.get('q') ?? '')
  const [show, setShow] = useState(params?.get('show') ?? 'all')
  const [page, setPage] = useState(Number(params?.get('page')) || 1)
  const [adding, setAdding] = useState(false)
  const features = usePlacesFeatures()
  const viewAs = useViewAsOwner()

  const places = (data ?? []) as Tenant[]
  const typed = search.trim().toLowerCase()
  const addOns = features.data?.addOns ?? []
  const inShort = new Map(features.data?.places.map((p) => [p.tenantId, p]))
  const filters = [
    { value: 'all', label: 'All places', fits: () => true },
    { value: 'add-on', label: 'Any add-on', fits: (p?: PlaceInShort) => !!p?.addOns.length },
    ...addOns.map((a) => ({ value: a.key, label: a.name, fits: (p?: PlaceInShort) => !!p?.addOns.includes(a.key) })),
    { value: 'changed', label: 'Changed features', fits: (p?: PlaceInShort) => !!p?.changed.length },
  ]
  // Until the features are here, or if they can't load, every place shows.
  const active = (features.data && filters.find((f) => f.value === show)) || filters[0]
  const shown = places.filter(
    (p) => active.fits(inShort.get(p.id)) && `${p.name} ${p.placeConfig?.label ?? ''}`.toLowerCase().includes(typed),
  )

  // Kept in the address, so going back lands on the same list.
  useEffect(() => {
    const p = new URLSearchParams()
    if (search) p.set('q', search)
    if (show !== 'all') p.set('show', show)
    if (page > 1) p.set('page', String(page))
    window.history.replaceState(null, '', p.size ? `/tenants?${p}` : '/tenants')
  }, [search, show, page])
  const onPage = Math.min(page, Math.max(1, Math.ceil(shown.length / PAGE_SIZE)))
  const change = (set: (v: string) => void) => (v: string) => {
    set(v)
    setPage(1)
  }

  const open = (place: Tenant) => {
    setCurrentTenant(place)
    router.push('/members')
  }

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Places"
        about="Everyone who uses Tap1k."
        action={
          <Button onClick={() => setAdding(true)}>
            <Plus />
            Add place
          </Button>
        }
      />
      <PaymentProblems />
      <RateNotices />
      <HolidayNotices />
      <div className="flex flex-wrap gap-2">
        <Input
          className="min-w-52 flex-1"
          value={search}
          onChange={(e) => change(setSearch)(e.target.value)}
          placeholder="Search name or kind"
          aria-label="Search"
        />
        <Select value={active.value} disabled={!features.data} onValueChange={change(setShow)}>
          <SelectTrigger aria-label="Show" className="max-sm:w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {filters.map((f) => (
              <SelectItem key={f.value} value={f.value}>
                {f.label} ({places.filter((p) => f.fits(inShort.get(p.id))).length})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {features.isError && (
        <p className="text-destructive">Could not load add-ons and features. Refresh the page to try again.</p>
      )}

      {isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <p className="text-destructive">Could not load the places. Refresh the page to try again.</p>
      ) : shown.length === 0 ? (
        <p className="text-muted-foreground">{places.length > 0 ? 'No place matches.' : 'No places yet.'}</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {shown.slice((onPage - 1) * PAGE_SIZE, onPage * PAGE_SIZE).map((place) => {
            const branches = place.branches?.length ?? 0
            return (
              <li key={place.id} className="flex items-center gap-2 pr-2">
                <Link href={`/tenants/${place.id}`} className="min-w-0 flex-1 px-4 py-3 hover:bg-muted">
                  <span className="flex flex-wrap items-center gap-2 break-words font-semibold">
                    {place.name}
                    {place.isDemo && <Badge variant="secondary">Demo</Badge>}
                  </span>
                  <span className="mb-1.5 block text-sm text-muted-foreground">
                    {place.placeConfig?.label} · {branches} {branches === 1 ? 'branch' : 'branches'} · Since{' '}
                    {manilaDate(place.createdAt)}
                  </span>
                  <BillingPill row={billing?.find((b) => b.tenantId === place.id)} />
                  <InShort place={inShort.get(place.id)} addOns={addOns} />
                </Link>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label={`More for ${place.name}`}>
                      <MoreVertical />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => open(place)}>
                      <LogIn />
                      Open {place.placeConfig?.words.people.toLowerCase() ?? 'people'}
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={viewAs.isPending} onSelect={() => viewAs.mutate(place)}>
                      <Eye />
                      View as owner
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => router.push(`/tenants/${place.id}`)}>
                      <Pencil />
                      Details
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => router.push(`/billing?tenantId=${place.id}`)}>
                      <Receipt />
                      Billing
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            )
          })}
        </ul>
      )}
      <Pager page={onPage} pageSize={PAGE_SIZE} total={shown.length} onChange={setPage} />
      {adding && <AddPlaceDialog onClose={() => setAdding(false)} />}
    </div>
  )
}

/** The add-ons a place has and the features changed by hand. Nothing when it has neither. */
function InShort({ place, addOns }: { place?: PlaceInShort; addOns: { key: string; name: string }[] }) {
  if (!place || (!place.addOns.length && !place.changed.length)) return null
  return (
    <span className="mt-1.5 block space-y-0.5 text-sm">
      {place.addOns.length > 0 && (
        <span className="block">
          <span className="text-muted-foreground">Add-ons: </span>
          {addOns.filter((a) => place.addOns.includes(a.key)).map((a) => a.name).join(', ')}
        </span>
      )}
      {place.changed.length > 0 && (
        <span className="block">
          <span className="text-muted-foreground">Changed: </span>
          {place.changed.map((f) => `${f.name} ${f.on ? 'on' : 'off'}`).join(', ')}
        </span>
      )}
    </span>
  )
}
