'use client'

import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Printer, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { PayItem, PayLine, PayPeriodView, PremiumItem } from '@/lib/api/staff-pay'
import { manilaDate } from '@/lib/utils/manila-day'
import { cn } from '@/lib/utils'
import { daysText, duration, fullDay, money, periodText, rateText, shortDay } from './format'
import { aboutPremium, signed } from './premiums'

/** The summary of the place, everyone's payslip, or one person's. */
export type ToPrint = 'summary' | 'payslips' | PayLine

const PREPARED = 'Prepared from tapped hours. Please check before paying.'

/** Always black on white, whatever the theme. Printing leaves out the page behind it and the bar on top. */
const CSS = `
.pay-print { color-scheme: light; background: #e5e5e5; color: #000; }
.pay-print .paper { background: #fff; color: #000; }
.pay-print .paper * { border-color: #000; color: #000; }
.pay-print .paper .quiet { color: #333; }
@media print {
  @page { size: A4; margin: 14mm; }
  html, body { background: #fff !important; }
  body > *:not(.pay-print) { display: none !important; }
  .pay-print { position: static !important; overflow: visible !important; background: #fff !important; }
  .pay-print .bar { display: none !important; }
  .pay-print .papers { padding: 0 !important; }
  .pay-print .paper { width: auto !important; max-width: none !important; margin: 0 !important; padding: 0 !important; box-shadow: none !important; break-after: page; }
  .pay-print .paper:last-child { break-after: auto; }
  .pay-print tr, .pay-print tbody.one, .pay-print .keep { break-inside: avoid; }
  .pay-print thead { display: table-header-group; }
}`

/** Room for a line under each person. Only where there is something to put on it. */
const WIDE = '@media print { @page { size: A4 landscape; margin: 10mm; } }'

export function PrintView({ view, what, onClose }: { view: PayPeriodView; what: ToPrint; onClose: () => void }) {
  const isSummary = what === 'summary'
  const isWide = isSummary && usesPremiums(view)
  // Without pay there is nothing to put on a payslip
  const isPaid = (p: PayLine) => (view.hasFinalPay ? p.netCentavos : p.grossCentavos) !== null
  const people = what === 'payslips' ? view.people.filter(isPaid) : isSummary ? [] : [what]
  const title = isSummary
    ? `Staff pay ${view.from} to ${view.to}`
    : people.length === 1
      ? `Payslip ${people[0].name} ${view.from} to ${view.to}`
      : `Payslips ${view.from} to ${view.to}`

  return (
    <PrintShell title={title} isWide={isWide} canPrint={isSummary || people.length > 0} onClose={onClose}>
      {isSummary && <Summary view={view} />}
      {people.map((p) => (
        <Payslip key={p.memberId} view={view} person={p} />
      ))}
      {!isSummary && !people.length && <Paper>Nobody has pay in this period.</Paper>}
    </PrintShell>
  )
}

/** Papers over the whole screen, with a bar to print or close them. */
export function PrintShell(props: { title: string; isWide?: boolean; canPrint: boolean; onClose: () => void; children: React.ReactNode }) {
  const { title, onClose } = props
  // The browser offers the page's title as the PDF's name
  useEffect(() => {
    const before = document.title
    document.title = title
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', escape)
    return () => {
      document.title = before
      window.removeEventListener('keydown', escape)
    }
  }, [title, onClose])

  return createPortal(
    <div className="pay-print fixed inset-0 z-50 overflow-auto" role="dialog" aria-modal="true" aria-label={title}>
      <style>{props.isWide ? CSS + WIDE : CSS}</style>
      <div className="bar sticky left-0 top-0 z-10 flex items-center justify-between gap-2 border-b bg-card px-4 py-2 text-foreground">
        <p className="min-w-0 text-sm text-muted-foreground max-sm:hidden">To keep a file, pick &quot;Save as PDF&quot; as the printer.</p>
        <div className="flex gap-2">
          <Button autoFocus disabled={!props.canPrint} onClick={() => window.print()}>
            <Printer />
            Print
          </Button>
          <Button variant="outline" onClick={onClose}>
            <X />
            Close
          </Button>
        </div>
      </div>
      <div className="papers space-y-6 p-4 text-[13px] leading-snug sm:p-6">
        {props.children}
      </div>
    </div>,
    document.body,
  )
}

export const Paper = ({ wide, children }: { wide?: boolean; children: React.ReactNode }) => (
  <section className={cn('paper mx-auto w-full p-5 shadow sm:p-10', wide ? 'max-w-[297mm]' : 'max-w-[210mm]')}>{children}</section>
)

const usesPremiums = (view: PayPeriodView) => view.people.some((p) => p.premiums?.length)

/** Under a line of overtime, holidays, leave or lateness: days, hours and percentage. */
const premiumNote = (i: PremiumItem) =>
  [aboutPremium(i), i.missing ? 'Amount not known yet, so not in net pay' : i.typed && 'Typed by hand'].filter(Boolean).join(' · ') || null
/** The percentage is the difference with the first line, which can surprise: 25% for overtime. */
const isExtra = (i: PremiumItem) => i.percent !== null && !['HOLIDAY_NOT_WORKED', 'PAID_LEAVE'].includes(i.kind)
const PERCENTS = 'Percentages are what is added to the first line, so no hour is paid twice.'

function Heading({ view, title }: { view: PayPeriodView; title: string }) {
  const { record } = view
  const state = !record
    ? 'Not locked yet: can still change'
    : `${record.status === 'APPROVED' ? 'Locked' : 'Old version, locked'} ${manilaDate(record.lockedAt)}${record.version > 1 ? `, version ${record.version}` : ''}`
  return (
    <header className="mb-4 flex items-start justify-between gap-4 border-b-2 pb-3">
      <div className="min-w-0">
        <p className="break-words text-lg font-bold">{view.placeName}</p>
        <p>{title}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className="font-bold">{periodText(view)}</p>
        {view.paidOn && <p>Paid {fullDay(view.paidOn)}</p>}
        <p className="quiet">{state}</p>
      </div>
    </header>
  )
}

export const Line = (props: { name: string; amount: string; strong?: boolean; note?: string | null }) => (
  <tr className={props.strong ? 'border-t font-bold' : ''}>
    <td className="py-1 pr-4 align-top">
      {props.name}
      {props.note && <span className="quiet block text-[11px] font-normal">{props.note}</span>}
    </td>
    <td className="w-32 whitespace-nowrap py-1 text-right align-top tabular-nums">{props.amount}</td>
  </tr>
)

/** Lines that say nothing are left out: nothing taken, nothing typed, nothing unknown. */
const says = (i: PayItem) => i.employeeCentavos !== 0 || !!i.employerCentavos || !!i.typed || i.missing.length > 0

function noteOf(i: PayItem): string | null {
  if (i.employeeCentavos === null) return 'Amount not known yet, so not in net pay'
  return i.typed?.employee ? 'Typed by hand' : i.short
}

function Payslip({ view, person: p }: { view: PayPeriodView; person: PayLine }) {
  const items = p.items.filter(says)
  const premiums = p.premiums ?? []
  const added = items.filter((i) => i.direction === 'ADD')
  const taken = items.filter((i) => i.direction === 'TAKE')
  const employer = taken.filter((i) => i.employerCentavos)
  const unsure = [
    ...premiums.filter((i) => i.missing).map((i) => `${i.name} (${daysText(i.days)})`),
    ...items.filter((i) => i.employeeCentavos === null).map((i) => i.name),
  ]
  const amount = (i: PayItem) =>
    i.employeeCentavos === null ? '—' : money(i.direction === 'TAKE' ? -i.employeeCentavos || 0 : i.employeeCentavos)
  return (
    <Paper>
      <Heading view={view} title="Payslip" />
      <dl className="mb-4 grid grid-cols-2 gap-x-6 gap-y-1 [&_dt]:text-[11px]">
        <div>
          <dt className="quiet">Name</dt>
          <dd className="break-words font-bold">{p.name}</dd>
        </div>
        <div>
          <dt className="quiet">Employee code</dt>
          <dd>{p.employeeCode ?? '—'}</dd>
        </div>
        <div>
          <dt className="quiet">Days and hours</dt>
          <dd>
            {p.daysWorked} {p.daysWorked === 1 ? 'day' : 'days'}, {duration(p.paidSeconds)}
          </dd>
        </div>
        <div>
          <dt className="quiet">Rate</dt>
          {p.rates.map((r, i) => (
            <dd key={r.startsOn}>
              {rateText(r)}
              {i > 0 && ` from ${fullDay(r.startsOn)}`}
            </dd>
          ))}
          {!p.rates.length && <dd>—</dd>}
        </div>
      </dl>
      <table className="w-full border-collapse">
        <tbody>
          {view.hasFinalPay ? (
            <>
              {p.basicCentavos !== null && <Line name="Pay" amount={money(p.basicCentavos)} note={p.basicHow.join('; ')} />}
              {!!p.missed?.centavos && (
                <Line name="Taken off for days without taps" amount={money(-p.missed.centavos)} note={p.missed.days.map(shortDay).join(', ')} />
              )}
              {premiums.map((i) => (
                <Line key={i.key} name={i.name} amount={i.missing ? '—' : money(signed(i))} note={premiumNote(i)} />
              ))}
              {p.grossCentavos !== null && <Line name="Gross pay" amount={money(p.grossCentavos)} strong />}
              {[...added, ...taken].map((i) => (
                <Line key={i.benefitId} name={i.name} amount={amount(i)} note={noteOf(i)} />
              ))}
            </>
          ) : (
            <Line name="Estimated gross pay" amount={p.grossCentavos === null ? '—' : money(p.grossCentavos)} strong />
          )}
        </tbody>
        {view.hasFinalPay && p.netCentavos !== null && (
          <tfoot>
            <tr className="border-y-2 text-base font-bold">
              <td className="py-2">Net pay</td>
              <td className="whitespace-nowrap py-2 text-right tabular-nums">{money(p.netCentavos)}</td>
            </tr>
          </tfoot>
        )}
      </table>
      {employer.length > 0 && (
        <p className="mt-3">
          <span className="font-bold">Paid by the employer, not taken from pay:</span>{' '}
          {employer.map((i) => `${i.name} ${money(i.employerCentavos!)}`).join(', ')}
        </p>
      )}
      <div className="quiet mt-3 text-[11px]">
        {unsure.length > 0 && <p className="font-bold">Still to be added: {unsure.join(', ')}.</p>}
        {p.daysWithoutRate > 0 && (
          <p>
            {p.daysWithoutRate} worked {p.daysWithoutRate === 1 ? 'day has' : 'days have'} no rate and no pay here.
          </p>
        )}
        {premiums.some(isExtra) && <p>{PERCENTS}</p>}
        <p>
          {view.hasFinalPay ? view.notIncluded : 'Before deductions.'} {PREPARED}
        </p>
      </div>
      <Signatures names={['Prepared by', 'Received by']} />
    </Paper>
  )
}

export const Signatures = ({ names }: { names: string[] }) => (
  <div className="keep mt-12 grid grid-cols-2 gap-10">
    {names.map((n) => (
      <div key={n} className="flex justify-between gap-4 border-t pt-1 text-[11px]">
        <span>{n}</span>
        <span className="pr-10">Date</span>
      </div>
    ))}
  </div>
)

/** Under a person on the sheet: every line that makes their pay differ from the rate, with its small note. */
function linesUnder(p: PayLine): { key: string; name: string; amount: string; note: string | null }[] {
  return [
    ...(p.missed?.centavos
      ? [{ key: 'missed', name: 'Days without taps', amount: money(-p.missed.centavos), note: daysText(p.missed.days) }]
      : []),
    ...(p.premiums ?? []).map((i) => ({ key: i.key, name: i.name, amount: i.missing ? '—' : money(signed(i)), note: premiumNote(i) })),
    ...p.items.filter(says).map((i) => ({
      key: i.benefitId,
      name: i.name,
      amount: i.employeeCentavos === null ? '—' : money(i.direction === 'TAKE' ? -i.employeeCentavos || 0 : i.employeeCentavos),
      note: i.employeeCentavos === null ? 'not known yet' : i.typed?.employee ? 'Typed by hand' : null,
    })),
  ]
}

type Money = Pick<PayLine, 'grossCentavos' | 'additionsCentavos' | 'deductionsCentavos' | 'netCentavos' | 'employerCentavos'>
export const TH = 'border-b py-1 pl-2 text-right font-bold first:pl-0 first:text-left'
export const TD = 'whitespace-nowrap py-1 pl-2 text-right align-top tabular-nums first:whitespace-normal first:pl-0 first:text-left'

function Summary({ view }: { view: PayPeriodView }) {
  const { people, totals, hasFinalPay } = view
  const isWide = usesPremiums(view)
  const cells = (p: Money) =>
    (hasFinalPay
      ? [p.grossCentavos, p.additionsCentavos, p.deductionsCentavos, p.netCentavos, p.employerCentavos]
      : [p.grossCentavos]
    ).map((centavos, i) => (
      <td key={i} className={TD}>
        {centavos === null ? '—' : money(centavos)}
      </td>
    ))
  /** Pay by the rate, what was taken off for days without taps, and overtime, holidays, leave and lateness. */
  const partsOf = (p: PayLine) => [
    p.basicCentavos,
    (p.premiums ?? []).reduce((sum, i) => sum + signed(i), 0) - (p.missed?.centavos ?? 0),
  ]
  const parts = (list: PayLine[]) =>
    isWide &&
    [0, 1].map((n) => {
      const known = list.map((p) => partsOf(p)[n]).filter((c) => c !== null)
      return (
        <td key={n} className={TD}>
          {known.length ? money(known.reduce((sum, c) => sum + c, 0)) : '—'}
        </td>
      )
    })
  const kinds = new Map<string, { name: string; people: number; minutes: number; centavos: number; unknown: number }>()
  for (const p of people)
    for (const [n, i] of (p.premiums ?? []).entries()) {
      const k = kinds.get(i.kind) ?? { name: i.name, people: 0, minutes: 0, centavos: 0, unknown: 0 }
      if (p.premiums!.findIndex((x) => x.kind === i.kind) === n) k.people++
      k.minutes += i.minutes
      k.centavos += signed(i)
      k.unknown += i.missing ? 1 : 0
      kinds.set(i.kind, k)
    }
  const benefits = new Map<string, { name: string; isAdded: boolean; employee: number; employer: number; unknown: number }>()
  for (const i of people.flatMap((p) => p.items).filter(says)) {
    const b = benefits.get(i.benefitId) ?? { name: i.name, isAdded: i.direction === 'ADD', employee: 0, employer: 0, unknown: 0 }
    b.employee += i.employeeCentavos ?? 0
    b.employer += i.employerCentavos ?? 0
    b.unknown += i.missing.length ? 1 : 0
    benefits.set(i.benefitId, b)
  }
  const head = (names: string[]) => (
    <thead>
      <tr>
        {names.map((h) => (
          <th key={h} className={TH}>
            {h}
          </th>
        ))}
      </tr>
    </thead>
  )
  return (
    <Paper wide={isWide}>
      <Heading view={view} title="Staff pay, summary" />
      <div className="overflow-x-auto print:overflow-visible">
        <table className="w-full border-collapse text-[11px]">
          {head(['Name', 'Days', 'Hours', ...(hasFinalPay ? [...(isWide ? ['Pay', 'Overtime, leave, late'] : []), 'Gross', 'Added', 'Taken', 'Net pay', 'Employer share'] : ['Estimated gross'])])}
          {people.map((p) => {
            const lines = isWide ? linesUnder(p) : []
            return (
              <tbody key={p.memberId} className="one">
                <tr className={lines.length ? '' : 'border-b'}>
                  <td className={TD}>
                    <span className={isWide ? 'font-bold' : undefined}>{p.name}</span>
                    {p.employeeCode && <span className={cn('quiet', isWide && 'whitespace-nowrap')}> {p.employeeCode}</span>}
                  </td>
                  <td className={TD}>{p.daysWorked}</td>
                  <td className={TD}>{duration(p.paidSeconds)}</td>
                  {parts([p])}
                  {cells(p)}
                </tr>
                {lines.length > 0 && (
                  <tr className="border-b">
                    <td colSpan={10} className="quiet pb-1.5 pl-3 text-[10px] leading-snug">
                      {lines.map((l) => (
                        <span key={l.key} className="mr-4 inline-block">
                          {l.name} <b className="tabular-nums">{l.amount}</b>
                          {l.note && ` (${l.note})`}
                        </span>
                      ))}
                    </td>
                  </tr>
                )}
              </tbody>
            )
          })}
          <tbody>
            <tr className="border-b-2 font-bold">
              <td className={TD}>Everyone ({people.length})</td>
              <td className={TD}>{totals.daysWorked}</td>
              <td className={TD}>{duration(totals.paidSeconds)}</td>
              {parts(people)}
              {cells(totals)}
            </tr>
          </tbody>
        </table>
      </div>
      <div className={isWide ? 'mt-6 flex flex-wrap items-start gap-x-10 [&>table]:mt-0' : 'contents'}>
        {kinds.size > 0 && (
          <table className="keep w-full max-w-md border-collapse text-[11px]">
            {head(['Overtime, holidays, leave and lateness', 'People', 'Hours', 'Amount'])}
            <tbody>
              {[...kinds].map(([kind, k]) => (
                <tr key={kind} className="border-b">
                  <td className={TD}>
                    {k.name}
                    {k.unknown > 0 && <span className="quiet block">{k.unknown} not known yet</span>}
                  </td>
                  <td className={TD}>{k.people}</td>
                  <td className={TD}>{k.minutes ? duration(k.minutes * 60) : ''}</td>
                  <td className={TD}>{money(k.centavos)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {benefits.size > 0 && (
          <table className="keep mt-6 w-full max-w-md border-collapse text-[11px]">
            {head(['Benefits and deductions', 'Employees', 'Employer', 'Together'])}
            <tbody>
              {[...benefits].map(([id, b]) => (
                <tr key={id} className="border-b">
                  <td className={TD}>
                    {b.name}
                    {b.isAdded && ' (added)'}
                    {b.unknown > 0 && <span className="quiet block">Not known yet for {b.unknown}</span>}
                  </td>
                  <td className={TD}>{money(b.employee)}</td>
                  <td className={TD}>{money(b.employer)}</td>
                  <td className={TD}>{money(b.employee + b.employer)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="quiet mt-4 text-[11px]">
        {hasFinalPay && `Net pay. ${view.notIncluded} `}
        {PREPARED}
      </p>
      <Signatures names={['Prepared by', 'Checked by']} />
    </Paper>
  )
}
