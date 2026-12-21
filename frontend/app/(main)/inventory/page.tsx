'use client'

import { useState } from 'react'
import { UseQueryResult } from '@tanstack/react-query'
import { PageHeader } from '@/components/layout/page-header'
import { branchList } from '@/components/staff/branch-picker'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Pager } from '@/components/ui/pager'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useBranchesByTenant } from '@/lib/hooks/use-branches'
import { useProfile } from '@/lib/hooks/use-gym-users'
import {
  CardList,
  CardQuery,
  useAssignedInventory,
  useAvailableInventory,
  useDailyCards,
  useInventorySummary,
} from '@/lib/hooks/use-inventory'
import { usePlaceConfig } from '@/lib/place-types'
import { manilaDate } from '@/lib/utils/manila-day'

const ALL = 'all'
const PAGE_SIZE = 25

/** Only the end of a card's number is shown, so nobody can copy it off the screen. */
const cardEnd = (uid: string) => `•••• ${uid.slice(-4)}`

export default function CardsPage() {
  const { data: profile } = useProfile()
  const { config: place } = usePlaceConfig()
  const canOpen = profile?.role === 'OWNER' || profile?.role === 'MANAGER'
  const branchQuery = useBranchesByTenant(canOpen ? profile?.tenantId ?? '' : '')
  const branches = branchList(branchQuery.data)
  const [picked, setPicked] = useState('')

  // Starts at the main branch.
  const branch = picked || branches.find((b) => b.isMainBranch)?.id || branches[0]?.id || ALL
  const branchId = branch === ALL ? undefined : branch
  const ready = canOpen && !branchQuery.isLoading
  const summary = useInventorySummary({ branchId, enabled: ready })

  if (!profile) return <p className="text-muted-foreground">Loading...</p>
  if (!canOpen) return <p className="text-muted-foreground">Only owners and managers can open cards.</p>

  const people = place.words.people
  const totals = summary.data?.totals
  const count = (n?: number) => (n === undefined ? '' : ` (${n})`)
  const showWalkIns = place.features.walkIns || (totals?.dailyCards ?? 0) > 0
  const allBranches = branch === ALL && branches.length > 1

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Cards" about="Who has a card, and which ones are left to give out." />

      {branches.length > 1 && (
        <Select value={branch} onValueChange={setPicked}>
          <SelectTrigger className="sm:w-72" aria-label="Branch">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All branches</SelectItem>
            {branches.map((b) => (
              <SelectItem key={b.id} value={b.id}>
                {b.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      {summary.isError && (
        <p className="text-destructive">Could not load the card counts. Refresh the page to try again.</p>
      )}

      {ready && (
        <Tabs defaultValue="assigned" className="gap-4">
          <TabsList className="w-full sm:w-auto">
            <TabsTrigger value="assigned">In use{count(totals?.assignedToMembers)}</TabsTrigger>
            <TabsTrigger value="available">Left{count(totals?.available)}</TabsTrigger>
            {showWalkIns && <TabsTrigger value="daily">Walk-in{count(totals?.dailyCards)}</TabsTrigger>}
          </TabsList>
          {/* A new branch starts each list at its first page. */}
          <TabsContent value="assigned">
            <InUse key={branch} branchId={branchId} showBranch={allBranches} people={people} />
          </TabsContent>
          <TabsContent value="available">
            <Left key={branch} branchId={branchId} showBranch={allBranches} />
          </TabsContent>
          <TabsContent value="daily">
            <WalkIn key={branch} branchId={branchId} showBranch={allBranches} />
          </TabsContent>
        </Tabs>
      )}

      {totals && totals.total > 0 && (
        <p className="text-sm text-muted-foreground">
          {totals.total} {totals.total === 1 ? 'card' : 'cards'} bought
          {totals.disabled > 0 && `, ${totals.disabled} turned off`}.
        </p>
      )}

      {allBranches && summary.data && (
        <section>
          <h2 className="mb-2 font-semibold">By branch</h2>
          <ul className="divide-y rounded-xl border bg-card">
            {summary.data.branches.map((b) => (
              <li key={b.branchId} className="px-4 py-3">
                <p className="break-words font-semibold">{b.branchName}</p>
                <p className="text-sm text-muted-foreground">
                  {[
                    `${b.assignedToMembers} in use`,
                    `${b.available} left`,
                    showWalkIns && `${b.dailyCards} walk-in`,
                    b.disabled > 0 && `${b.disabled} turned off`,
                    `${b.total} bought`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

interface ListProps {
  branchId?: string
  showBranch: boolean
}

/** Search box, rows and pages: the same for every list of cards. */
function CardRows<T>(props: {
  search: string
  empty: string
  useList: (query: CardQuery) => UseQueryResult<CardList<T>>
  branchId?: string
  row: (card: T) => { title: React.ReactNode; about: (string | false | null | undefined)[]; card?: string; off?: boolean }
}) {
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const { data, isLoading, isError } = props.useList({ branchId: props.branchId, q: q.trim(), page, pageSize: PAGE_SIZE })
  const cards = data?.items ?? []

  return (
    <div className="space-y-4">
      <Input
        value={q}
        onChange={(e) => {
          setQ(e.target.value)
          setPage(1)
        }}
        placeholder={props.search}
        aria-label={props.search}
      />
      {isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <p className="text-destructive">Could not load the cards. Refresh the page to try again.</p>
      ) : cards.length === 0 ? (
        <p className="text-muted-foreground">{q.trim() ? 'No card matches.' : props.empty}</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {cards.map((card, i) => {
            const { title, about, card: number, off } = props.row(card)
            const line = about.filter(Boolean).join(' · ')
            return (
              <li key={i} className="flex min-h-14 items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 break-words font-semibold">
                    {title}
                    {off && <Badge variant="secondary">Turned off</Badge>}
                  </p>
                  {line && <p className="break-words text-sm text-muted-foreground">{line}</p>}
                </div>
                {number && <span className="shrink-0 font-mono text-sm">{number}</span>}
              </li>
            )
          })}
        </ul>
      )}
      <Pager page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onChange={setPage} />
    </div>
  )
}

function InUse({ branchId, showBranch, people }: ListProps & { people: string }) {
  return (
    <CardRows
      search="Search name, email or card number"
      empty={`No cards given out yet. Give one from ${people}.`}
      useList={useAssignedInventory}
      branchId={branchId}
      row={(card) => ({
        title: card.memberName || 'No name',
        about: [card.memberEmail, showBranch && card.branchName],
        card: cardEnd(card.uid),
        off: !card.active || card.inventory?.status === 'DISABLED',
      })}
    />
  )
}

function Left({ branchId, showBranch }: ListProps) {
  return (
    <CardRows
      search="Search card number"
      empty="No cards left. Ask Tap1k for more."
      useList={useAvailableInventory}
      branchId={branchId}
      row={(card) => ({
        title: <span className="font-mono">{cardEnd(card.uid)}</span>,
        about: [
          showBranch && card.branchName,
          `Added ${manilaDate(card.createdAt)}`,
          card.batchId && `Batch ${card.batchId}`,
        ],
      })}
    />
  )
}

function WalkIn({ branchId, showBranch }: ListProps) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Cards for people who pay per visit. Write the last 4 characters on each card so you can tell them apart.
      </p>
      <CardRows
        search="Search card number"
        empty="No walk-in cards here."
        useList={useDailyCards}
        branchId={branchId}
        row={(card) => ({
          title: <span className="font-mono">{card.uidLast4}</span>,
          about: [showBranch && card.branchName, `Added ${manilaDate(card.createdAt)}`],
          off: !card.active,
        })}
      />
    </div>
  )
}
