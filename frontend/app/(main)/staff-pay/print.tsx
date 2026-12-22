'use client'

import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Printer, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { PayItem, PayLine, PayPeriodView, PremiumItem } from '@/lib/api/staff-pay'
import { manilaDate } from '@/lib/utils/manila-day'
import { cn } from '@/lib/utils'
import { count, daysText, duration, fullDay, money, periodText, rateText, shortDay } from './format'
import { aboutPremium, signed } from './premiums'
import { aboutTime, addUp, type Cell, type PaySheet, paySheet, plain, type SheetColumn } from './sheet-columns'

/** The summary of the place, everyone's payslip, or one person's. */
export type ToPrint = 'summary' | 'payslips' | PayLine

const PREPARED = 'Prepared from tapped hours. Please check before paying.'

/** Always black on white, whatever the theme. Printing leaves out the page behind it and the bar on top. */
const CSS = `
.pay-print { color-scheme: light; background: #e5e5e5; color: #000; }
.pay-print .paper { background: #fff; color: #000; }
.pay-print .paper * { border-color: #000; color: #000; }
.pay-print .paper .quiet { color: #333; }
.pay-print .paper .soft { border-color: #999; }
@media print {
  @page { size: A4; margin: 14mm; }
  html, body { background: #fff !important; }
  body > *:not(.pay-print) { display: none !important; }
  .pay-print { position: static !important; overflow: visible !important; background: #fff !important; }
  .pay-print .bar { display: none !important; }
  .pay-print .papers { padding: 0 !important; }
  .pay-print .paper { width: auto !important; max-width: none !important; margin: 0 !important; padding: 0 !important; box-shadow: none !important; break-after: page; }
  .pay-print .paper:last-child { break-after: auto; }
  .pay-print tr, .pay-print .keep { break-inside: avoid; }
  .pay-print thead { display: table-header-group; }
}`

/** Only when the payroll sheet has more columns than fit on a standing page. */
const WIDE = '@media print { @page { size: A4 landscape; margin: 10mm; } }'

export function PrintView({ view, what, onClose }: { view: PayPeriodView; what: ToPrint; onClose: () => void }) {
  const isSummary = what === 'summary'
  const sheet = isSummary ? paySheet(view) : null
  // Without pay there is nothing to put on a payslip
  const isPaid = (p: PayLine) => (view.hasFinalPay ? p.netCentavos : p.grossCentavos) !== null
  const people = what === 'payslips' ? view.people.filter(isPaid) : isSummary ? [] : [what]
  const title = isSummary
    ? `Staff pay ${view.from} to ${view.to}`
    : people.length === 1
      ? `Payslip ${people[0].name} ${view.from} to ${view.to}`
      : `Payslips ${view.from} to ${view.to}`

  return (
    <PrintShell title={title} isWide={sheet?.isWide} canPrint={isSummary || people.length > 0} onClose={onClose}>
      {sheet && <Summary view={view} sheet={sheet} />}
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
  <div className="keep mt-10 grid grid-cols-2 gap-10">
    {names.map((n) => (
      <div key={n} className="flex justify-between gap-4 border-t pt-1 text-xs">
        <span>{n}</span>
        <span className="pr-10">Date</span>
      </div>
    ))}
  </div>
)

export const TH = 'border-b py-1 pl-2 text-right font-bold first:pl-0 first:text-left'
export const TD = 'whitespace-nowrap py-1 pl-2 text-right align-top tabular-nums first:whitespace-normal first:pl-0 first:text-left'

const GROUPS = { EARNED: 'Earned', TAKEN: 'Taken off' }
/** The line between what is earned, what is taken off, and the net pay. */
const EDGE = 'border-l pl-1.5'
const HEAD = 'border-b-2 px-1 pb-1 align-bottom font-bold leading-tight'
const CELL = 'whitespace-nowrap px-1 py-1 text-right align-top tabular-nums'

/** An amount, a quiet dash for nothing, and in words what someone still has to type. */
function Amount({ cell }: { cell: Cell }) {
  if (cell.unknown && !cell.centavos) return <b>to type</b>
  if (!cell.centavos) return <span className="quiet">–</span>
  return (
    <>
      {plain(cell.centavos)}
      {cell.unknown > 0 && <b className="block">+ {cell.unknown} to type</b>}
    </>
  )
}

/** The payroll register: one line for each person, one column for each thing, and room to sign. */
function Summary({ view, sheet }: { view: PayPeriodView; sheet: PaySheet }) {
  const { people, totals, hasFinalPay } = view
  const { columns, widths, others, employer } = sheet
  const isStart = (i: number) => i > 0 && columns[i].group !== columns[i - 1].group
  const groups = (['EARNED', 'TAKEN'] as const).map((g) => ({ name: GROUPS[g], span: columns.filter((c) => c.group === g).length })).filter((g) => g.span)
  const hasUnknown = [...columns.flatMap((c) => people.map(c.of)), ...employer.map((e) => e.cell)].some((c) => c.unknown)
  const width = widths.name + widths.columns.reduce((n, w) => n + w, 0) + widths.net + widths.signature
  const payOf = (p: PayLine, c: SheetColumn) => {
    const hasNoPay = c.key === 'pay' && (hasFinalPay ? p.basicCentavos : p.grossCentavos) === null
    return (
      <>
        {hasNoPay ? <b>no rate</b> : <Amount cell={c.of(p)} />}
        {c.key === 'pay' && !hasNoPay && p.daysWithoutRate > 0 && <b className="block whitespace-normal">{count(p.daysWithoutRate, 'day')} no rate</b>}
      </>
    )
  }
  return (
    <Paper wide={sheet.isWide}>
      <Heading view={view} title="Payroll sheet" />
      <div className="overflow-x-auto print:overflow-visible">
        <table className="w-full table-fixed border-collapse text-xs" style={{ minWidth: width }}>
          <colgroup>
            <col style={{ width: widths.name }} />
            {columns.map((c, i) => (
              <col key={c.key} style={{ width: widths.columns[i] }} />
            ))}
            {hasFinalPay && <col style={{ width: widths.net }} />}
            <col />
          </colgroup>
          <thead>
            {hasFinalPay && (
              <tr>
                <td />
                {groups.map((g, i) => (
                  <th key={g.name} scope="colgroup" colSpan={g.span} className={cn('px-1 pb-1 text-left text-[13px] font-bold', i > 0 && EDGE)}>
                    {g.name}
                  </th>
                ))}
                <td className={EDGE} />
                <td className="border-l" />
              </tr>
            )}
            <tr>
              <th scope="col" className={cn(HEAD, 'pl-0 text-left')}>
                Name
              </th>
              {columns.map((c, i) => (
                <th key={c.key} scope="col" className={cn(HEAD, 'break-words text-right', isStart(i) && EDGE)}>
                  {c.label}
                </th>
              ))}
              {hasFinalPay && (
                <th scope="col" className={cn(HEAD, EDGE, 'text-right text-[13px]')}>
                  Net pay
                </th>
              )}
              <th scope="col" className={cn(HEAD, 'border-l pl-2 text-left')}>
                Signature
              </th>
            </tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.memberId} className="soft border-b">
                <td className="break-words py-1 pr-1 align-top">
                  <span className="font-bold">{p.name}</span>
                  <span className="quiet block">
                    {aboutTime(p)}
                  </span>
                </td>
                {columns.map((c, i) => (
                  <td key={c.key} className={cn(CELL, isStart(i) && EDGE, c.isTotal && 'font-bold')}>
                    {payOf(p, c)}
                  </td>
                ))}
                {hasFinalPay && (
                  <td className={cn(CELL, EDGE, 'text-[13px] font-bold')}>{p.netCentavos === null ? 'not known' : plain(p.netCentavos)}</td>
                )}
                <td className="border-l" />
              </tr>
            ))}
            <tr className="border-y-2 font-bold">
              <td className="py-1 pr-1 align-top">
                Everyone ({people.length})
                <span className="quiet block font-normal">{aboutTime(totals)}</span>
              </td>
              {columns.map((c, i) => (
                <td key={c.key} className={cn(CELL, isStart(i) && EDGE)}>
                  <Amount cell={addUp(people.map(c.of))} />
                </td>
              ))}
              {hasFinalPay && <td className={cn(CELL, EDGE, 'text-[13px]')}>{plain(totals.netCentavos)}</td>}
              <td className="border-l" />
            </tr>
          </tbody>
        </table>
      </div>
      {/* Never the lines to sign alone on a page */}
      <div className="keep">
        <div className="mt-4 flex flex-wrap items-start justify-between gap-x-10 gap-y-4 text-xs">
          {employer.length > 0 && (
            <table className="border-collapse">
              <thead>
                <tr>
                  <th colSpan={2} className="border-b pb-1 text-left font-bold">
                    The employer also pays
                    <span className="quiet block font-normal">On top of the pay, not taken from anyone</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {employer.map((e) => (
                  <tr key={e.name} className="soft border-b">
                    <td className="py-0.5 pr-8">{e.name}</td>
                    <td className="whitespace-nowrap py-0.5 text-right tabular-nums">
                      <Amount cell={e.cell} />
                    </td>
                  </tr>
                ))}
                {employer.length > 1 && (
                  <tr className="font-bold">
                    <td className="py-0.5 pr-8">Total</td>
                    <td className="whitespace-nowrap py-0.5 text-right tabular-nums">
                      <Amount cell={addUp(employer.map((e) => e.cell))} />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
          <div className="min-w-64 max-w-xl flex-1 space-y-1">
            {others.map((o) => (
              <p key={o.group}>
                <b>Other, {GROUPS[o.group].toLowerCase()}:</b>{' '}
                {o.items
                  .map((i) => `${i.name} ${[i.cell.centavos && plain(i.cell.centavos), i.cell.unknown && `${i.cell.unknown} to type`].filter(Boolean).join(' + ')} (${count(i.people, 'person', 'people')})`)
                  .join(', ')}
                . Each person&apos;s own is on the payslip.
              </p>
            ))}
            {hasUnknown && (
              <p>
                <b>to type:</b> the amount is not known yet, so it is not in the totals{hasFinalPay && ' or the net pay'}.
              </p>
            )}
            <p className="quiet">
              Amounts are in pesos.
              {columns.some((c) => c.group === 'TAKEN') && ' Net pay is what is earned, less what is taken off.'}
              {!hasFinalPay && ' Before deductions.'}
            </p>
            <p className="quiet">
              {hasFinalPay && `${view.notIncluded} `}
              {PREPARED}
            </p>
          </div>
        </div>
        <Signatures names={['Prepared by', 'Checked by']} />
      </div>
    </Paper>
  )
}
