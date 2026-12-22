'use client'

import { Fragment, useState } from 'react'
import { ChevronDown, Printer } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { PayDay, PayLine, PayPeriodView } from '@/lib/api/staff-pay'
import { cn } from '@/lib/utils'
import { count, duration, fullDay, money, rateText, shortDay, tapsText, unpaidSeconds } from './format'
import { PayLines } from './pay-lines'
import { OvertimeHint } from './premiums'

export const NEEDS_A_LOOK = 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200'

const displayName = (p: PayLine) => (p.nickname ? `${p.name} (${p.nickname})` : p.name)

/** Amounts someone still has to type for them. */
const missingOf = (p: PayLine) => p.items.filter((i) => i.missing.length).length + (p.premiums ?? []).filter((i) => i.missing).length

/** One row per person, their pay and days one click away. A table on a computer, cards on a phone. */
export function People(props: {
  view: PayPeriodView
  onRate?: (person: PayLine) => void
  /** Only while the period is open. */
  onSaved?: () => void
  onPrint: (person: PayLine) => void
}) {
  const { view, onRate, onSaved, onPrint } = props
  const [open, setOpen] = useState<string | null>(null)
  const toggle = (id: string) => setOpen((now) => (now === id ? null : id))
  const { people, totals, hasFinalPay } = view
  const estimate = (p: PayLine) => (p.grossCentavos === null ? '—' : money(p.grossCentavos))
  const total = people.some((p) => p.grossCentavos !== null) ? money(totals.grossCentavos) : '—'
  const net = (p: PayLine) => (
    <>
      {p.netCentavos === null ? '—' : money(p.netCentavos)}
      {missingOf(p) > 0 && (
        <span className="block text-xs font-medium text-amber-700 dark:text-amber-400">
          {count(missingOf(p), 'amount')} to type
        </span>
      )}
      <OvertimeHint person={p} />
    </>
  )
  const totalNet = people.some((p) => p.netCentavos !== null) ? money(totals.netCentavos) : '—'
  const detail = (p: PayLine) => (
    <div className="grid gap-x-8 gap-y-3 lg:grid-cols-2">
      {hasFinalPay && (
        <section aria-label="Pay">
          <PayLines view={view} person={p} onSaved={onSaved} />
          {p.netCentavos !== null && (
            <Button variant="outline" size="sm" aria-label={`Payslip of ${p.name}`} onClick={() => onPrint(p)}>
              <Printer />
              Payslip
            </Button>
          )}
        </section>
      )}
      <section aria-label="Days">
        {hasFinalPay && <h3 className="pt-2 text-sm font-semibold">Days</h3>}
        <Days days={p.days} />
      </section>
    </div>
  )

  const name = (p: PayLine) => (
    <button
      type="button"
      aria-expanded={open === p.memberId}
      onClick={() => toggle(p.memberId)}
      className="flex min-h-11 w-full items-center gap-2 text-left font-semibold"
    >
      <ChevronDown
        className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open === p.memberId && 'rotate-180')}
      />
      <span className="min-w-0 break-words">{displayName(p)}</span>
    </button>
  )
  const rate = (p: PayLine) => (
    <>
      {p.rates.map((r, i) => (
        <span key={r.startsOn} className="block">
          {rateText(r)}
          {i > 0 && <span className="text-muted-foreground"> from {fullDay(r.startsOn)}</span>}
        </span>
      ))}
      {p.rates.length > 0 && p.daysWithoutRate > 0 && (
        <span className="block text-amber-700 dark:text-amber-400">{count(p.daysWithoutRate, 'day')} without a rate</span>
      )}
      {!p.rates.length && <span className="text-muted-foreground">{p.flexible ? 'Not paid here' : 'No rate'}</span>}
    </>
  )
  const rateButton = (p: PayLine) =>
    onRate && (
      <Button
        variant={p.rates.length ? 'ghost' : 'outline'}
        size="sm"
        aria-label={`${p.rates.length ? 'Change' : 'Set'} the rate of ${p.name}`}
        onClick={() => onRate(p)}
      >
        {p.rates.length ? 'Change' : 'Set rate'}
      </Button>
    )

  return (
    <>
      <div className="hidden rounded-xl border bg-card md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Person</TableHead>
              <TableHead className="text-right">Days</TableHead>
              <TableHead className="text-right">Paid hours</TableHead>
              <TableHead className="pl-6">Rate</TableHead>
              <TableHead className={cn('text-right', !hasFinalPay && 'pr-4')}>{hasFinalPay ? 'Gross' : 'Estimated gross'}</TableHead>
              {hasFinalPay && <TableHead className="pr-4 text-right">Net pay</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {people.map((p) => (
              <Fragment key={p.memberId}>
                <TableRow>
                  <TableCell className="whitespace-normal py-1 pl-4">{name(p)}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.daysWorked}</TableCell>
                  <TableCell className="text-right tabular-nums">{duration(p.paidSeconds)}</TableCell>
                  <TableCell className="whitespace-normal py-1 pl-6">
                    <span className="flex items-center justify-between gap-2">
                      <span>{rate(p)}</span>
                      {rateButton(p)}
                    </span>
                  </TableCell>
                  <TableCell className={cn('text-right tabular-nums', !hasFinalPay && 'pr-4 font-semibold')}>{estimate(p)}</TableCell>
                  {hasFinalPay && <TableCell className="pr-4 text-right font-semibold tabular-nums">{net(p)}</TableCell>}
                </TableRow>
                {open === p.memberId && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={hasFinalPay ? 6 : 5} className="whitespace-normal bg-muted/40 px-4 py-2 [&:has([role=checkbox])]:pr-4">
                      {detail(p)}
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="py-3 pl-4">Everyone</TableCell>
              <TableCell className="text-right tabular-nums">{totals.daysWorked}</TableCell>
              <TableCell className="text-right tabular-nums">{duration(totals.paidSeconds)}</TableCell>
              <TableCell />
              <TableCell className={cn('text-right font-bold tabular-nums', !hasFinalPay && 'pr-4')}>{total}</TableCell>
              {hasFinalPay && <TableCell className="pr-4 text-right font-bold tabular-nums">{totalNet}</TableCell>}
            </TableRow>
          </TableFooter>
        </Table>
      </div>

      <ul className="space-y-3 md:hidden">
        {people.map((p) => (
          <li key={p.memberId} className="rounded-xl border bg-card px-4 pb-3 pt-1">
            {name(p)}
            <dl className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Days</dt>
              <dd className="text-right tabular-nums">{p.daysWorked}</dd>
              <dt className="text-muted-foreground">Paid hours</dt>
              <dd className="text-right tabular-nums">{duration(p.paidSeconds)}</dd>
              <dt className="text-muted-foreground">Rate</dt>
              <dd className="text-right">{rate(p)}</dd>
              <dt className="text-muted-foreground">{hasFinalPay ? 'Gross' : 'Estimated gross'}</dt>
              <dd className={cn('text-right tabular-nums', !hasFinalPay && 'font-semibold')}>{estimate(p)}</dd>
              {hasFinalPay && (
                <>
                  <dt className="text-muted-foreground">Net pay</dt>
                  <dd className="text-right font-semibold tabular-nums">{net(p)}</dd>
                </>
              )}
            </dl>
            {onRate && <div className="mt-2">{rateButton(p)}</div>}
            {open === p.memberId && (
              <div className="mt-3 border-t pt-1">
                {detail(p)}
              </div>
            )}
          </li>
        ))}
        <li className="rounded-xl border bg-muted/50 px-4 py-3">
          <p className="font-semibold">Everyone</p>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Days</dt>
            <dd className="text-right tabular-nums">{totals.daysWorked}</dd>
            <dt className="text-muted-foreground">Paid hours</dt>
            <dd className="text-right tabular-nums">{duration(totals.paidSeconds)}</dd>
            <dt className="text-muted-foreground">{hasFinalPay ? 'Gross' : 'Estimated gross'}</dt>
            <dd className="text-right font-bold tabular-nums">{total}</dd>
            {hasFinalPay && (
              <>
                <dt className="text-muted-foreground">Net pay</dt>
                <dd className="text-right font-bold tabular-nums">{totalNet}</dd>
              </>
            )}
          </dl>
        </li>
      </ul>
    </>
  )
}

function Days({ days }: { days: PayDay[] }) {
  if (!days.length) return <p className="py-2 text-sm text-muted-foreground">No taps on these days.</p>
  return (
    <ul className="divide-y">
      {days.map((d) => {
        const unpaid = unpaidSeconds(d)
        return (
          <li key={d.date} className="flex items-start justify-between gap-3 py-2 text-sm">
            <span className="min-w-0">
              <span className="font-medium">{shortDay(d.date)}</span>{' '}
              <span className="text-muted-foreground">
                {tapsText(d)}
                {unpaid > 0 && ` · ${duration(unpaid)} not paid`}
              </span>{' '}
              {d.inNow && <Badge variant="outline">In now</Badge>}
              {d.missingTapOut &&
                (d.accepted ? (
                  <Badge variant="secondary">Accepted by {d.accepted.by}</Badge>
                ) : (
                  <Badge className={NEEDS_A_LOOK}>Missing tap out</Badge>
                ))}
            </span>
            <span className="shrink-0 font-medium tabular-nums">{duration(d.paidSeconds)}</span>
          </li>
        )
      })}
    </ul>
  )
}
