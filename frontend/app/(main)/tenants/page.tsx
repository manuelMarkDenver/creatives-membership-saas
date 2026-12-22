'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Eye, LogIn, MoreVertical, Pencil, Plus, Receipt } from 'lucide-react'
import { SuperOnly } from '@/components/admin/super-only'
import { BillingPill } from '@/components/billing/billing-pill'
import { PaymentProblems } from '@/components/billing/payment-problems'
import { PageHeader } from '@/components/layout/page-header'
import { AddPlaceDialog } from '@/components/places/add-place-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { useBillingList } from '@/lib/hooks/use-billing'
import { useTenants } from '@/lib/hooks/use-tenants'
import { useViewAsOwner } from '@/lib/hooks/use-view-as'
import { useTenantContext } from '@/lib/providers/tenant-context'
import { manilaDate } from '@/lib/utils/manila-day'
import type { Tenant } from '@/types'

export default function PlacesPage() {
  return (
    <SuperOnly>
      <Places />
    </SuperOnly>
  )
}

function Places() {
  const router = useRouter()
  const { setCurrentTenant } = useTenantContext()
  const { data, isLoading, isError } = useTenants()
  const { data: billing } = useBillingList()
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const viewAs = useViewAsOwner()

  const places = (data ?? []) as Tenant[]
  const typed = search.trim().toLowerCase()
  const shown = places.filter((p) => `${p.name} ${p.placeConfig?.label ?? ''}`.toLowerCase().includes(typed))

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
      <Input
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search name or kind"
        aria-label="Search"
      />

      {isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <p className="text-destructive">Could not load the places. Refresh the page to try again.</p>
      ) : shown.length === 0 ? (
        <p className="text-muted-foreground">{typed ? 'No place matches.' : 'No places yet.'}</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {shown.map((place) => {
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
      {adding && <AddPlaceDialog onClose={() => setAdding(false)} />}
    </div>
  )
}
