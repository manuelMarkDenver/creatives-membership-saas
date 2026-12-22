import { apiClient } from './client'

/** Staff pay (add-on). For whoever canUsePay() lets in. Amounts are in centavos; days are Manila days. */
export type PaySchedule = 'TWICE_A_MONTH' | 'WEEKLY' | 'TWO_WEEKS' | 'MONTHLY' | 'OWN_DATES'
export type PayUnit = 'HOUR' | 'DAY' | 'MONTH'
export type PayTakes = 'EVERY' | 'SPLIT' | 'LAST'
export type PayDirection = 'ADD' | 'TAKE'

export interface Period {
  from: string
  to: string
}

export interface PayPeriodItem extends Period {
  /** APPROVED = locked. */
  status: 'OPEN' | 'APPROVED' | 'REOPENED'
}

export interface PayOverview {
  schedule: PaySchedule
  /** Weekly and every 2 weeks: a day a period starts on. */
  firstDay: string | null
  today: string
  /** Newest first. */
  periods: PayPeriodItem[]
  suggested: Period
  maxDays: number
  price: { centavosPerMonth: number; for: string; free: boolean }
  /** Switched on in the settings. */
  thirteenthMonth: boolean
  withholdingTax: boolean
}

export interface PayRate {
  unit: PayUnit
  centavos: number
  startsOn: string
}

export interface PayDay {
  date: string
  taps: { at: string; direction: 'IN' | 'OUT' }[]
  paidSeconds: number
  missingTapOut: boolean
  inNow: boolean
  worked: boolean
  accepted: { by: string; at: string } | null
}

/** Added to or taken from one person's pay on one payday. */
export interface PayItem {
  benefitId: string
  name: string
  direction: PayDirection
  official: string | null
  takes: PayTakes
  /** Below zero = given back. null = not known, so not in net pay until someone types it. */
  employeeCentavos: number | null
  /** On top of pay, never taken from the employee. */
  employerCentavos: number | null
  calculated: { employee: number | null; employer: number | null }
  typed: { employee: boolean; employer: boolean; by: string; at: string } | null
  missing: ('employee' | 'employer')[]
  note: string | null
  /** How it was worked out: in one line, and step by step. */
  short: string | null
  how: string[]
  rule: { text: string; from: string; issuance: string | null; source: string | null; checkedOn: string | null } | null
}

export type PremiumKind =
  | 'OVERTIME' | 'NIGHT' | 'REST_DAY' | 'SPECIAL_DAY' | 'REGULAR_HOLIDAY' | 'HOLIDAY_NOT_WORKED'
  | 'PAID_LEAVE' | 'LATE' | 'ABSENT' | 'UNPAID_LEAVE' | 'LIMIT'

/** Overtime, holidays, leave and lateness: one line for each kind and percentage. */
export interface PremiumItem {
  /** `what` of saveAmount. */
  key: string
  kind: PremiumKind
  name: string
  direction: PayDirection
  days: string[]
  minutes: number
  /** As added to the pay: 25 = 25%. Null when it isn't a percentage. */
  percent: number | null
  /** Never below zero. Null = someone has to type it. */
  centavos: number | null
  calculatedCentavos: number | null
  typed: { by: string; at: string } | null
  missing: boolean
  /** Why it has to be typed. */
  note: string | null
  how: string[]
  /** `clockDate`: the day the hours are really in, after midnight the next one. */
  parts: { date: string; clockDate: string; minutes: number; centavos: number | null; how: string }[]
  canType: boolean
}

export interface PossibleOvertime {
  date: string
  minutes: number
  counts: boolean
  /** Null = not known. */
  addsCentavos: number | null
  ticked: { by: string; at: string } | null
  /** It was ticked, then the hours changed: it needs a new tick. */
  before: { minutes: number; by: string; at: string } | null
}

export interface PayLine {
  memberId: string
  name: string
  nickname: string | null
  employeeCode: string | null
  startsOn: string | null
  endsOn: string | null
  flexible: boolean
  /** By the rate, before days taken off. */
  basicCentavos: number | null
  basicHow: string[]
  /** On monthly pay: days without taps, and the amount someone typed to take off. */
  missed: { days: string[]; centavos: number | null; by: string | null; at: string | null } | null
  items: PayItem[]
  additionsCentavos: number
  deductionsCentavos: number
  /** null = no pay here. */
  netCentavos: number | null
  employerCentavos: number
  notes: string[]
  daysWorked: number
  paidSeconds: number
  /** null = no rate. */
  grossCentavos: number | null
  daysWithoutRate: number
  rates: PayRate[]
  days: PayDay[]
  /** Both only where the place uses any of it. */
  premiums?: PremiumItem[]
  overtime?: PossibleOvertime[]
  /** Only where the place works out the withholding tax. The amount is the item with benefitId TAX. */
  tax?: {
    paidOn: string
    taxableCentavos: number | null
    minimumWage: boolean | null
    /** What has to be answered first: about the person, or about the place's own additions. */
    asks: 'PERSON' | 'ADDITIONS' | null
    /** They worked here this year before the first payday with tax. */
    gap: { from: string; day: string } | null
  }
}

export const TAX = 'tax'

export interface PayRecord extends Period {
  id: string
  version: number
  status: 'APPROVED' | 'REOPENED'
  lockedAt: string
  lockedBy: string
  reopenedAt: string | null
  reopenedBy: string | null
  reopenReason: string | null
}

export interface PayPeriodView extends Period {
  /** The locked version these numbers come from; null = hours as they are now. */
  record: PayRecord | null
  /** Newest first. */
  versions: PayRecord[]
  people: PayLine[]
  totals: {
    daysWorked: number
    paidSeconds: number
    grossCentavos: number
    additionsCentavos: number
    deductionsCentavos: number
    netCentavos: number
    employerCentavos: number
    peopleWithoutRate: number
    amountsMissing: number
  }
  placeName: string
  /** false = locked before there was final pay. */
  hasFinalPay: boolean
  notIncluded: string
  /** The month its benefits are for, and whether it is that month's last period. */
  month: { month: string; isLast: boolean; canChange: boolean } | null
  /** To know before locking. */
  notices: string[]
  /** Why it can't be locked yet. */
  problems: string[]
  /** Nobody has any hours or pay: locking asks first. */
  isEmpty: boolean
  fingerprint: string
  changedSince: { memberId: string; name: string; date: string; lockedSeconds: number; nowSeconds: number }[]
  /** Only where the place works out the tax, which goes by this day. */
  paidOn?: string
}

export type PayRule = (
  | { kind: 'FIXED'; employeeCentavos: number; employerCentavos: number }
  | { kind: 'PERCENT'; employeeRate: number; employerRate: number; floorCentavos: number | null; capCentavos: number | null }
  | { kind: 'BRACKETS'; brackets: { payFrom: number; employeeCentavos: number; employerCentavos: number }[] }
)

export interface PayBenefit {
  id: string
  name: string
  direction: PayDirection
  /** SSS, PhilHealth or Pag-IBIG: always on the list, never deleted. */
  official: string | null
  isOn: boolean
  takes: PayTakes
  forEveryone: boolean
  countsAsPay: boolean
  /** An addition that is basic pay for the 13th month here. */
  partOfBasic: boolean
  /** What an addition is for the withholding tax. null = nobody said, so the tax is asked for. */
  tax: AdditionTax | null
  /** Who differs from forEveryone. */
  people: { memberId: string; on: boolean }[]
  /** Oldest first. None = amounts are typed. */
  rules: { kind: string; from: string; through: string | null; text: string; issuance: string | null; source: string | null; checkedOn: string | null }[]
}

export interface PremiumRules {
  overtime: boolean
  night: boolean
  restDay: boolean
  specialDay: boolean
  regularHoliday: boolean
  holidayNotWorked: boolean
  paidLeave: boolean
  late: boolean
  absent: boolean
}
export type PercentageKey =
  | 'overtime' | 'overtimeOnRestOrHoliday' | 'night' | 'restDay' | 'specialDay' | 'specialRestDay' | 'twoSpecialDays'
  | 'twoSpecialRestDay' | 'regularHoliday' | 'twoRegularHolidays' | 'regularHolidayRestDay' | 'holidayNotWorked'
/** Which days without work a monthly salary pays for. Null = nobody said. */
export interface SalaryCovers {
  restDays: boolean | null
  specialDays: boolean | null
  regularHolidays: boolean | null
}
export interface PremiumSettings {
  rules: PremiumRules
  overtimeByItself: boolean
  needsDayBefore: boolean
  /** The place's own, in hundredths of a percent: 1000 = 10%. */
  percentages: Partial<Record<PercentageKey, number>>
  daysPerYear: number | null
  /** Only with a number of days of the place's own. */
  covers: SalaryCovers | null
  changed: { by: string; at: string } | null
  /** The least by law. Null = not checked for today. */
  official: Record<PercentageKey, number> | null
  workingDays: { days: number; meaning: string; covers: SalaryCovers }[]
}
/** Only what is sent changes. A percentage of null = back to the official one. */
export interface PremiumChange {
  rules?: Partial<PremiumRules>
  overtimeByItself?: boolean
  needsDayBefore?: boolean
  percentages?: Partial<Record<PercentageKey, number | null>>
  daysPerYear?: number | null
  covers?: SalaryCovers | null
}

/** One person's 13th month of a year. */
export interface ThirteenthPerson {
  memberId: string
  name: string
  employeeCode: string | null
  startsOn: string | null
  endsOn: string | null
  /** Basic pay of each locked period. */
  earned: (Period & { basicCentavos: number | null })[]
  /** Basic pay from before their first pay period here. null = nothing is missing. */
  earlier: {
    before: string
    centavos: number | null
    typed: { by: string; at: string } | null
    /** Typed while their first period was another one. Not used. */
    old: { centavos: number; before: string } | null
  } | null
  basicCentavos: number
  /** null = not known, `missing` says why. */
  thirteenthCentavos: number | null
  paidCentavos: number
  /** Below zero = more was paid than earned so far. */
  leftCentavos: number | null
  missing: string | null
  how: string[]
  /** In the payment: calculated, or typed. */
  now: { centavos: number | null; calculatedCentavos: number | null; typed: { by: string; at: string } | null }
}

export interface ThirteenthPayment {
  id: string
  year: number
  /** Counts up within the year. */
  number: number
  paidOn: string
  /** APPROVED = locked. */
  status: 'APPROVED' | 'REOPENED'
  lockedAt: string
  lockedBy: string
  reopenedAt: string | null
  reopenedBy: string | null
  reopenReason: string | null
  people: number
  totalCentavos: number
}

export interface ThirteenthPaymentView extends ThirteenthPayment {
  placeName: string
  notIncluded: string
  lines: ThirteenthPerson[]
}

export interface ThirteenthView {
  year: number
  /** Newest first. */
  years: number[]
  today: string
  placeName: string
  people: (ThirteenthPerson & {
    /** In periods that aren't locked yet, as it looks now. Not in the other amounts. */
    notLockedCentavos: number
    /** The 13th month with that in it. */
    estimateCentavos: number | null
  })[]
  totals: { basicCentavos: number; thirteenthCentavos: number; paidCentavos: number; nowCentavos: number; missing: number }
  notLocked: Period[]
  payments: ThirteenthPayment[]
  notices: string[]
  notIncluded: string
  fingerprint: string
}

/** Fixed allowance, extra pay such as commission, bonus under the yearly limit, not taxed. */
export type AdditionTax = 'REGULAR' | 'EXTRA' | 'BENEFIT' | 'FREE'

/** Pay of a year from before, or from somewhere else. */
export interface YearSoFar {
  taxableCentavos: number
  withheldCentavos: number
  benefitsCentavos: number
}

export interface TaxPerson {
  memberId: string
  name: string
  employeeCode: string | null
  startsOn: string | null
  /** Oldest first. startsOn null = always. */
  wages: { startsOn: string | null; minimumWage: boolean; by: string; at: string }[]
  earlierEmployer: boolean | null
  other: (YearSoFar & { months: number | null }) | null
  before: (YearSoFar & { day: string }) | null
  typed: { by: string; at: string } | null
}

export interface TaxSettings {
  isOn: boolean
  year: number
  /** Last day the BIR table was checked for. null = not for today. */
  checkedThrough: string | null
  /** The place's own deductions that look like tax: they would be taken on top. */
  ownTaxLines: string[]
  smallBenefits: { name: string; limit: string }[]
  people: TaxPerson[]
}

/** Only what is sent changes; null takes an answer back. */
export interface TaxAnswers {
  memberId: string
  year: number
  minimumWage?: boolean | null
  /** First day of that answer. Left out = always. */
  startsOn?: string
  earlierEmployer?: boolean | null
  other?: TaxPerson['other']
  before?: TaxPerson['before']
}

const BASE = '/admin/staff-pay'

export const staffPayApi = {
  overview: async (): Promise<PayOverview> => (await apiClient.get(BASE)).data,
  saveSettings: async (body: { schedule: PaySchedule; firstDay?: string }): Promise<PayOverview> =>
    (await apiClient.put(`${BASE}/settings`, body)).data,
  period: async ({ from, to }: Period): Promise<PayPeriodView> =>
    (await apiClient.get(`${BASE}/period`, { params: { from, to } })).data,
  record: async (id: string): Promise<PayPeriodView> => (await apiClient.get(`${BASE}/records/${id}`)).data,
  accept: async (body: { memberId: string; date: string; accepted: boolean }) =>
    (await apiClient.post(`${BASE}/accept`, body)).data,
  lock: async (body: Period & { fingerprint: string; emptyIsFine?: boolean }): Promise<PayPeriodView> =>
    (await apiClient.post(`${BASE}/lock`, body)).data,
  reopen: async (id: string, reason: string): Promise<PayPeriodView> =>
    (await apiClient.post(`${BASE}/records/${id}/reopen`, { reason })).data,
  rates: async (memberId: string): Promise<(PayRate & { id: string })[]> =>
    (await apiClient.get(`${BASE}/people/${memberId}/rates`)).data,
  addRate: async (body: PayRate & { memberId: string }) => (await apiClient.post(`${BASE}/rates`, body)).data,
  removeRate: async (id: string) => (await apiClient.delete(`${BASE}/rates/${id}`)).data,
  /** Both null = back to the calculated amount. `what`: a benefit's id, a premium's key, 'missed', or TAX. */
  saveAmount: async (
    body: Period & { memberId: string; what: string; employeeCentavos: number | null; employerCentavos: number | null },
  ) => (await apiClient.put(`${BASE}/amounts`, body)).data,
  saveLastOfMonth: async (body: Period & { isLastOfMonth: boolean }) =>
    (await apiClient.put(`${BASE}/last-of-month`, body)).data,
  premiums: async (): Promise<PremiumSettings> => (await apiClient.get(`${BASE}/premiums`)).data,
  savePremiums: async (body: PremiumChange): Promise<PremiumSettings> => (await apiClient.put(`${BASE}/premiums`, body)).data,
  tickOvertime: async (body: { memberId: string; date: string; ticked: boolean }) =>
    (await apiClient.put(`${BASE}/overtime`, body)).data,
  tax: async (year: number): Promise<TaxSettings> => (await apiClient.get(`${BASE}/tax`, { params: { year } })).data,
  switchTax: async (isOn: boolean): Promise<TaxSettings> => (await apiClient.put(`${BASE}/tax/switch`, { isOn })).data,
  saveTaxPerson: async (body: TaxAnswers) => (await apiClient.put(`${BASE}/tax/people`, body)).data,
  savePayday: async (body: Period & { paidOn: string }) => (await apiClient.put(`${BASE}/tax/payday`, body)).data,
  thirteenth: async (year: number): Promise<ThirteenthView> => (await apiClient.get(`${BASE}/thirteenth`, { params: { year } })).data,
  switchThirteenth: async (isOn: boolean): Promise<{ isOn: boolean }> => (await apiClient.put(`${BASE}/thirteenth/switch`, { isOn })).data,
  /** null = take back what was typed. */
  saveEarlierBasic: async (body: { year: number; memberId: string; centavos: number | null }) =>
    (await apiClient.put(`${BASE}/thirteenth/earlier`, body)).data,
  saveThirteenth: async (body: { year: number; memberId: string; centavos: number | null }) =>
    (await apiClient.put(`${BASE}/thirteenth/amounts`, body)).data,
  lockThirteenth: async (body: { year: number; paidOn: string; fingerprint: string }): Promise<ThirteenthPaymentView> =>
    (await apiClient.post(`${BASE}/thirteenth/lock`, body)).data,
  thirteenthPayment: async (id: string): Promise<ThirteenthPaymentView> => (await apiClient.get(`${BASE}/thirteenth/payments/${id}`)).data,
  reopenThirteenth: async (id: string, reason: string): Promise<ThirteenthView> =>
    (await apiClient.post(`${BASE}/thirteenth/payments/${id}/reopen`, { reason })).data,
  thirteenthFile: async (kind: 'csv' | 'xlsx', year: number, paymentId?: string): Promise<Blob> =>
    (await apiClient.get(`${BASE}/thirteenth/${kind}`, { params: { year, paymentId }, responseType: 'blob' })).data,
  people: async (): Promise<{ memberId: string; name: string; employeeCode: string | null }[]> =>
    (await apiClient.get(`${BASE}/people`)).data,
  benefits: async (): Promise<PayBenefit[]> => (await apiClient.get(`${BASE}/benefits`)).data,
  addBenefit: async (body: {
    name: string
    direction: PayDirection
    takes: PayTakes
    forEveryone: boolean
    countsAsPay: boolean
    rule?: PayRule
    startsIn?: string
  }): Promise<PayBenefit[]> => (await apiClient.post(`${BASE}/benefits`, body)).data,
  switchOfficial: async (official: string, isOn: boolean): Promise<PayBenefit[]> =>
    (await apiClient.put(`${BASE}/benefits/official`, { official, isOn })).data,
  changeBenefit: async (
    id: string,
    body: Partial<Pick<PayBenefit, 'name' | 'takes' | 'forEveryone' | 'countsAsPay' | 'partOfBasic' | 'tax'>>,
  ): Promise<PayBenefit[]> => (await apiClient.put(`${BASE}/benefits/${id}`, body)).data,
  removeBenefit: async (id: string): Promise<PayBenefit[]> => (await apiClient.delete(`${BASE}/benefits/${id}`)).data,
  setRule: async (id: string, startsIn: string, rule: PayRule): Promise<PayBenefit[]> =>
    (await apiClient.put(`${BASE}/benefits/${id}/rules`, { startsIn, rule })).data,
  removeRule: async (id: string, startsIn: string): Promise<PayBenefit[]> =>
    (await apiClient.delete(`${BASE}/benefits/${id}/rules/${startsIn}`)).data,
  setBenefitPerson: async (id: string, memberId: string, on: boolean) =>
    (await apiClient.put(`${BASE}/benefits/${id}/people/${memberId}`, { on })).data,
  xlsx: async ({ from, to }: Period, recordId?: string): Promise<Blob> =>
    (await apiClient.get(`${BASE}/xlsx`, { params: { from, to, recordId }, responseType: 'blob' })).data,
  /** The server makes the file, so names can't become spreadsheet formulas. */
  csv: async (kind: 'people' | 'days' | 'premiums', { from, to }: Period, recordId?: string): Promise<Blob> =>
    (await apiClient.get(`${BASE}/csv`, { params: { kind, from, to, recordId }, responseType: 'blob' })).data,
}
