import type { BenefitKey } from '@/lib/api/official-rates'

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December',
]

/** "January 2027" from 2027-01 */
export const monthName = (month: string) => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`

/** Every month from January of one year to December of another. */
export const monthsOf = (first: number, last: number) =>
  Array.from({ length: (last - first + 1) * 12 }, (_, i) => `${first + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`)

export const money = (centavos: number) =>
  `₱${(centavos / 100).toLocaleString('en-US', { minimumFractionDigits: centavos % 100 ? 2 : 0, maximumFractionDigits: 2 })}`

export interface NumberField {
  key: string
  label: string
  unit: 'peso' | 'percent'
  optional?: boolean
}

const RATES: NumberField[] = [
  { key: 'employeeRate', label: 'Employee pays', unit: 'percent' },
  { key: 'employerRate', label: 'Employer pays', unit: 'percent' },
]
const LIMITS: NumberField[] = [
  { key: 'floor', label: 'Lowest pay counted', unit: 'peso', optional: true },
  { key: 'cap', label: 'Highest pay counted', unit: 'peso', optional: true },
]

/** The fields of rate-numbers.ts on the server, which checks them again. */
export const FIELDS: Record<BenefitKey, NumberField[]> = {
  sss: [
    ...RATES,
    { key: 'lowestCredit', label: 'Lowest salary credit', unit: 'peso' },
    { key: 'highestCredit', label: 'Highest salary credit', unit: 'peso' },
    { key: 'step', label: 'Step between credits', unit: 'peso' },
    { key: 'regularUpTo', label: 'Provident fund above', unit: 'peso' },
    { key: 'ecLow', label: 'EC', unit: 'peso' },
    { key: 'ecHigh', label: 'Higher EC', unit: 'peso' },
    { key: 'ecHighFrom', label: 'Higher EC from a credit of', unit: 'peso' },
  ],
  philhealth: [...RATES, ...LIMITS],
  pagibig: [
    ...RATES,
    ...LIMITS,
    { key: 'lowPayUpTo', label: 'Low pay, up to', unit: 'peso', optional: true },
    { key: 'lowPayEmployeeRate', label: 'Employee pays at low pay', unit: 'percent', optional: true },
  ],
}

/** Both units have two decimals: pesos to centavos, percent to hundredths. Undefined = not a right number. */
export function readNumber(text: string): number | null | undefined {
  const t = text.trim()
  if (!t) return null
  if (!/^(\d{1,3}(,\d{3})+|\d{1,9})(\.\d{1,2})?$/.test(t)) return undefined
  const [whole, part = ''] = t.replaceAll(',', '').split('.')
  return Number(whole) * 100 + Number(part.padEnd(2, '0'))
}

export const writeNumber = (value: number | null | undefined) =>
  value == null ? '' : (value / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })
