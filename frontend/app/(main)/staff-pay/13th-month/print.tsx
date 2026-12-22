'use client'

import type { ThirteenthPayment, ThirteenthPerson } from '@/lib/api/staff-pay'
import { manilaDate } from '@/lib/utils/manila-day'
import { fullDay, money, periodText } from '../format'
import { Line, Paper, PrintShell, Signatures, TD, TH } from '../print'

/** The year as it is now, or one locked payment. */
export interface Sheet {
  year: number
  placeName: string
  notIncluded: string
  people: ThirteenthPerson[]
  payment: ThirteenthPayment | null
}

const PREPARED = 'Prepared from locked pay periods. Please check before paying.'
const amount = (centavos: number | null) => (centavos === null ? '—' : money(centavos))

/** The sheet of everyone, or a slip for each person who is paid. */
export function PrintThirteenth({ sheet, what, onClose }: { sheet: Sheet; what: 'sheet' | 'slips'; onClose: () => void }) {
  const people = sheet.people.filter((p) => p.now.centavos !== null)
  const title = `13th month ${sheet.year}${what === 'slips' && people.length === 1 ? ` ${people[0].name}` : ''}${sheet.payment ? ` payment ${sheet.payment.number}` : ''}`
  return (
    <PrintShell title={title} canPrint={what === 'sheet' || people.length > 0} onClose={onClose}>
      {what === 'sheet' ? <Everyone sheet={sheet} /> : people.map((p) => <Slip key={p.memberId} sheet={sheet} person={p} />)}
    </PrintShell>
  )
}

function Heading({ sheet, title }: { sheet: Sheet; title: string }) {
  const { payment } = sheet
  return (
    <header className="mb-4 flex items-start justify-between gap-4 border-b-2 pb-3">
      <div className="min-w-0">
        <p className="break-words text-lg font-bold">{sheet.placeName}</p>
        <p>{title}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className="font-bold">{payment ? `Paid ${fullDay(payment.paidOn)}` : sheet.year}</p>
        <p className="quiet">
          {payment
            ? `${payment.status === 'APPROVED' ? 'Locked' : 'Reopened, was locked'} ${manilaDate(payment.lockedAt)}, payment ${payment.number}`
            : 'Not locked yet: can still change'}
        </p>
      </div>
    </header>
  )
}

function Slip({ sheet, person: p }: { sheet: Sheet; person: ThirteenthPerson }) {
  const left = p.leftCentavos === null || p.now.centavos === null ? null : p.leftCentavos - p.now.centavos
  return (
    <Paper>
      <Heading sheet={sheet} title={`13th month ${sheet.year}`} />
      <dl className="mb-4 grid grid-cols-2 gap-x-6 gap-y-1 [&_dt]:text-[11px]">
        <div>
          <dt className="quiet">Name</dt>
          <dd className="break-words font-bold">{p.name}</dd>
        </div>
        <div>
          <dt className="quiet">Employee code</dt>
          <dd>{p.employeeCode ?? '—'}</dd>
        </div>
      </dl>
      <table className="w-full border-collapse">
        <tbody>
          {p.earlier && p.earlier.centavos !== null && (
            <Line name={`Basic pay before ${fullDay(p.earlier.before)}`} amount={money(p.earlier.centavos)} note="Typed by hand" />
          )}
          {p.earned.map((e) => (
            <Line key={e.from} name={`Basic pay ${periodText(e)}`} amount={amount(e.basicCentavos)} />
          ))}
          <Line name="Basic pay so far" amount={money(p.basicCentavos)} strong />
          <Line name="13th month so far" amount={amount(p.thirteenthCentavos)} note={p.missing ? 'Not known yet' : p.how.join('; ')} />
          {p.paidCentavos > 0 && <Line name="Paid before" amount={money(-p.paidCentavos)} />}
        </tbody>
        <tfoot>
          <tr className="border-y-2 text-base font-bold">
            <td className="py-2">
              This payment
              {p.now.typed && <span className="quiet block text-[11px] font-normal">Typed by hand</span>}
            </td>
            <td className="whitespace-nowrap py-2 text-right align-top tabular-nums">{amount(p.now.centavos)}</td>
          </tr>
        </tfoot>
      </table>
      <div className="quiet mt-3 text-[11px]">
        {left !== null && left > 0 && <p className="font-bold">Still to be paid: {money(left)}.</p>}
        <p>
          {sheet.notIncluded} {PREPARED}
        </p>
      </div>
      <Signatures names={['Prepared by', 'Received by']} />
    </Paper>
  )
}

function Everyone({ sheet }: { sheet: Sheet }) {
  const { people } = sheet
  const sum = (of: (p: ThirteenthPerson) => number | null) => money(people.reduce((n, p) => n + (of(p) ?? 0), 0))
  return (
    <Paper>
      <Heading sheet={sheet} title={`13th month ${sheet.year}, everyone`} />
      <div className="overflow-x-auto print:overflow-visible">
        <table className="w-full border-collapse text-[11px]">
          <thead>
            <tr>
              {['Name', 'Basic pay', '13th month', 'Paid before', sheet.payment ? 'This payment' : 'To pay now'].map((h) => (
                <th key={h} className={TH}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.memberId} className="border-b">
                <td className={TD}>
                  {p.name}
                  {p.employeeCode && <span className="quiet"> {p.employeeCode}</span>}
                  {p.missing && <span className="quiet block text-[10px]">Not known: {p.missing}</span>}
                  {p.now.typed && <span className="quiet block text-[10px]">Typed by hand</span>}
                </td>
                <td className={TD}>{money(p.basicCentavos)}</td>
                <td className={TD}>{amount(p.thirteenthCentavos)}</td>
                <td className={TD}>{money(p.paidCentavos)}</td>
                <td className={TD}>{amount(p.now.centavos)}</td>
              </tr>
            ))}
            <tr className="border-b-2 font-bold">
              <td className={TD}>Everyone ({people.length})</td>
              <td className={TD}>{sum((p) => p.basicCentavos)}</td>
              <td className={TD}>{sum((p) => p.thirteenthCentavos)}</td>
              <td className={TD}>{sum((p) => p.paidCentavos)}</td>
              <td className={TD}>{sum((p) => p.now.centavos)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="quiet mt-4 text-[11px]">
        {sheet.notIncluded} {PREPARED}
      </p>
      <Signatures names={['Prepared by', 'Checked by']} />
    </Paper>
  )
}
