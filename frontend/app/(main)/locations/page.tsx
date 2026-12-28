'use client'

import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { MoreVertical, Pencil, Plus, Trash2 } from 'lucide-react'
import { BranchDialog, branchError, DeleteBranchDialog, useRefreshBranches } from '@/components/branches/branch-dialogs'
import { PageHeader } from '@/components/layout/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { branchesApi } from '@/lib/api'
import { useBranchPerformance, useRevenueMetrics, type TimePeriod } from '@/lib/hooks/use-analytics'
import { useBilling } from '@/lib/hooks/use-billing'
import { useBranchesByTenant, useBranchesSystemWide } from '@/lib/hooks/use-branches'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { hasOneBranch, usePlaceConfig } from '@/lib/place-types'
import { peso } from '@/lib/utils/peso'
import type { Branch } from '@/types'

type BranchRow = Omit<Branch, '_count' | 'tenant'> & {
  _count?: { gymUserBranches?: number; activeMembers?: number; staff?: number }
  tenant?: { name: string }
}
const peopleIn = (b: BranchRow) => b._count?.gymUserBranches ?? b._count?.activeMembers ?? 0

const PERIODS: { value: TimePeriod; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'this_week', label: 'This week' },
  { value: 'this_month', label: 'This month' },
  { value: 'this_year', label: 'This year' },
]

export default function BranchesPage() {
  const { data: profile } = useProfile()
  const { tenantId, config } = usePlaceConfig()
  const role = profile?.role as string | undefined
  const isSuper = role === 'SUPER_ADMIN'
  const isOwner = role === 'OWNER'
  const everyPlace = isSuper && !tenantId
  const canAdd = (isOwner || isSuper) && !everyPlace
  const canEdit = (b: BranchRow) => canAdd || (role === 'MANAGER' && !b.isMainBranch)

  const one = useBranchesByTenant(everyPlace ? '' : tenantId ?? '', { includeDeleted: true })
  const every = useBranchesSystemWide(everyPlace, true)
  const { data, isLoading, isError } = everyPlace ? every : one
  const branches = (data ?? []) as unknown as BranchRow[]

  // What one more branch adds to the owner's price (free places pay nothing).
  const { data: billing } = useBilling(undefined, isOwner)
  const extraPrice = billing && !billing.complimentary ? billing.prices.extraBranchPrice : 0

  // What the place earns is for its owner only: the server refuses anyone else.
  const money = isOwner && config.features.revenue
  const [period, setPeriod] = useState<TimePeriod>('this_month')
  const revenue = useRevenueMetrics({ period }, money)
  const performance = useBranchPerformance({ period }, money)

  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('name')
  const [editing, setEditing] = useState<BranchRow | 'new' | null>(null)
  const [deleting, setDeleting] = useState<BranchRow | null>(null)
  const refresh = useRefreshBranches()
  const restore = useMutation({
    mutationFn: (b: BranchRow) => branchesApi.restore(b.id),
    onSuccess: (_, b) => toast.success(`${b.name} is back`),
    onError: (error) => toast.error(branchError(error, 'Could not bring the branch back')),
    onSettled: refresh,
  })

  if (!profile) return <p className="text-muted-foreground">Loading...</p>

  const earned = (b: BranchRow) =>
    revenue.isError || !revenue.data ? undefined : revenue.data.revenueByBranch?.find((r) => r.branchId === b.id)?.revenue ?? 0
  const growth = (b: BranchRow) => performance.data?.find((p) => p.branchId === b.id)
  const active = branches.filter((b) => b.isActive)
  const words = search.trim().toLowerCase()
  const rows = active
    .filter((b) => !words || `${b.name} ${b.address ?? ''} ${b.tenant?.name ?? ''}`.toLowerCase().includes(words))
    .sort((a, b) =>
      sort === 'money'
        ? (earned(b) ?? 0) - (earned(a) ?? 0)
        : sort === 'people'
          ? peopleIn(b) - peopleIn(a)
          : sort === 'growth'
            ? (growth(b)?.memberGrowthRate ?? 0) - (growth(a)?.memberGrowthRate ?? 0)
            : a.name.localeCompare(b.name),
    )
  const deleted = branches.filter((b) => !b.isActive)
  // A household has one branch (the server refuses more). One without any can still make or bring back one.
  const canAddMore = canAdd && !(hasOneBranch(config) && active.length > 0)
  const { person, people } = everyPlace ? { person: 'Person', people: 'People' } : config.words
  const many = active.length > 1

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader
        title="Branches"
        about={everyPlace ? 'Every branch of every place. Pick a place at the top to add or change one.' : undefined}
        back={isOwner ? { name: 'Settings', href: '/settings' } : undefined}
        action={
          canAddMore && (
            <Button onClick={() => setEditing('new')}>
              <Plus />
              Add branch
            </Button>
          )
        }
      />

      {many && (
        <div className="flex flex-wrap gap-2">
          {active.length > 5 && (
            <Input
              type="search"
              className="min-w-52 flex-1"
              placeholder="Name or address"
              aria-label="Search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          )}
          <Select value={sort} onValueChange={setSort}>
            <SelectTrigger aria-label="Order" className="max-sm:flex-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="name">By name</SelectItem>
              <SelectItem value="people">Most {people.toLowerCase()}</SelectItem>
              {money && <SelectItem value="money">Most money in</SelectItem>}
              {money && <SelectItem value="growth">Growing fastest</SelectItem>}
            </SelectContent>
          </Select>
          {money && (
            <Select value={period} onValueChange={(v) => setPeriod(v as TimePeriod)}>
              <SelectTrigger aria-label="Period" className="max-sm:flex-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PERIODS.map((p) => (
                  <SelectItem key={p.value} value={p.value}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      )}

      {isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <p className="text-destructive">Could not load the branches. Refresh the page to try again.</p>
      ) : rows.length === 0 ? (
        <p className="text-muted-foreground">{active.length === 0 ? 'No branches yet.' : 'Nothing matches.'}</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {rows.map((b) => {
            const figure = growth(b)
            const staff = b._count?.staff ?? 0
            return (
              <li key={b.id} className="flex items-start gap-2 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 break-words font-semibold">
                    {b.name}
                    {b.isMainBranch && many && <Badge variant="secondary">Main</Badge>}
                  </p>
                  {everyPlace && b.tenant && <p className="text-sm">{b.tenant.name}</p>}
                  <p className="break-words text-sm text-muted-foreground">
                    {[b.address, b.phoneNumber, b.email].filter(Boolean).join(' · ') || 'No address yet'}
                  </p>
                  <p className="mt-1 text-sm">
                    {peopleIn(b)} {(peopleIn(b) === 1 ? person : people).toLowerCase()}
                    {staff > 0 && ` · ${staff} staff`}
                    {!everyPlace && config.features.walkIns && b.dailyWalkInAmount !== undefined && ` · Walk-in ${peso(b.dailyWalkInAmount)}`}
                    {figure && figure.newMembersThisPeriod > 0 && ` · ${figure.newMembersThisPeriod} new`}
                  </p>
                </div>
                {money && (
                  <p className="shrink-0 text-right font-semibold tabular-nums">
                    {earned(b) === undefined ? '—' : peso(earned(b))}
                    {!many && (
                      <span className="block text-sm font-normal text-muted-foreground">
                        {PERIODS.find((p) => p.value === period)?.label.toLowerCase()}
                      </span>
                    )}
                  </p>
                )}
                {canEdit(b) && !everyPlace && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" className="-mr-2 -mt-2" aria-label={`More for ${b.name}`}>
                        <MoreVertical />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setEditing(b)}>
                        <Pencil />
                        Edit
                      </DropdownMenuItem>
                      {canAdd && many && (
                        <DropdownMenuItem className="text-destructive" onSelect={() => setDeleting(b)}>
                          <Trash2 />
                          Delete
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {canAddMore && deleted.length > 0 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-muted-foreground">
            Deleted ({deleted.length})
          </summary>
          <ul className="divide-y rounded-xl border bg-card">
            {deleted.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-2 px-4 py-2">
                <span className="min-w-0 break-words">{b.name}</span>
                <Button variant="outline" disabled={restore.isPending} onClick={() => restore.mutate(b)}>
                  Bring back
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {editing && tenantId && (
        <BranchDialog
          branch={editing === 'new' ? undefined : (editing as unknown as Branch)}
          tenantId={tenantId}
          extraPrice={extraPrice}
          onClose={() => setEditing(null)}
        />
      )}
      {deleting && (
        <DeleteBranchDialog
          branch={deleting as unknown as Branch}
          others={active.filter((b) => b.id !== deleting.id) as unknown as Branch[]}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  )
}
