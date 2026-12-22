'use client'

import { Suspense, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { AlertTriangle, CalendarCog, Check, Download, Lock, LockOpen } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { hoursApi, HoursRow } from '@/lib/api/hours'
import { PayLine, PayOverview, PayPeriodItem, PayPeriodView, PayRecord, Period, staffPayApi } from '@/lib/api/staff-pay'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { apiError } from '@/lib/hooks/use-staff'
import { usePlaceConfig } from '@/lib/place-types'
import { manilaDate } from '@/lib/utils/manila-day'
import { cn } from '@/lib/utils'
import { CorrectionDialog } from '../hours/corrections'
import { ApproveDialog, RateDialog, ReopenDialog, ScheduleDialog, SCHEDULES } from './dialogs'
import { count, duration, money, periodText, shortDay, tapsText } from './format'
import { People } from './people'

const WARN = 'rounded-xl border border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100'
const STATUS: Record<PayPeriodItem['status'], string> = { OPEN: '', APPROVED: ' · Approved', REOPENED: ' · Reopened' }

export default function StaffPayPage() {
  const { data: profile } = useProfile()
  const { tenantId, config, isLoaded } = usePlaceConfig()
  if (!profile) return <p className="text-muted-foreground">Loading...</p>
  // The server refuses everyone else too
  if (!['OWNER', 'SUPER_ADMIN'].includes(profile.role as string))
    return <p className="text-muted-foreground">Only the owner can see staff pay.</p>
  if (!tenantId) return <p className="text-muted-foreground">Pick a place first.</p>
  // Switched off: the menu has no such item, and the layout says so for a typed address
  if (!isLoaded || !config.features.staffPay) return <p className="text-muted-foreground">Loading...</p>
  return (
    <Suspense fallback={<p className="text-muted-foreground">Loading...</p>}>
      <StaffPay key={tenantId} tenantId={tenantId} />
    </Suspense>
  )
}

function StaffPay({ tenantId }: { tenantId: string }) {
  const { data: overview, error } = useQuery({
    queryKey: ['staff-pay', tenantId, 'overview'],
    queryFn: staffPayApi.overview,
    staleTime: 0,
  })
  if (error) return <p className="text-destructive">{apiError(error, 'Could not load staff pay. Refresh the page to try again.')}</p>
  if (!overview) return <p className="text-muted-foreground">Loading...</p>
  return <PayPage tenantId={tenantId} overview={overview} />
}

function PayPage({ tenantId, overview }: { tenantId: string; overview: PayOverview }) {
  const router = useRouter()
  const params = useSearchParams()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState<'schedule' | 'approve' | 'reopen' | null>(null)
  /** Where the page opened. Kept, so approving doesn't jump to the next period. */
  const [start, setStart] = useState(overview.suggested)
  const [ratePerson, setRatePerson] = useState<PayLine | null>(null)

  // The picked period is in the address, so it is still there after a visit to Hours. One that isn't this
  // place's (a super admin changed places) is left out.
  const ownDates = overview.schedule === 'OWN_DATES'
  const isListed = (p: Period) => overview.periods.some((x) => x.from === p.from && x.to === p.to)
  const asked = { from: params.get('from') ?? '', to: params.get('to') ?? '' }
  const period: Period = [asked, start].find((p) => (ownDates ? p.from && p.to : isListed(p))) ?? overview.suggested
  const known = isListed(period)
  const recordId = known ? params.get('version') : null
  const pick = (p: Period, version?: string) =>
    router.replace(`/staff-pay?from=${p.from}&to=${p.to}${version ? `&version=${version}` : ''}`, { scroll: false })

  const { data: view, error, isLoading } = useQuery({
    queryKey: ['staff-pay', tenantId, 'period', period.from, period.to, recordId],
    queryFn: () => (recordId ? staffPayApi.record(recordId) : staffPayApi.period(period)),
    enabled: period.from <= period.to,
    staleTime: 0,
  })
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['staff-pay', tenantId] })

  const download = async (kind: 'people' | 'days') => {
    try {
      const url = URL.createObjectURL(await staffPayApi.csv(kind, period, recordId ?? undefined))
      const a = document.createElement('a')
      a.href = url
      a.download = `staff-pay-${kind}-${period.from}-to-${period.to}.csv`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      // The answer is a file, also when it is an error
      toast.error('Could not download the file')
    }
  }

  const isOpen = !!view && !view.record
  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title="Staff pay"
        about="Estimated pay from the hours. Overtime, holidays and deductions are not included."
        action={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" disabled={!view?.people.length}>
                <Download />
                Download CSV
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => download('people')}>One row per person</DropdownMenuItem>
              <DropdownMenuItem onClick={() => download('days')}>One row per day</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />

      <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span>Add-on, {money(overview.price.centavosPerMonth).replace('.00', '')} a month per place</span>
        {overview.price.free && <Badge variant="secondary">Free for now</Badge>}
      </p>

      <div className="space-y-2">
        <div className="flex flex-wrap items-end gap-2">
          {ownDates && <OwnDates key={`${period.from}${period.to}`} period={period} onPick={pick} />}
          {overview.periods.length > 0 && (
            <Select
              value={known ? `${period.from}|${period.to}` : ''}
              onValueChange={(v) => {
                const [from, to] = v.split('|')
                pick({ from, to })
              }}
            >
              <SelectTrigger className="min-w-0 max-sm:flex-1 sm:w-80" aria-label="Pay period">
                <SelectValue placeholder="Earlier periods" />
              </SelectTrigger>
              <SelectContent>
                {overview.periods.map((p) => (
                  <SelectItem key={`${p.from}|${p.to}`} value={`${p.from}|${p.to}`}>
                    {periodText(p)}
                    {STATUS[p.status]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button variant="outline" onClick={() => setOpen('schedule')}>
            <CalendarCog />
            Pay period
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">{SCHEDULES[overview.schedule]}</p>
      </div>

      {period.from > period.to ? (
        <p className="text-muted-foreground">The first day must be before the last.</p>
      ) : error ? (
        <p className="text-destructive">{apiError(error, 'Could not load this period. Refresh the page to try again.')}</p>
      ) : isLoading || !view ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : (
        <>
          {view.record ? (
            <Approved view={view} onReopen={() => setOpen('reopen')} onCurrent={() => pick(period)} />
          ) : (
            <NotApproved view={view} onApprove={() => setOpen('approve')} />
          )}
          {isOpen && <MissingTapOuts tenantId={tenantId} people={view.people} onChanged={refresh} />}
          {view.people.length === 0 ? (
            <p className="text-muted-foreground">Nobody here yet. Add the people who work here on the people page.</p>
          ) : (
            <section aria-label="Pay per person" className="space-y-2">
              <People view={view} onRate={isOpen ? setRatePerson : undefined} />
              {view.totals.peopleWithoutRate > 0 && (
                <p className="text-sm text-muted-foreground">
                  Days without a rate count in the hours, not in the estimate.
                </p>
              )}
              {isOpen && (
                <p className="text-sm text-muted-foreground">
                  A wrong time?{' '}
                  <Link href={`/hours?from=${period.from}&to=${period.to}`} className="font-semibold text-accent-foreground underline">
                    Fix it on Hours
                  </Link>
                  .
                </p>
              )}
            </section>
          )}
          <Versions view={view} onPick={(r) => pick(period, r.status === 'APPROVED' ? undefined : r.id)} />
        </>
      )}

      {open === 'schedule' && (
        <ScheduleDialog
          overview={overview}
          onSaved={(saved) => {
            setStart(saved.suggested)
            router.replace('/staff-pay', { scroll: false })
            refresh()
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {open === 'approve' && view && <ApproveDialog view={view} onDone={refresh} onClose={() => setOpen(null)} />}
      {open === 'reopen' && view && <ReopenDialog view={view} onDone={refresh} onClose={() => setOpen(null)} />}
      {ratePerson && (
        <RateDialog
          tenantId={tenantId}
          person={ratePerson}
          periodStart={period.from}
          today={overview.today}
          onSaved={refresh}
          onClose={() => setRatePerson(null)}
        />
      )}
    </div>
  )
}

function OwnDates({ period, onPick }: { period: Period; onPick: (p: Period) => void }) {
  const [from, setFrom] = useState(period.from)
  const [to, setTo] = useState(period.to)
  const changed = from !== period.from || to !== period.to
  return (
    <form
      className="flex flex-wrap items-end gap-2 max-sm:w-full"
      onSubmit={(e) => {
        e.preventDefault()
        onPick({ from, to })
      }}
    >
      <div className="max-sm:flex-1">
        <Label htmlFor="pay-from" className="mb-1.5">
          First day
        </Label>
        <Input id="pay-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} required />
      </div>
      <div className="max-sm:flex-1">
        <Label htmlFor="pay-to" className="mb-1.5">
          Last day
        </Label>
        <Input id="pay-to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} required />
      </div>
      {changed && <Button type="submit">Show</Button>}
    </form>
  )
}

function NotApproved({ view, onApprove }: { view: PayPeriodView; onApprove: () => void }) {
  const ready = view.problems.length === 0
  return (
    <section
      aria-label="Approval"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4"
    >
      <div className="min-w-0">
        <h2 className="font-semibold">{ready ? 'Ready to approve' : 'Not ready to approve'}</h2>
        {ready ? (
          <p className="text-sm text-muted-foreground">Approving saves these numbers and locks the hours.</p>
        ) : (
          <ul className="text-sm text-muted-foreground">
            {view.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
      </div>
      <Button disabled={!ready} onClick={onApprove}>
        <Lock />
        Approve and lock
      </Button>
    </section>
  )
}

function Approved(props: { view: PayPeriodView; onReopen: () => void; onCurrent: () => void }) {
  const { record, changedSince } = props.view
  if (!record) return null
  if (record.status === 'REOPENED') {
    return (
      <section aria-label="Approval" className={cn(WARN, 'flex flex-wrap items-center justify-between gap-3 p-4')}>
        <div className="min-w-0 text-sm">
          <h2 className="text-base font-semibold">Old version {record.version}</h2>
          <p>
            Reopened {record.reopenedAt && manilaDate(record.reopenedAt)} by {record.reopenedBy}: {record.reopenReason}
          </p>
        </div>
        <Button variant="outline" className="text-foreground" onClick={props.onCurrent}>
          Back to the latest
        </Button>
      </section>
    )
  }
  return (
    <>
      <section
        aria-label="Approval"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4"
      >
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-semibold">
            <Lock className="h-4 w-4 text-primary" />
            Approved and locked
          </h2>
          <p className="text-sm text-muted-foreground">
            {manilaDate(record.approvedAt)} by {record.approvedBy}
            {record.version > 1 && ` · version ${record.version}`}
          </p>
        </div>
        <Button variant="outline" onClick={props.onReopen}>
          <LockOpen />
          Reopen
        </Button>
      </section>
      {changedSince.length > 0 && (
        <section aria-label="Changed since approving" className={cn(WARN, 'p-4 text-sm')}>
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            The hours have changed since approving
          </h2>
          <p className="mt-1">The numbers below are the approved ones. Reopen the period to use the new hours.</p>
          <ul className="mt-2">
            {changedSince.map((c) => (
              <li key={`${c.memberId}${c.date}`}>
                {c.name}, {shortDay(c.date)}:{' '}
                {duration(c.approvedSeconds) === duration(c.nowSeconds)
                  ? 'other taps, same hours'
                  : `${duration(c.approvedSeconds)}, now ${duration(c.nowSeconds)}`}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

/** First on the page: they hold up the approval. Fix one here, or take the day as it is. */
function MissingTapOuts(props: { tenantId: string; people: PayLine[]; onChanged: () => void }) {
  const [fix, setFix] = useState<{ row: HoursRow; timezone: string; utcOffset: string; branchId: string } | null>(null)
  const missing = props.people.flatMap((person) =>
    person.days.filter((d) => d.missingTapOut).map((day) => ({ person, day })),
  )
  const accept = useMutation({
    mutationFn: staffPayApi.accept,
    onError: (e) => toast.error(apiError(e, 'Could not save')),
    onSettled: props.onChanged,
  })
  const openFix = useMutation({
    mutationFn: async ({ memberId, date }: { memberId: string; date: string }) => {
      const report = await hoursApi.get({ from: date, to: date, memberId })
      const row = report.rows.find((r) => r.memberId === memberId)
      if (!row) throw new Error('No such day')
      return {
        row,
        timezone: report.timezone,
        utcOffset: report.utcOffset ?? '+08:00',
        branchId: row.taps.at(-1)?.branchId ?? report.branches[0]?.id ?? '',
      }
    },
    onSuccess: setFix,
    onError: (e) => toast.error(apiError(e, 'Could not open that day')),
  })
  if (!missing.length) return null
  const busy = accept.isPending || openFix.isPending
  const left = missing.filter((m) => !m.day.accepted).length
  return (
    <section aria-label="Missing tap outs">
      <h2 className="mb-1 font-semibold">{left ? count(left, 'missing tap out') : 'Missing tap outs, all accepted'}</h2>
      <p className="mb-2 text-sm text-muted-foreground">
        Add the tap out, or accept the day. Then only the hours shown count.
      </p>
      <ul className="divide-y rounded-xl border border-amber-300 bg-card dark:border-amber-800">
        {missing.map(({ person, day }) => {
          const { memberId, name } = person
          const { date } = day
          return (
            <li key={`${memberId}${date}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
              <span className="min-w-0 text-sm">
                <span className="block font-semibold">
                  {name}, {shortDay(date)}
                </span>
                <span className="text-muted-foreground">
                  {tapsText(day)} · {duration(day.paidSeconds)} counts
                </span>
              </span>
              <span className="flex gap-2 max-sm:w-full max-sm:[&>*]:flex-1">
                {day.accepted ? (
                  <>
                    <span className="flex items-center gap-1 text-sm font-medium">
                      <Check className="h-4 w-4 text-primary" />
                      Accepted
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      aria-label={`Undo accepting ${name}, ${shortDay(date)}`}
                      onClick={() => accept.mutate({ memberId, date, accepted: false })}
                    >
                      Undo
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      size="sm"
                      disabled={busy}
                      aria-label={`Add tap out for ${name}, ${shortDay(date)}`}
                      onClick={() => openFix.mutate({ memberId, date })}
                    >
                      Add tap out
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      aria-label={`Accept ${name}, ${shortDay(date)}`}
                      onClick={() => accept.mutate({ memberId, date, accepted: true })}
                    >
                      Accept
                    </Button>
                  </>
                )}
              </span>
            </li>
          )
        })}
      </ul>
      {fix && (
        <CorrectionDialog
          row={fix.row}
          spec={{ type: 'add-tap', title: 'Add the missing tap out' }}
          timeZone={fix.timezone}
          utcOffset={fix.utcOffset}
          branchId={fix.branchId}
          activities={[]}
          onClose={() => {
            setFix(null)
            props.onChanged()
          }}
        />
      )}
    </section>
  )
}

/** Every approval of these days. Only worth showing once one was reopened. */
function Versions({ view, onPick }: { view: PayPeriodView; onPick: (r: PayRecord) => void }) {
  if (!view.versions.some((v) => v.status === 'REOPENED')) return null
  return (
    <details>
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-muted-foreground">
        Versions ({view.versions.length})
      </summary>
      <ul className="divide-y rounded-xl border bg-card">
        {view.versions.map((v) => (
          <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
            <span className="min-w-0">
              <span className="font-medium">Version {v.version}</span>
              <span className="block text-muted-foreground">
                Approved {manilaDate(v.approvedAt)} by {v.approvedBy}
              </span>
              {v.reopenedAt && (
                <span className="block text-muted-foreground">
                  Reopened {manilaDate(v.reopenedAt)} by {v.reopenedBy}: {v.reopenReason}
                </span>
              )}
            </span>
            {v.id !== view.record?.id && (
              <Button variant="outline" size="sm" onClick={() => onPick(v)}>
                See version {v.version}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </details>
  )
}
