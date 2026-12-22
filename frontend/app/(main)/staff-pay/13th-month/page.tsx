'use client'

import { Fragment, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { ChevronDown, Download, Lock, LockOpen, Printer } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { staffPayApi, ThirteenthPayment, ThirteenthPaymentView, ThirteenthView } from '@/lib/api/staff-pay'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { apiError } from '@/lib/hooks/use-staff'
import { canUsePay } from '@/lib/pay-access'
import { usePlaceConfig } from '@/lib/place-types'
import { manilaDate, manilaDay } from '@/lib/utils/manila-day'
import { cn } from '@/lib/utils'
import { AmountBox, HOW, Row } from '../amount-editor'
import { count, fullDay, money, periodText, saveFile } from '../format'
import { LockPayment, ReopenPayment } from './dialogs'
import { PrintThirteenth, type Sheet } from './print'

const WARN = 'rounded-xl border border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100'
const LOOK = 'text-amber-700 dark:text-amber-400'
type Person = ThirteenthView['people'][number]

export default function ThirteenthMonthPage() {
  const { data: profile } = useProfile()
  const { tenantId, config, isLoaded } = usePlaceConfig()
  if (!profile) return <p className="text-muted-foreground">Loading...</p>
  // The server refuses everyone else too
  if (!canUsePay(profile))
    return <p className="text-muted-foreground">Your login can&apos;t open staff pay. The owner can let you in.</p>
  if (!tenantId) return <p className="text-muted-foreground">Pick a place first.</p>
  if (!isLoaded || !config.features.staffPay) return <p className="text-muted-foreground">Loading...</p>
  return <Year key={tenantId} tenantId={tenantId} readOnly={(profile.role as string) === 'SUPER_ADMIN'} />
}

function Year({ tenantId, readOnly }: { tenantId: string; readOnly: boolean }) {
  const queryClient = useQueryClient()
  const [year, setYear] = useState(Number(manilaDay().slice(0, 4)))
  const [locking, setLocking] = useState(false)
  const [reopening, setReopening] = useState<ThirteenthPayment | null>(null)
  const [printing, setPrinting] = useState<{ sheet: Sheet; what: 'sheet' | 'slips' } | null>(null)
  const { data: view, error } = useQuery({
    queryKey: ['staff-pay', tenantId, 'thirteenth', year],
    queryFn: () => staffPayApi.thirteenth(year),
    staleTime: 0,
  })
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['staff-pay', tenantId] })
  const download = async (kind: 'csv' | 'xlsx', payment?: ThirteenthPayment) => {
    try {
      saveFile(await staffPayApi.thirteenthFile(kind, year, payment?.id), `13th-month-${year}${payment ? `-payment-${payment.number}` : ''}.${kind}`)
    } catch {
      toast.error('Could not download the file')
    }
  }
  const printPayment = async (payment: ThirteenthPayment, what: 'sheet' | 'slips') => {
    try {
      setPrinting({ sheet: sheetOf(await staffPayApi.thirteenthPayment(payment.id)), what })
    } catch (e) {
      toast.error(apiError(e, 'Could not open the payment'))
    }
  }
  const files = (label: string, payment?: ThirteenthPayment) => (
    <>
      <Menu
        icon={<Printer />}
        text="Print"
        label={`Print ${label}`}
        items={[
          ['Sheet of everyone', () => (payment ? printPayment(payment, 'sheet') : view && setPrinting({ sheet: { ...view, payment: null }, what: 'sheet' }))],
          ...(payment ? [['All slips, one per page', () => printPayment(payment, 'slips')] as [string, () => void]] : []),
        ]}
      />
      <Menu
        icon={<Download />}
        text="Download"
        label={`Download ${label}`}
        items={[
          ['Excel file', () => download('xlsx', payment)],
          ['CSV, one row per person', () => download('csv', payment)],
        ]}
      />
    </>
  )
  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title="13th month"
        about="Basic pay earned in the year, divided by 12. Please check before paying."
        back={{ name: 'Staff pay', href: '/staff-pay' }}
        action={!!view?.people.length && <div className="flex flex-wrap gap-2">{files(`the 13th month of ${year}`)}</div>}
      />
      {error ? (
        <p className="text-destructive">{apiError(error, 'Could not load the 13th month. Refresh the page to try again.')}</p>
      ) : !view ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : (
        <>
          <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger className="w-40" aria-label="Year">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {view.years.map((y) => (
                <SelectItem key={y} value={String(y)}>
                  {y}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {view.notices.length > 0 && (
            <section aria-label="To know" className={cn(WARN, 'space-y-1 p-4 text-sm')}>
              {view.notices.map((n) => (
                <p key={n}>{n}</p>
              ))}
            </section>
          )}
          {readOnly && (
            <p className="text-sm text-muted-foreground">You can only look here. View the place as its owner to help.</p>
          )}
          {!readOnly && view.people.length > 0 && (
            <section aria-label="Lock" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
              <div className="min-w-0">
                <h2 className="font-semibold">To pay now: {money(view.totals.nowCentavos)}</h2>
                <p className="text-sm text-muted-foreground">
                  Paying only a part? Change the amounts below first. The rest stays for the next payment.
                </p>
              </div>
              <Button disabled={!view.people.some((p) => !!p.now.centavos)} onClick={() => setLocking(true)}>
                <Lock />
                Lock payment
              </Button>
            </section>
          )}
          {view.people.length === 0 ? (
            <p className="text-muted-foreground">Nobody has pay in {year}.</p>
          ) : (
            <section aria-label="13th month per person" className="space-y-2">
              <People view={view} onSaved={readOnly ? undefined : refresh} onPrint={(p) => setPrinting({ sheet: { ...view, people: [p], payment: null }, what: 'slips' })} />
              <p className="text-sm text-muted-foreground">
                {view.notIncluded} Overtime, night and holiday extras and allowances don&apos;t count as basic pay.
              </p>
            </section>
          )}
          {view.payments.length > 0 && (
            <section aria-label="Payments">
              <h2 className="mb-2 text-lg font-semibold">Payments</h2>
              <ul className="divide-y rounded-xl border bg-card">
                {view.payments.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0 text-sm">
                      <p className="flex flex-wrap items-center gap-2 text-base font-semibold">
                        {money(p.totalCentavos)}
                        <Badge variant={p.status === 'APPROVED' ? 'secondary' : 'outline'}>{p.status === 'APPROVED' ? 'Locked' : 'Reopened'}</Badge>
                      </p>
                      <p>
                        Payment {p.number}, paid {fullDay(p.paidOn)} to {count(p.people, 'person', 'people')}
                      </p>
                      <p className="text-muted-foreground">
                        Locked {manilaDate(p.lockedAt)} by {p.lockedBy}
                      </p>
                      {p.reopenedAt && (
                        <p className="text-muted-foreground">
                          Reopened {manilaDate(p.reopenedAt)} by {p.reopenedBy}: {p.reopenReason}. It doesn&apos;t count as paid.
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {files(`payment ${p.number}`, p)}
                      {!readOnly && p.status === 'APPROVED' && (
                        <Button variant="outline" aria-label={`Reopen payment ${p.number}`} onClick={() => setReopening(p)}>
                          <LockOpen />
                          Reopen
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      {locking && view && <LockPayment view={view} onDone={refresh} onClose={() => setLocking(false)} />}
      {reopening && <ReopenPayment payment={reopening} onDone={refresh} onClose={() => setReopening(null)} />}
      {printing && <PrintThirteenth sheet={printing.sheet} what={printing.what} onClose={() => setPrinting(null)} />}
    </div>
  )
}

const sheetOf = (p: ThirteenthPaymentView): Sheet => ({ year: p.year, placeName: p.placeName, notIncluded: p.notIncluded, people: p.lines, payment: p })

function Menu(props: { icon: React.ReactNode; text: string; label: string; items: [string, () => void][] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" aria-label={props.label}>
          {props.icon}
          {props.text}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {props.items.map(([name, run]) => (
          <DropdownMenuItem key={name} onClick={run}>
            {name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const amount = (centavos: number | null) => (centavos === null ? '—' : money(centavos))

/** A table on a computer, cards on a phone. How it was worked out is one click away. */
function People({ view, onSaved, onPrint }: { view: ThirteenthView; onSaved?: () => void; onPrint: (p: Person) => void }) {
  const [open, setOpen] = useState<string | null>(null)
  const { people, totals } = view
  const name = (p: Person) => (
    <button
      type="button"
      aria-expanded={open === p.memberId}
      onClick={() => setOpen((now) => (now === p.memberId ? null : p.memberId))}
      className="flex min-h-11 w-full items-center gap-2 text-left font-semibold"
    >
      <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open === p.memberId && 'rotate-180')} />
      <span className="min-w-0 break-words">{p.name}</span>
    </button>
  )
  const now = (p: Person) => (
    <>
      {amount(p.now.centavos)}
      {p.missing && p.now.centavos === null && <span className={cn('block text-xs font-medium', LOOK)}>Something to type</span>}
      {p.now.typed && <span className="block text-xs font-medium text-muted-foreground">Typed by hand</span>}
    </>
  )
  const detail = (p: Person) => <Detail year={view.year} person={p} onSaved={onSaved} onPrint={() => onPrint(p)} />
  return (
    <>
      <div className="hidden rounded-xl border bg-card md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Person</TableHead>
              <TableHead className="text-right">Basic pay</TableHead>
              <TableHead className="text-right">13th month</TableHead>
              <TableHead className="text-right">Paid</TableHead>
              <TableHead className="pr-4 text-right">To pay now</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {people.map((p) => (
              <Fragment key={p.memberId}>
                <TableRow>
                  <TableCell className="whitespace-normal py-1 pl-4">{name(p)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(p.basicCentavos)}</TableCell>
                  <TableCell className="text-right tabular-nums">{amount(p.thirteenthCentavos)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(p.paidCentavos)}</TableCell>
                  <TableCell className="pr-4 text-right font-semibold tabular-nums">{now(p)}</TableCell>
                </TableRow>
                {open === p.memberId && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={5} className="whitespace-normal bg-muted/40 px-4 py-2">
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
              <TableCell className="text-right tabular-nums">{money(totals.basicCentavos)}</TableCell>
              <TableCell className="text-right tabular-nums">{money(totals.thirteenthCentavos)}</TableCell>
              <TableCell className="text-right tabular-nums">{money(totals.paidCentavos)}</TableCell>
              <TableCell className="pr-4 text-right font-bold tabular-nums">{money(totals.nowCentavos)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>
      <ul className="space-y-3 md:hidden">
        {people.map((p) => (
          <li key={p.memberId} className="rounded-xl border bg-card px-4 pb-3 pt-1">
            {name(p)}
            <dl className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Basic pay</dt>
              <dd className="text-right tabular-nums">{money(p.basicCentavos)}</dd>
              <dt className="text-muted-foreground">13th month</dt>
              <dd className="text-right tabular-nums">{amount(p.thirteenthCentavos)}</dd>
              <dt className="text-muted-foreground">Paid</dt>
              <dd className="text-right tabular-nums">{money(p.paidCentavos)}</dd>
              <dt className="text-muted-foreground">To pay now</dt>
              <dd className="text-right font-semibold tabular-nums">{now(p)}</dd>
            </dl>
            {open === p.memberId && <div className="mt-3 border-t pt-1">{detail(p)}</div>}
          </li>
        ))}
        <li className="rounded-xl border bg-muted/50 px-4 py-3 text-sm">
          <p className="font-semibold">Everyone</p>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">13th month</dt>
            <dd className="text-right tabular-nums">{money(totals.thirteenthCentavos)}</dd>
            <dt className="text-muted-foreground">Paid</dt>
            <dd className="text-right tabular-nums">{money(totals.paidCentavos)}</dd>
            <dt className="text-muted-foreground">To pay now</dt>
            <dd className="text-right font-bold tabular-nums">{money(totals.nowCentavos)}</dd>
          </dl>
        </li>
      </ul>
    </>
  )
}

function Detail({ year, person: p, onSaved, onPrint }: { year: number; person: Person; onSaved?: () => void; onPrint: () => void }) {
  const { memberId, earlier, now } = p
  const typedBy = (typed: { by: string; at: string } | null) =>
    !onSaved && typed && (
      <p className={HOW}>
        Typed by hand by {typed.by}, {manilaDate(typed.at)}
      </p>
    )
  return (
    <>
      <ul className="divide-y text-sm" aria-label={`13th month of ${p.name}`}>
        {earlier && (
          <Row name={`Basic pay earned before ${fullDay(earlier.before)}`} amount={earlier.centavos === null ? 'Type it' : money(earlier.centavos)}>
            <p className={HOW}>
              Earned in {year} before Tap1k worked out their pay, without overtime and allowances.
              {!p.startsOn && ' Their start date is not known: type 0 if they started later.'}
            </p>
            {earlier.old && (
              <p className={cn('mt-0.5 text-sm', LOOK)}>
                {money(earlier.old.centavos)} was typed for before {fullDay(earlier.old.before)}. Their first pay period changed, so type it again.
              </p>
            )}
            {typedBy(earlier.typed)}
            {onSaved && (
              <div className="mt-1">
                <AmountBox
                  key={`${earlier.before}${earlier.centavos}${earlier.typed?.at}`}
                  personName={p.name}
                  name="Basic pay earned before"
                  label={`Before ${fullDay(earlier.before)}`}
                  max={20_000_000}
                  now={{ employee: earlier.centavos, employer: null, typed: earlier.typed && { employee: true, employer: false, ...earlier.typed } }}
                  withEmployer={false}
                  mustType={earlier.centavos === null}
                  resetText="Remove the typed amount"
                  save={({ employeeCentavos }) => staffPayApi.saveEarlierBasic({ year, memberId, centavos: employeeCentavos })}
                  onSaved={onSaved}
                />
              </div>
            )}
          </Row>
        )}
        <Row name="Basic pay from locked periods" amount={money(p.earned.reduce((n, e) => n + (e.basicCentavos ?? 0), 0))}>
          {p.earned.length > 0 && (
            <details>
              <summary className="flex min-h-9 w-fit cursor-pointer items-center text-sm font-semibold text-muted-foreground">{count(p.earned.length, 'pay period')}</summary>
              <ul className="space-y-1 pb-1 text-sm text-muted-foreground">
                {p.earned.map((e) => (
                  <li key={e.from} className="flex justify-between gap-3">
                    <span>{periodText(e)}</span>
                    <span className="tabular-nums">{amount(e.basicCentavos)}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Row>
        <Row name="13th month" amount={amount(p.thirteenthCentavos)} strong>
          {p.missing && <p className={cn('mt-0.5 text-sm', LOOK)}>{p.missing}</p>}
          {p.how.map((h) => (
            <p key={h} className={HOW}>
              {h}
            </p>
          ))}
        </Row>
        {p.paidCentavos > 0 && <Row name="Already paid" amount={money(-p.paidCentavos)} />}
        <Row name="To pay now" amount={now.centavos === null ? 'Type it' : money(now.centavos)} strong>
          {now.typed && now.calculatedCentavos !== null && <p className={HOW}>Calculated: {money(now.calculatedCentavos)}</p>}
          {typedBy(now.typed)}
          {onSaved && (
            <div className="mt-1">
              <AmountBox
                key={`${now.centavos}${now.typed?.at}`}
                personName={p.name}
                name="13th month to pay now"
                label="This payment"
                now={{ employee: now.centavos, employer: null, typed: now.typed && { employee: true, employer: false, ...now.typed } }}
                withEmployer={false}
                mustType={false}
                resetText={now.calculatedCentavos === null ? 'Remove the typed amount' : 'Go back to the calculated amount'}
                save={({ employeeCentavos }) => staffPayApi.saveThirteenth({ year, memberId, centavos: employeeCentavos })}
                onSaved={onSaved}
              />
            </div>
          )}
        </Row>
        {p.notLockedCentavos > 0 && (
          <li className="py-2.5 text-muted-foreground">
            Not locked yet: {money(p.notLockedCentavos)} basic pay as it looks now.
            {p.estimateCentavos !== null && ` With that, the 13th month so far would be about ${money(p.estimateCentavos)}.`}
          </li>
        )}
      </ul>
      {now.centavos !== null && (
        <Button variant="outline" size="sm" aria-label={`Slip of ${p.name}`} onClick={onPrint}>
          <Printer />
          Slip
        </Button>
      )}
    </>
  )
}
