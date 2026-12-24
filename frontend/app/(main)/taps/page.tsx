'use client'

import { useState } from 'react'
import Link from 'next/link'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Check, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Pager } from '@/components/ui/pager'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { tapsApi, type TapRow, type TapsShown } from '@/lib/api/taps'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { usePlaceConfig, type PlaceConfig } from '@/lib/place-types'
import { addDays, manilaDay, manilaTime } from '@/lib/utils/manila-day'
import { peso } from '@/lib/utils/peso'

/** Why the device said no, in the words of its own screen. */
const REFUSED: Record<string, string> = {
  DENY_EXPIRED: 'No active pass',
  DENY_UNKNOWN: 'Unknown card',
  DENY_DISABLED: 'Card turned off',
  DENY_WRONG_GYM: 'Other branch only',
  DENY_OFFLINE: 'Device was offline too long',
  DENY_STOPPED: "The place's plan had ended",
}
function whyRefused(tap: TapRow) {
  if (tap.reason === 'CARD_NOT_ASSIGNED') return 'Card nobody has'
  if (tap.reason === 'MEMBER_DISABLED') return 'Suspended'
  return REFUSED[tap.result ?? ''] ?? 'Refused'
}

const cardEnd = (tap: TapRow) => (tap.cardUid ? `Card ending ${tap.cardUid.slice(-4)}` : 'No card')

function whatHappened(tap: TapRow, words: PlaceConfig['words']) {
  switch (tap.kind) {
    case 'IN':
      return words.in
    case 'OUT':
    case 'WALK_OUT':
      return words.out
    case 'WALK_IN':
      return cardEnd(tap)
    case 'REFUSED':
      return whyRefused(tap)
    case 'ACTIVITY_START':
      return `${tap.activityName ?? 'Activity'} started`
    case 'ACTIVITY_END':
      return `${tap.activityName ?? 'Activity'} ended`
    default:
      return 'Let in'
  }
}

export default function TapsPage() {
  const { data: profile } = useProfile()
  const { tenantId, config, isLoaded } = usePlaceConfig()
  const role = profile?.role as string | undefined
  if (!role) return <p className="text-muted-foreground">Loading...</p>
  if (!['OWNER', 'MANAGER', 'SUPER_ADMIN'].includes(role)) {
    return <p className="text-muted-foreground">Only owners and managers can see this page.</p>
  }
  if (!tenantId) return <p className="text-muted-foreground">Pick a place first.</p>
  if (!isLoaded) return <p className="text-muted-foreground">Loading...</p>
  // The filters belong to one place, so they start over with another.
  return <Taps key={tenantId} tenantId={tenantId} place={config} />
}

function Taps({ tenantId, place }: { tenantId: string; place: PlaceConfig }) {
  /** null = today, also after midnight with the page still open. */
  const [picked, setPicked] = useState<string | null>(null)
  const [branch, setBranch] = useState('all')
  const [show, setShow] = useState<TapsShown>('all')
  const [page, setPage] = useState(1)

  const today = manilaDay()
  const date = picked ?? today
  const isToday = date === today
  const { data, isLoading, isError, isPlaceholderData, refetch } = useQuery({
    queryKey: ['taps', tenantId, date, branch, show, page],
    queryFn: () => tapsApi.day({ date, branchId: branch === 'all' ? undefined : branch, show, page }),
    placeholderData: keepPreviousData,
    staleTime: 0,
    refetchInterval: isToday ? 60_000 : false,
  })

  const change = <T,>(set: (v: T) => void) => (v: T) => {
    set(v)
    setPage(1)
  }
  const goTo = change((day: string) => setPicked(day >= today ? null : day))

  const branches = data?.branches ?? []
  const summary = isError ? undefined : data?.summary
  // Walk-ins of a place that has since switched them off still show on their day.
  const walkIns = place.features.walkIns || !!summary?.walkIns

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Taps" about="Every tap at the door, newest first. Taps made without internet show up later." />

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 max-sm:w-full">
          <Button variant="outline" size="icon" aria-label="Day before" onClick={() => goTo(addDays(date, -1))}>
            <ChevronLeft />
          </Button>
          <Input
            type="date"
            aria-label="Day"
            className="max-sm:flex-1 sm:w-44"
            value={date}
            max={today}
            onChange={(e) => e.target.value && goTo(e.target.value)}
          />
          <Button variant="outline" size="icon" aria-label="Day after" disabled={isToday} onClick={() => goTo(addDays(date, 1))}>
            <ChevronRight />
          </Button>
          {!isToday && (
            <Button variant="ghost" onClick={() => goTo(today)}>
              Today
            </Button>
          )}
        </div>
        <Select value={show} onValueChange={change((v: string) => setShow(v as TapsShown))}>
          <SelectTrigger aria-label="Show" className="max-sm:flex-1">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All taps</SelectItem>
            <SelectItem value="in">Came in</SelectItem>
            <SelectItem value="refused">Refused</SelectItem>
            {walkIns && <SelectItem value="walk-ins">Walk-ins</SelectItem>}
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
            </SelectContent>
          </Select>
        )}
      </div>

      <dl className={`grid gap-3 ${walkIns ? 'grid-cols-3' : 'grid-cols-2'}`}>
        <Figure label="Came in" value={summary?.cameIn.toLocaleString()} />
        <Figure label="Refused" value={summary?.refused.toLocaleString()} />
        {walkIns && <Figure label="Walk-in cash" value={summary && peso(summary.walkInCash)} />}
      </dl>

      {isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <div className="space-y-3">
          <p className="text-destructive">Could not load the taps.</p>
          <Button variant="outline" onClick={() => refetch()}>
            Try again
          </Button>
        </div>
      ) : !data?.taps.length ? (
        <p className="text-muted-foreground">
          {show !== 'all' ? 'Nothing like that on this day.' : isToday ? 'No taps yet today.' : 'No taps on this day.'}
        </p>
      ) : (
        <ul className={`divide-y rounded-xl border bg-card ${isPlaceholderData ? 'opacity-60' : ''}`}>
          {data.taps.map((tap) => (
            <Tap key={tap.id} tap={tap} place={place} branch={branches.length > 1 ? branches.find((b) => b.id === tap.branchId)?.name : undefined} />
          ))}
        </ul>
      )}
      {!isError && <Pager page={page} pageSize={data?.pageSize ?? 50} total={data?.total ?? 0} onChange={setPage} />}
    </div>
  )
}

function Tap({ tap, place, branch }: { tap: TapRow; place: PlaceConfig; branch?: string }) {
  const refused = tap.kind === 'REFUSED'
  const isWalkIn = tap.kind === 'WALK_IN' || tap.kind === 'WALK_OUT'
  const name = tap.name ?? (isWalkIn ? 'Walk-in' : cardEnd(tap))
  const notes = [
    whatHappened(tap, place.words),
    tap.isStaff && 'Staff',
    branch,
    tap.voided && 'Voided',
    tap.corrected && 'Corrected in Hours',
  ].filter(Boolean)
  return (
    <li className="flex items-center gap-3 px-4 py-2">
      <span
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
          refused
            ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-400'
            : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400'
        }`}
      >
        {refused ? <X className="h-4 w-4" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
        <span className="sr-only">{refused ? 'Refused' : 'Let through'}</span>
      </span>
      <div className="min-w-0 flex-1">
        {tap.memberId && tap.name ? (
          <Link href={`/${tap.isStaff ? 'team' : 'members'}/${tap.memberId}`} className="break-words font-semibold hover:underline">
            {name}
          </Link>
        ) : (
          <p className="break-words font-semibold">{name}</p>
        )}
        <p className={`break-words text-sm ${refused ? 'text-destructive' : 'text-muted-foreground'}`}>{notes.join(' · ')}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-sm tabular-nums text-muted-foreground">{manilaTime(tap.at)}</p>
        {tap.amount !== null && (
          <p className={`font-semibold tabular-nums ${tap.voided ? 'text-muted-foreground line-through' : ''}`}>{peso(tap.amount)}</p>
        )}
      </div>
    </li>
  )
}

function Figure({ label, value }: { label: string; value?: string }) {
  return (
    <div className="rounded-xl border bg-card p-3 sm:p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-xl font-bold tabular-nums sm:text-2xl">{value ?? '—'}</dd>
    </div>
  )
}
