'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { ChevronRight, Plus, Search } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { AddPersonDialog } from '@/components/members/add-person-dialog'
import MemberAvatar from '@/components/members/member-avatar'
import { branchList } from '@/components/staff/branch-picker'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Pager } from '@/components/ui/pager'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useBranchesByTenant } from '@/lib/hooks/use-branches'
import { usePendingAssignments } from '@/lib/hooks/use-pending-assignments'
import {
  employeeCode,
  lastSearch,
  LIST_PATH,
  listHref,
  nameOf,
  Standing,
  standingOf,
  toneClass,
  usePeople,
  usePeopleRights,
} from '@/lib/hooks/use-people'
import { usePlaceConfig } from '@/lib/place-types'
import { phoneHas } from '@/lib/utils/ph-phone'

const PAGE_SIZE = 25

/** `expiry` filters only make sense where passes run out. */
const FILTERS: { value: string; label: string; needs?: 'expiry' | 'passes'; fits: (s: Standing) => boolean }[] = [
  { value: 'all', label: 'Everyone', fits: (s) => !s.deleted },
  { value: 'active', label: 'Active', fits: (s) => !s.deleted && s.pass === 'active' },
  { value: 'ending', label: 'Ending soon', needs: 'expiry', fits: (s) => s.pass === 'ending' },
  { value: 'expired', label: 'Expired', needs: 'expiry', fits: (s) => s.pass === 'expired' },
  { value: 'cancelled', label: 'Cancelled', needs: 'passes', fits: (s) => s.pass === 'cancelled' },
  { value: 'frozen', label: 'Frozen', needs: 'passes', fits: (s) => s.pass === 'frozen' },
  { value: 'none', label: 'No plan', needs: 'expiry', fits: (s) => !s.deleted && s.pass === 'none' },
  { value: 'no-card', label: 'No card', fits: (s) => !s.deleted && s.card !== 'active' },
  { value: 'deleted', label: 'Deleted', fits: (s) => s.deleted },
]

/** One list of people: the place's own, or with `staff` those who work there. The address keeps the search and filters. */
export function PeopleList({ staff: onStaff = false }: { staff?: boolean }) {
  const router = useRouter()
  const params = useSearchParams()
  const list = onStaff ? 'staff' : 'members'
  const { config, tenantId } = usePlaceConfig()
  const { canManage } = usePeopleRights()
  const { people: members, staff, isLoading, isError } = usePeople()
  const { data: branchData } = useBranchesByTenant(tenantId ?? '', { includeDeleted: false })
  const { data: pending = [] } = usePendingAssignments()

  const [search, setSearch] = useState(params.get('q') ?? '')
  const [filter, setFilter] = useState(params.get('status') ?? 'all')
  const [branch, setBranch] = useState(params.get('branch') ?? 'all')
  const [page, setPage] = useState(Number(params.get('page')) || 1)
  const [adding, setAdding] = useState(false)
  const people = onStaff ? staff : members

  // Kept in the address, so going back lands on the same list.
  useEffect(() => {
    const p = new URLSearchParams()
    if (search) p.set('q', search)
    if (filter !== 'all') p.set('status', filter)
    if (branch !== 'all') p.set('branch', branch)
    if (page > 1) p.set('page', String(page))
    lastSearch[list] = p.size ? `?${p}` : ''
    window.history.replaceState(null, '', listHref(list))
  }, [list, search, filter, branch, page])

  const branches = branchList(branchData)
  // Each list shows its own. Someone in neither (another branch) stays with the place's own people.
  const waiting = pending.filter((w) => staff.some((p) => p.id === w.memberId) === onStaff)
  const { person, people: peopleWord } = onStaff ? { person: 'Staff', people: 'Staff' } : config.words
  const everyoneWorks = config.group === 'time-clock'
  const expires = config.features.expiry && !onStaff
  const filters = FILTERS.filter(
    (f) => !f.needs || (f.needs === 'expiry' ? expires : config.memberBilling === 'PASSES' && !onStaff),
  )
  const active = filters.find((f) => f.value === filter) ?? filters[0]

  const all = people
    .map((p) => ({ person: p, name: nameOf(p), standing: standingOf(p, expires) }))
    .filter(({ person: p }) => {
      const home = p.gymMemberProfile?.primaryBranchId
      return branch === 'all' || (branch === 'none' ? !home : home === branch)
    })
  const words = search.trim().toLowerCase()
  const rows = all
    .filter((r) => active.fits(r.standing))
    .filter(
      (r) =>
        !words ||
        `${r.name} ${r.person.email ?? ''} ${r.person.phoneNumber ?? ''} ${employeeCode(r.person, config)}`.toLowerCase().includes(words) ||
        phoneHas(r.person.phoneNumber, words),
    )
    .sort((a, b) => a.name.localeCompare(b.name))
  const lastPage = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const shown = Math.min(page, lastPage)
  const change = (set: (v: string) => void) => (v: string) => {
    set(v)
    setPage(1)
  }

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title={peopleWord}
        about={isLoading || isError ? undefined : `${people.filter((p) => !p.gymMemberProfile?.deletedAt).length} in all`}
        action={
          canManage && (!onStaff || config.features.staffHours) && (
            <Button onClick={() => setAdding(true)}>
              <Plus />
              Add {person.toLowerCase()}
            </Button>
          )
        }
      />

      {waiting.length > 0 && (
        <ul className="divide-y rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40">
          {waiting.map((w) => (
            <li key={w.gymId}>
              <Link href={`${LIST_PATH[list]}/${w.memberId}?card=1`} className="flex min-h-12 items-center justify-between gap-3 px-4 py-2">
                <span className="min-w-0 break-words">
                  {w.isExpired ? 'Time ran out for ' : 'Waiting for a card tap: '}
                  <strong>{w.memberName}</strong>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0" />
              </Link>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            className="pl-9"
            placeholder={everyoneWorks || onStaff ? 'Name, code, email or phone' : 'Name, email or phone'}
            aria-label="Search"
            value={search}
            onChange={(e) => change(setSearch)(e.target.value)}
          />
        </div>
        <Select value={active.value} onValueChange={change(setFilter)}>
          <SelectTrigger aria-label="Show" className="max-sm:flex-1">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {filters.map((f) => (
              <SelectItem key={f.value} value={f.value}>
                {f.label} ({all.filter((r) => f.fits(r.standing)).length})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {branches.length > 1 && (
          <Select value={branch} onValueChange={change(setBranch)}>
            <SelectTrigger aria-label="Branch" className="max-sm:flex-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All branches</SelectItem>
              {branches.map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name}
                </SelectItem>
              ))}
              <SelectItem value="none">No branch</SelectItem>
            </SelectContent>
          </Select>
        )}
      </div>

      {isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <p className="text-destructive">Could not load the list. Refresh the page to try again.</p>
      ) : rows.length === 0 ? (
        <p className="text-muted-foreground">
          {people.length > 0
            ? 'Nobody matches.'
            : onStaff
              ? 'No staff yet. Add the people who work here to track their hours.'
              : `No ${peopleWord.toLowerCase()} yet.`}
        </p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {rows.slice((shown - 1) * PAGE_SIZE, shown * PAGE_SIZE).map(({ person: p, name, standing }) => (
            <li key={p.id}>
              <Link href={`${LIST_PATH[list]}/${p.id}`} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-accent/50">
                <MemberAvatar photoUrl={p.photoUrl} avatar={p.gymMemberProfile?.avatar} firstName={p.firstName} lastName={p.lastName} />
                <span className="min-w-0 flex-1">
                  <span className="block break-words font-semibold">{name}</span>
                  <span className={`block text-sm ${toneClass[standing.tone]}`}>{standing.text}</span>
                </span>
                {branches.length > 1 && branch === 'all' && (
                  <span className="hidden text-sm text-muted-foreground sm:block">
                    {branches.find((b) => b.id === p.gymMemberProfile?.primaryBranchId)?.name ?? ''}
                  </span>
                )}
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Pager page={shown} pageSize={PAGE_SIZE} total={rows.length} onChange={setPage} />

      {adding && (
        <AddPersonDialog
          staff={onStaff}
          branches={branches}
          onClose={() => setAdding(false)}
          onAdded={(id) => router.push(`${LIST_PATH[list]}/${id}`)}
        />
      )}
    </div>
  )
}
