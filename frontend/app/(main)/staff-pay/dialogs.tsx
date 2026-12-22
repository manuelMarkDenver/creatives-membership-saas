'use client'

import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  PayLine,
  PayOverview,
  PayPeriodView,
  PaySchedule,
  PayUnit,
  staffPayApi,
} from '@/lib/api/staff-pay'
import { apiError } from '@/lib/hooks/use-staff'
import { count, duration, fullDay, money, periodText, rateText, toCentavos } from './format'

export const SCHEDULES: Record<PaySchedule, string> = {
  TWICE_A_MONTH: 'Twice a month (1 to 15, 16 to end)',
  WEEKLY: 'Every week',
  TWO_WEEKS: 'Every 2 weeks',
  MONTHLY: 'Every month',
  OWN_DATES: 'Own dates each time',
}

function Actions(props: { label: string; ready: boolean; busy: boolean; onClose: () => void }) {
  return (
    <DialogFooter>
      <Button type="button" variant="outline" onClick={props.onClose}>
        Close
      </Button>
      <Button type="submit" disabled={!props.ready || props.busy}>
        {props.busy ? 'Saving...' : props.label}
      </Button>
    </DialogFooter>
  )
}

export function ScheduleDialog(props: { overview: PayOverview; onSaved: (saved: PayOverview) => void; onClose: () => void }) {
  const [schedule, setSchedule] = useState(props.overview.schedule)
  const [firstDay, setFirstDay] = useState(props.overview.firstDay ?? '')
  const needsDay = schedule === 'WEEKLY' || schedule === 'TWO_WEEKS'
  const save = useMutation({
    mutationFn: () => staffPayApi.saveSettings({ schedule, ...(needsDay && { firstDay }) }),
    onSuccess: (saved) => {
      toast.success('Pay period saved')
      props.onSaved(saved)
      props.onClose()
    },
    onError: (e) => toast.error(apiError(e, 'Could not save the pay period')),
  })
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Pay period</DialogTitle>
          <DialogDescription>How often you pay. Locked periods stay as they are.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            save.mutate()
          }}
        >
          <Select value={schedule} onValueChange={(v) => setSchedule(v as PaySchedule)}>
            <SelectTrigger className="w-full" aria-label="How often">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(SCHEDULES).map(([key, name]) => (
                <SelectItem key={key} value={key}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {needsDay && (
            <div className="space-y-2">
              <Label htmlFor="pay-first-day">First day to count from</Label>
              <Input
                id="pay-first-day"
                type="date"
                value={firstDay}
                onChange={(e) => setFirstDay(e.target.value)}
                required
              />
              <p className="text-sm text-muted-foreground">Any day one of your pay periods starts on.</p>
            </div>
          )}
          <Actions label="Save" ready={!needsDay || !!firstDay} busy={save.isPending} onClose={props.onClose} />
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Someone's rates, newest first, and a new one from a day on. */
export function RateDialog(props: {
  tenantId: string
  person: PayLine
  periodStart: string
  today: string
  onSaved: () => void
  onClose: () => void
}) {
  const { person } = props
  const rates = useQuery({
    queryKey: ['staff-pay', props.tenantId, 'rates', person.memberId],
    queryFn: () => staffPayApi.rates(person.memberId),
  })
  const [unit, setUnit] = useState<PayUnit>(person.flexible ? 'MONTH' : (person.rates.at(-1)?.unit ?? 'HOUR'))
  const [amount, setAmount] = useState('')
  const [startsOn, setStartsOn] = useState(person.rates.length ? props.today : props.periodStart)
  const centavos = toCentavos(amount)
  const isAmount = !!centavos
  const save = useMutation({
    mutationFn: () =>
      staffPayApi.addRate({
        memberId: person.memberId,
        unit,
        centavos: centavos!,
        startsOn,
      }),
    onSuccess: () => {
      toast.success('Rate saved')
      props.onSaved()
      props.onClose()
    },
    onError: (e) => toast.error(apiError(e, 'Could not save the rate')),
  })
  const remove = useMutation({
    mutationFn: staffPayApi.removeRate,
    onSuccess: props.onSaved,
    onError: (e) => toast.error(apiError(e, 'Could not remove the rate')),
  })
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rate of {person.name}</DialogTitle>
          <DialogDescription>
            A new rate counts from its first day. Days before it keep the old one, and locked periods never change.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (isAmount) save.mutate()
          }}
        >
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="rate-amount">Pesos</Label>
              <Input
                id="rate-amount"
                inputMode="decimal"
                placeholder="80.50"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="rate-unit">For</Label>
              <Select value={unit} onValueChange={(v) => setUnit(v as PayUnit)}>
                <SelectTrigger id="rate-unit" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {/* Someone with flexible hours is never paid by the hours */}
                  {!person.flexible && <SelectItem value="HOUR">Each hour</SelectItem>}
                  {!person.flexible && <SelectItem value="DAY">Each day</SelectItem>}
                  <SelectItem value="MONTH">Each month</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="rate-starts">First day of this rate</Label>
            <Input
              id="rate-starts"
              type="date"
              value={startsOn}
              onChange={(e) => setStartsOn(e.target.value)}
              required
            />
          </div>
          {unit === 'DAY' && (
            <p className="text-sm text-muted-foreground">One full rate for every day worked, however long the day was.</p>
          )}
          {unit === 'MONTH' && (
            <p className="text-sm text-muted-foreground">
              A fixed salary for the calendar month, spread over your pay periods.
              {!person.flexible && ' Days without taps are listed, and you decide what to take off.'}
            </p>
          )}
          {!!rates.data?.length && (
            <div>
              <p className="mb-1 text-sm font-semibold">Rates so far</p>
              <ul className="divide-y rounded-lg border">
                {rates.data.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2 py-1 pl-3 pr-1 text-sm">
                    <span>
                      <span className="font-medium">{rateText(r)}</span>{' '}
                      <span className="text-muted-foreground">from {fullDay(r.startsOn)}</span>
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="text-muted-foreground"
                      disabled={remove.isPending}
                      aria-label={`Remove ${rateText(r)} from ${fullDay(r.startsOn)}`}
                      onClick={() => remove.mutate(r.id)}
                    >
                      <Trash2 />
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Actions label="Save rate" ready={isAmount && !!startsOn} busy={save.isPending} onClose={props.onClose} />
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function LockDialog(props: { view: PayPeriodView; onDone: () => void; onClose: () => void }) {
  const { view } = props
  const lock = useMutation({
    mutationFn: () => staffPayApi.lock({ from: view.from, to: view.to, fingerprint: view.fingerprint, emptyIsFine: view.isEmpty }),
    onSuccess: () => toast.success('Period locked'),
    onError: (e) => toast.error(apiError(e, 'Could not lock the period')),
    // Also when it was refused: the page may show old numbers
    onSettled: () => {
      props.onDone()
      props.onClose()
    },
  })
  const { totals } = view
  const notTicked = view.people.flatMap((p) => p.overtime ?? []).filter((o) => !o.counts).length
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{view.isEmpty ? 'Lock an empty period?' : `Lock ${periodText(view)}?`}</DialogTitle>
          <DialogDescription>
            {view.isEmpty && `Nobody has any hours or pay in ${periodText(view)}. `}
            The numbers are saved as they are now, and nobody can change these hours. You can reopen it with a reason.
          </DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">People</dt>
          <dd className="text-right font-medium tabular-nums">{view.people.length}</dd>
          <dt className="text-muted-foreground">Paid hours</dt>
          <dd className="text-right font-medium tabular-nums">{duration(totals.paidSeconds)}</dd>
          <dt className="text-muted-foreground">Gross pay</dt>
          <dd className="text-right font-medium tabular-nums">{money(totals.grossCentavos)}</dd>
          <dt className="text-muted-foreground">Net pay</dt>
          <dd className="text-right font-medium tabular-nums">{money(totals.netCentavos)}</dd>
        </dl>
        {totals.peopleWithoutRate > 0 && (
          <p className="text-sm text-amber-700 dark:text-amber-400">
            {count(totals.peopleWithoutRate, 'person has', 'people have')} days without a rate. Those days are not in the
            pay.
          </p>
        )}
        {notTicked > 0 && (
          <p className="text-sm text-amber-700 dark:text-amber-400">
            {count(notTicked, 'possible overtime is', 'possible overtimes are')} not ticked, so not paid as overtime.
          </p>
        )}
        {view.notices.map((n) => (
          <p key={n} className="text-sm text-amber-700 dark:text-amber-400">
            {n}
          </p>
        ))}
        <p className="text-sm text-muted-foreground">{view.notIncluded}</p>
        <DialogFooter>
          <Button variant="outline" onClick={props.onClose}>
            Not yet
          </Button>
          <Button disabled={lock.isPending} onClick={() => lock.mutate()}>
            {lock.isPending ? 'Saving...' : 'Lock period'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ReopenDialog(props: { view: PayPeriodView; onDone: () => void; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const record = props.view.record
  const reopen = useMutation({
    mutationFn: () => staffPayApi.reopen(record!.id, reason.trim()),
    onSuccess: () => {
      toast.success('Reopened. The hours can be changed again.')
      props.onClose()
    },
    onError: (e) => toast.error(apiError(e, 'Could not reopen')),
    onSettled: props.onDone,
  })
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reopen {periodText(props.view)}</DialogTitle>
          <DialogDescription>
            Hours can be changed again until you lock it once more. The locked numbers are kept as version{' '}
            {record?.version}, with your name and reason.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (reason.trim()) reopen.mutate()
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="reopen-reason">Reason</Label>
            <Input
              id="reopen-reason"
              value={reason}
              maxLength={200}
              placeholder="e.g. A tap out was wrong"
              onChange={(e) => setReason(e.target.value)}
              autoFocus
            />
          </div>
          <Actions label="Reopen" ready={!!reason.trim()} busy={reopen.isPending} onClose={props.onClose} />
        </form>
      </DialogContent>
    </Dialog>
  )
}
