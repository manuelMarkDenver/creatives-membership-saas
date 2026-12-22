'use client'

import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { PageHeader } from '@/components/layout/page-header'
import { PeopleList } from '@/components/members/people-list'
import { Input } from '@/components/ui/input'
import { Pager } from '@/components/ui/pager'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { useSystemMemberStats } from '@/lib/hooks/use-stats'
import { usePlaceConfig } from '@/lib/place-types'

const PAGE_SIZE = 25

/** The place's own people. Who works there is on the Staff page (/team). */
export default function PeoplePage() {
  return (
    <Suspense fallback={<p className="text-muted-foreground">Loading...</p>}>
      <People />
    </Suspense>
  )
}

function People() {
  const { data: profile } = useProfile()
  const { tenantId } = usePlaceConfig()
  if (!profile) return <p className="text-muted-foreground">Loading...</p>
  if ((profile.role as string) === 'SUPER_ADMIN' && !tenantId) return <EveryPlace />
  return <MembersOf key={tenantId} />
}

function MembersOf() {
  const router = useRouter()
  const params = useSearchParams()
  // Where staff were before they had a page of their own
  const oldAddress = params.get('show') === 'staff'
  useEffect(() => {
    if (!oldAddress) return
    const rest = new URLSearchParams(params)
    rest.delete('show')
    router.replace(`/team${rest.size ? `?${rest}` : ''}`)
  }, [oldAddress, params, router])
  if (oldAddress) return <p className="text-muted-foreground">Loading...</p>
  return <PeopleList />
}

/** A super admin who hasn't picked a place: names only, to find where someone belongs. */
function EveryPlace() {
  const { data, isLoading, isError } = useSystemMemberStats({ enabled: true })
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const words = search.trim().toLowerCase()
  const rows = (data?.members ?? []).filter(
    (m) => !words || `${m.name} ${m.email ?? ''} ${m.tenant?.name ?? ''}`.toLowerCase().includes(words),
  )

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="People" about="Everyone at every place. Pick a place at the top to open or change someone." />
      <Input
        type="search"
        placeholder="Name, email or place"
        aria-label="Search"
        value={search}
        onChange={(e) => {
          setSearch(e.target.value)
          setPage(1)
        }}
      />
      {isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <p className="text-destructive">Could not load the list. Refresh the page to try again.</p>
      ) : rows.length === 0 ? (
        <p className="text-muted-foreground">Nobody matches.</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((m) => (
            <li key={m.id} className="px-4 py-2">
              <p className="break-words font-semibold">{m.name}</p>
              <p className="break-words text-sm text-muted-foreground">
                {[m.tenant?.name, ...m.branches.map((b) => b.name)].filter(Boolean).join(' · ') || 'No place'}
              </p>
            </li>
          ))}
        </ul>
      )}
      <Pager page={page} pageSize={PAGE_SIZE} total={rows.length} onChange={setPage} />
    </div>
  )
}
