import { type PayItem, type PayLine, type PayPeriodView, type PremiumKind, TAX } from '@/lib/api/staff-pay'
import { count, duration } from './format'
import { signed } from './premiums'

/** The printed payroll sheet: which columns it has, what is in them, and which way the paper lies. */

/** `unknown`: how many amounts someone still has to type. They are in no total. */
export interface Cell {
  centavos: number
  unknown: number
}
export interface SheetColumn {
  key: string
  label: string
  group: 'EARNED' | 'TAKEN'
  isTotal?: boolean
  of: (p: PayLine) => Cell
}
export interface PaySheet {
  columns: SheetColumn[]
  isWide: boolean
  /** In px at the size it is printed. The signature gets what is left. */
  widths: { name: number; columns: number[]; net: number; signature: number }
  /** What is together in an "Other" column. */
  others: { group: SheetColumn['group']; items: { name: string; people: number; cell: Cell }[] }[]
  /** On top of the pay, never taken from anyone. */
  employer: { name: string; cell: Cell }[]
}

const NOTHING: Cell = { centavos: 0, unknown: 0 }
export const addUp = (cells: Cell[]): Cell =>
  cells.reduce((sum, c) => ({ centavos: sum.centavos + c.centavos, unknown: sum.unknown + c.unknown }), NOTHING)
const says = (c: Cell) => c.centavos !== 0 || c.unknown > 0

/** The column has the peso sign for all of them, so the amounts stay short. */
export const plain = (centavos: number) =>
  (centavos / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Under a name: "005 · 9 days, 71h 29m" */
export const aboutTime = (p: { employeeCode?: string | null; daysWorked: number; paidSeconds: number }) =>
  `${p.employeeCode ? `${p.employeeCode} · ` : ''}${count(p.daysWorked, 'day')}, ${duration(p.paidSeconds)}`

const EXTRAS: PremiumKind[] = ['OVERTIME', 'NIGHT', 'REST_DAY', 'SPECIAL_DAY', 'REGULAR_HOLIDAY']
const LEAVE: PremiumKind[] = ['HOLIDAY_NOT_WORKED', 'PAID_LEAVE']

const premiumsOf = (p: PayLine, isIn: (kind: PremiumKind) => boolean) =>
  addUp((p.premiums ?? []).filter((i) => isIn(i.kind)).map((i) => ({ centavos: signed(i), unknown: i.missing ? 1 : 0 })))

const shareOf = (i: PayItem): Cell => ({ centavos: i.employeeCentavos ?? 0, unknown: i.employeeCentavos === null ? 1 : 0 })
const itemOf = (p: PayLine, id: string) => addUp(p.items.filter((i) => i.benefitId === id).map(shareOf))

/** SSS, PhilHealth and Pag-IBIG first, then the place's own, then the tax: the order it is worked out in. */
const OFFICIAL = ['sss', 'philhealth', 'pagibig']
const rank = (i: PayItem) => (i.benefitId === TAX ? 9 : i.official ? OFFICIAL.indexOf(i.official) : 5)

/** Paper less its margins (A4 at 96 dots an inch). */
const PORTRAIT = 687
const LANDSCAPE = 1040
const SIGNATURE = { portrait: 130, landscape: 92 }

/** About how wide a text is in the app's font at 12px, bold. A bit too much is fine: the signature gets what is left. */
const CHARS: [RegExp, number][] = [[/[.,ijlI' ]/, 3.3], [/[-ftrs]/, 5.2], [/[mwMW]/, 11], [/[\dA-Z]/, 7.6]]
const textWidth = (text: string) => [...text].reduce((n, c) => n + (CHARS.find(([is]) => is.test(c))?.[1] ?? 6.9), 0)
const widthOf = (label: string, cells: Cell[]) =>
  Math.ceil(
    9 + Math.max(
      ...label.split(' ').map(textWidth),
      ...cells.map((c) => textWidth(plain(c.centavos))),
      cells.some((c) => c.unknown) ? textWidth('+ 1 to type') : 0,
    ),
  )

export function paySheet(view: PayPeriodView): PaySheet {
  const { people } = view
  const column = (group: SheetColumn['group'], key: string, label: string, of: SheetColumn['of']): SheetColumn => ({ group, key, label, of })
  const isSaid = (c: SheetColumn) => people.some((p) => says(c.of(p)))
  const sumOf = (c: SheetColumn) => addUp(people.map(c.of))

  const worked = view.hasFinalPay
    ? [
        column('EARNED', 'extras', 'Overtime and extras', (p) => premiumsOf(p, (k) => EXTRAS.includes(k))),
        column('EARNED', 'leave', 'Leave and holidays', (p) => premiumsOf(p, (k) => LEAVE.includes(k))),
        // Everything else, so no kind can ever be left out of the sheet
        column('EARNED', 'late', 'Late and absent', (p) =>
          addUp([premiumsOf(p, (k) => !EXTRAS.includes(k) && !LEAVE.includes(k)), { centavos: -(p.missed?.centavos ?? 0) || 0, unknown: 0 }]),
        ),
      ].filter(isSaid)
    : []
  const pay = column('EARNED', 'pay', view.hasFinalPay ? 'Pay' : 'Estimated pay', (p) => ({
    centavos: (view.hasFinalPay ? p.basicCentavos : p.grossCentavos) ?? 0,
    unknown: 0,
  }))

  const all = view.hasFinalPay ? people.flatMap((p) => p.items) : []
  const first = [...new Map(all.map((i) => [i.benefitId, i])).values()].sort((a, b) => rank(a) - rank(b))
  const benefits = first
    .map((i) => ({ ...column(i.direction === 'ADD' ? 'EARNED' : 'TAKEN', i.benefitId, i.name, (p) => itemOf(p, i.benefitId)), isOwn: rank(i) === 5 }))
    .filter(isSaid)

  /** The columns with these benefits together in "Other". */
  const columnsWith = (hidden: SheetColumn[], hasTotals: boolean): SheetColumn[] =>
    (['EARNED', 'TAKEN'] as const).flatMap((group) => {
      const together = hidden.filter((c) => c.group === group)
      const own = benefits.filter((c) => c.group === group && !together.includes(c))
      // The tax stays last
      const tax = own.filter((c) => c.key === TAX)
      const list = [
        ...(group === 'EARNED' ? [pay, ...worked] : []),
        ...own.filter((c) => c.key !== TAX),
        ...(together.length ? [column(group, `other-${group}`, 'Other', (p) => addUp(together.map((c) => c.of(p))))] : []),
        ...tax,
      ]
      // One column is its own total, and without deductions the net pay is the total
      const needsTotal = hasTotals && list.length > 1 && (group === 'TAKEN' || benefits.some((c) => c.group === 'TAKEN'))
      return needsTotal ? [...list, { ...column(group, `total-${group}`, 'Total', (p) => addUp(list.map((c) => c.of(p)))), isTotal: true }] : list
    })

  // A long name goes on over more lines, what is under it stays on one
  const name = Math.ceil(
    8 + Math.min(180, Math.max(100, textWidth(aboutTime(view.totals)), ...people.flatMap((p) => [textWidth(aboutTime(p)), ...p.name.split(' ').map(textWidth)]))),
  )
  const net = view.hasFinalPay
    ? widthOf('Net pay', [...people.map((p) => ({ centavos: p.netCentavos ?? 0, unknown: 0 })), { centavos: view.totals.netCentavos, unknown: 0 }]) + 8
    : 0
  const measured = (columns: SheetColumn[]) => {
    const widths = columns.map((c) => widthOf(c.label, [...people.map(c.of), sumOf(c)]))
    return { columns, widths, used: name + net + widths.reduce((n, w) => n + w, 0) }
  }

  // Amounts still to type keep their own column the longest, then the biggest ones
  const smallest = benefits
    .filter((c) => c.isOwn)
    .map((c) => ({ c, sum: addUp(people.map((p) => { const x = c.of(p); return { centavos: Math.abs(x.centavos), unknown: x.unknown } })) }))
    .sort((a, b) => Number(a.sum.unknown > 0) - Number(b.sum.unknown > 0) || a.sum.centavos - b.sum.centavos)
    .map((x) => x.c)
  const isPair = (list: SheetColumn[]) => list.filter((c) => list.filter((x) => x.group === c.group).length > 1)

  let hidden: SheetColumn[] = []
  let layout = measured(columnsWith(hidden, true))
  const isWide = layout.used + SIGNATURE.portrait > PORTRAIT
  const room = isWide ? LANDSCAPE - SIGNATURE.landscape : PORTRAIT - SIGNATURE.portrait
  // First without the two totals, as every amount is still there. Then the smallest together, and the totals back if they fit
  if (layout.used > room) layout = measured(columnsWith(hidden, false))
  for (let n = 2; n <= smallest.length && layout.used > room; n++) {
    hidden = isPair(smallest.slice(0, n))
    layout = measured(columnsWith(hidden, false))
  }
  const whole = measured(columnsWith(hidden, true))
  if (whole.used <= room) layout = whole

  const others = (['EARNED', 'TAKEN'] as const)
    .map((group) => ({
      group,
      items: hidden.filter((c) => c.group === group).map((c) => ({ name: c.label, people: people.filter((p) => says(c.of(p))).length, cell: sumOf(c) })),
    }))
    .filter((o) => o.items.length)

  const employer = first
    .map((i) => ({
      name: i.name,
      cell: addUp(
        all
          .filter((x) => x.benefitId === i.benefitId)
          .map((x) => ({ centavos: x.employerCentavos ?? 0, unknown: x.missing.includes('employer') ? 1 : 0 })),
      ),
    }))
    .filter((e) => says(e.cell))

  return {
    columns: layout.columns,
    isWide,
    widths: { name, columns: layout.widths, net, signature: isWide ? SIGNATURE.landscape : SIGNATURE.portrait },
    others,
    employer,
  }
}
