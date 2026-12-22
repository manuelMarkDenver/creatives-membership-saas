'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@/components/layout/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Pager } from '@/components/ui/pager'
import { Textarea } from '@/components/ui/textarea'
import { daysText, dayText } from '@/components/work-days/format'
import { leaveRequestsApi, type LeaveRequest } from '@/lib/api/leave-requests'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { requestsKey } from '@/lib/hooks/use-leave-requests'
import { LIST_PATH } from '@/lib/hooks/use-people'
import { apiError } from '@/lib/hooks/use-staff'
import { useWorkDaysAction } from '@/lib/hooks/use-work-days'
import { hasStaffBreaks, usePlaceConfig } from '@/lib/place-types'
import { manilaDate } from '@/lib/utils/manila-day'

const PAGE_SIZE = 30

/** Leave people asked for. Owners and managers answer; an accountant only looks. */
export default function LeaveRequestsPage() {
  const { data: profile } = useProfile()
  const { tenantId, config, isLoaded } = usePlaceConfig()
  const role = profile?.role as string | undefined
  if (!profile) return <p className="text-muted-foreground">Loading...</p>
  if (role === 'STAFF') return <p className="text-muted-foreground">Only owners and managers can open this page.</p>
  if (!tenantId) return <p className="text-muted-foreground">Pick a place first.</p>
  if (!isLoaded) return <p className="text-muted-foreground">Loading...</p>
  if (!hasStaffBreaks(config)) return <p className="text-muted-foreground">Leave is for people who work here. Turn on staff hours first.</p>
  return <Requests key={tenantId} tenantId={tenantId} canAnswer={role !== 'ACCOUNTANT'} />
}

function Requests({ tenantId, canAnswer }: { tenantId: string; canAnswer: boolean }) {
  const [show, setShow] = useState<'waiting' | 'all'>('waiting')
  const [page, setPage] = useState(1)
  const { data, error } = useQuery({
    queryKey: requestsKey(tenantId, 'list', show, page),
    queryFn: () => leaveRequestsApi.list(show, page),
  })
  // The last one on a page was answered
  if (data && page > data.pages) setPage(data.pages)
  return (
    <div className="max-w-2xl space-y-5">
      <PageHeader
        title="Leave requests"
        about={canAnswer ? 'A request counts for nothing until you approve it.' : 'You can look. The owner and managers answer.'}
      />
      <div className="flex gap-2" role="group" aria-label="Which requests">
        {(['waiting', 'all'] as const).map((s) => (
          <Button
            key={s} variant={show === s ? 'secondary' : 'outline'} aria-pressed={show === s}
            onClick={() => {
              setShow(s)
              setPage(1)
            }}
          >
            {s === 'waiting' ? 'Waiting' : 'All'}
          </Button>
        ))}
      </div>
      {error ? (
        <p className="text-destructive">{apiError(error, 'Could not load the requests. Refresh the page to try again.')}</p>
      ) : !data ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : data.requests.length === 0 ? (
        <p className="text-muted-foreground">{show === 'waiting' ? 'Nothing is waiting for an answer.' : 'No requests yet.'}</p>
      ) : (
        <>
          <ul className="space-y-3">
            {data.requests.map((r) => (
              <Request key={r.id} tenantId={tenantId} request={r} canAnswer={canAnswer} />
            ))}
          </ul>
          <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onChange={setPage} />
        </>
      )}
    </div>
  )
}

const WORDS = { WAITING: 'Waiting', APPROVED: 'Approved', DECLINED: 'Declined', CANCELLED: 'Cancelled' }

function Request({ tenantId, request: r, canAnswer }: { tenantId: string; request: LeaveRequest; canAnswer: boolean }) {
  const isWaiting = r.status === 'WAITING'
  const answered = r.decidedAt && `${WORDS[r.status]}${r.status === 'CANCELLED' ? ' by themselves' : r.decidedBy ? ` by ${r.decidedBy}` : ''}, ${manilaDate(r.decidedAt)}`
  return (
    <li className="space-y-2 rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <h2 className="min-w-0 break-words font-semibold">
          {/* An accountant has no page about a person */}
          {canAnswer ? (
            <Link href={`${LIST_PATH[r.isStaff ? 'staff' : 'members']}/${r.memberId}`} className="hover:underline">
              {r.name}
            </Link>
          ) : (
            r.name
          )}
        </h2>
        <Badge variant={r.removed ? 'outline' : r.status === 'APPROVED' ? 'default' : isWaiting ? 'secondary' : 'outline'}>{r.removed ? 'Leave removed' : WORDS[r.status]}</Badge>
      </div>
      <p>
        {dayText(r.from)}
        {r.to !== r.from && ` to ${dayText(r.to)}`}
      </p>
      <p className="break-words text-sm text-muted-foreground">
        {r.kind} · {daysText(r.days)}
        {r.half && (r.from === r.to ? ', half day' : ', half days')} · asked {manilaDate(r.askedAt)}
      </p>
      {r.note && <p className="break-words text-sm">&quot;{r.note}&quot;</p>}
      {isWaiting ? (
        <Answer tenantId={tenantId} request={r} canAnswer={canAnswer} />
      ) : (
        <p className="break-words text-sm text-muted-foreground">
          {answered}
          {r.reason && `: ${r.reason}`}
          {r.removed && `. The leave was removed${r.removed.by ? ` by ${r.removed.by}` : ''}, ${manilaDate(r.removed.at)}`}
        </p>
      )}
    </li>
  )
}

const shortDay = (date: string) => dayText(date).replace(/, \d{4}$/, '')
const names = (list: { name: string; dates: string[] }[], whole: number) =>
  list.map((o) => (o.dates.length === whole ? o.name : `${o.name} (${o.dates.slice(0, 3).map(shortDay).join('; ')}${o.dates.length > 3 ? '...' : ''})`)).join(', ')

/** What it would do now, and the two buttons. The days on this screen go along with Approve: if they changed, it says so first. */
function Answer({ tenantId, request: r, canAnswer }: { tenantId: string; request: LeaveRequest; canAnswer: boolean }) {
  const { data: look, error, isFetching } = useQuery({
    queryKey: requestsKey(tenantId, 'look', r.id),
    queryFn: () => leaveRequestsApi.look(r.id),
    retry: false,
  })
  const [declining, setDeclining] = useState(false)
  const approve = useWorkDaysAction((dates: string[]) => leaveRequestsApi.approve(r.id, dates), `Approved for ${r.name}`)
  const found = look?.found
  const changed = !!found && found.days !== look.askedDays
  return (
    <div className="space-y-3 border-t pt-3 text-sm">
      {error ? (
        <p className="text-destructive">{apiError(error, 'Could not check these days. Refresh the page to try again.')}</p>
      ) : !look ? (
        <p className="text-muted-foreground">Checking the days...</p>
      ) : (
        <>
          {found?.balances.some((b) => b.left !== null) && (
            <p>
              Left after this:{' '}
              {found.balances.map((b) => `${b.left! < 0 ? `${daysText(-b.left!)} over` : daysText(b.left!)} in ${b.year}`).join(', ')}
            </p>
          )}
          <p>
            {look.others.length
              ? `Also on leave: ${names(look.others, found?.dates.length ?? -1)}`
              : look.seesAll
                ? 'Nobody else is on leave on these days.'
                : 'Nobody else at your branches is on leave on these days.'}
          </p>
          {changed && <Look>This takes {daysText(found.days)} now, not {daysText(look.askedDays)} as when they asked. The schedule or holidays changed.</Look>}
          {found?.warnings.map((w) => <Look key={w}>{w}{canAnswer && !look.problem && ' You can still approve it.'}</Look>)}
          {look.problem && <Look>Can&apos;t be approved now: {look.problem}</Look>}
        </>
      )}
      {canAnswer && (
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!found || !!look?.problem || isFetching || approve.isPending} className="max-sm:flex-1"
            aria-label={found ? `Approve ${daysText(found.days)} for ${r.name}` : undefined} onClick={() => found && approve.mutate(found.dates)}
          >
            {found ? `Approve ${daysText(found.days)}` : 'Approve'}
          </Button>
          <Button variant="outline" className="max-sm:flex-1" disabled={approve.isPending} aria-label={`Decline the request of ${r.name}`} onClick={() => setDeclining(true)}>
            Decline
          </Button>
        </div>
      )}
      {declining && <DeclineDialog request={r} onClose={() => setDeclining(false)} />}
    </div>
  )
}

const Look = ({ children }: { children: React.ReactNode }) => (
  <p className="break-words rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">{children}</p>
)

function DeclineDialog({ request: r, onClose }: { request: LeaveRequest; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const decline = useWorkDaysAction(() => leaveRequestsApi.decline(r.id, reason.trim()), 'Declined', onClose)
  const ready = reason.trim().length >= 3
  return (
    <Dialog open onOpenChange={(open) => !open && !decline.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready && !decline.isPending) decline.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>Decline the request of {r.name}?</DialogTitle>
            <DialogDescription>They see your reason on their page.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="decline-reason">Why?</Label>
            <Textarea id="decline-reason" rows={2} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={decline.isPending} onClick={onClose}>
              Go back
            </Button>
            <Button type="submit" variant="destructive" disabled={!ready || decline.isPending}>
              Decline
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
