import { apiClient } from './client'

/** Staff pay (add-on). For whoever canUsePay() lets in. Amounts are in centavos; days are Manila days. */
export type PaySchedule = 'TWICE_A_MONTH' | 'WEEKLY' | 'TWO_WEEKS' | 'MONTHLY' | 'OWN_DATES'
export type PayUnit = 'HOUR' | 'DAY'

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
  price: { centavosPerMonth: number; free: boolean }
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

export interface PayLine {
  memberId: string
  name: string
  nickname: string | null
  daysWorked: number
  paidSeconds: number
  /** null = no rate. */
  grossCentavos: number | null
  daysWithoutRate: number
  rates: PayRate[]
  days: PayDay[]
}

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
  totals: { daysWorked: number; paidSeconds: number; grossCentavos: number; peopleWithoutRate: number }
  /** Why it can't be locked yet. */
  problems: string[]
  /** Nobody has any hours or pay: locking asks first. */
  isEmpty: boolean
  fingerprint: string
  changedSince: { memberId: string; name: string; date: string; lockedSeconds: number; nowSeconds: number }[]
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
  /** The server makes the file, so names can't become spreadsheet formulas. */
  csv: async (kind: 'people' | 'days', { from, to }: Period, recordId?: string): Promise<Blob> =>
    (await apiClient.get(`${BASE}/csv`, { params: { kind, from, to, recordId }, responseType: 'blob' })).data,
}
