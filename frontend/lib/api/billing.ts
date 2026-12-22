import { apiClient } from './client'

/**
 * What this place pays Tap1k (backend/src/modules/billing). Days are Asia/Manila days (YYYY-MM-DD),
 * amounts whole pesos. Not the gym's own member plans.
 */

export type BillingCycle = 'MONTHLY' | 'YEARLY'
export type PeriodState = 'trial' | 'active' | 'warning' | 'grace' | 'ended'
export type PriceGroupKey = 'tens' | 'bands' | 'home'

export interface UnitPrices {
  blockSize: number
  firstBlockPrice: number
  extraBlockPrice: number
  extraBranchPrice: number
  yearlyMonths: number
}

export interface BillingInvoice {
  id: string
  number: number
  type: 'ADD_BLOCKS' | 'RENEWAL'
  status: 'PENDING' | 'PAID' | 'CANCELLED'
  amount: number
  cycle: BillingCycle
  previousBlocks: number
  blocks: number
  branches: number
  periodStart: string
  lastDay: string
  daysLeft: number | null
  daysInPeriod: number | null
  createdAt: string
  paidAt: string | null
  paymentMethod: string | null
  paymentRef: string | null
  /** Its public pay page: /pay/<payToken>. */
  payToken: string
  /** Super admins only. */
  paymentLink?: string | null
  /** Super admins only. */
  paidBy?: string | null
}

export interface BillingOverview {
  tenant: { id: string; name: string }
  words: { person: string; people: string }
  complimentary: boolean
  state: PeriodState
  onTrial: boolean
  people: number
  /** null = no limit. */
  limit: number | null
  overLimit: boolean
  blocks: number
  blockSize: number
  canAddBlocks: boolean
  /** Set when the next period has other blocks than now. */
  nextBlocks: number | null
  /** Blocks of the last period that is paid for: what the next one can go down from. */
  upcomingBlocks: number
  lowestNextBlocks: number
  branches: number
  cycle: BillingCycle
  prices: UnitPrices
  monthlyPrice: number
  yearlyPrice: number
  periodStart: string
  /** First day of the next period. */
  periodEnd: string
  /** Last day of the current one. */
  lastDay: string
  /** Last day everything still works when nobody pays. */
  lastWorkingDay: string
  daysLeft: number
  invoices: BillingInvoice[]
  /** Super admins only. */
  admin?: {
    placeTypeLabel: string
    priceGroup: PriceGroupKey
    priceGroupOverride: boolean
    placeTypeGroup: PriceGroupKey
    groups: { key: PriceGroupKey; label: string; prices: UnitPrices; maxBlocks: number | null }[]
    pricesAreCurrent: boolean
  }
}

/** What managers and staff may know: state and dates, no amounts. */
export interface BillingStatus {
  state: PeriodState
  onTrial: boolean
  /** null = free of charge, no end. */
  lastDay: string | null
  lastWorkingDay: string | null
}

export interface AddBlocksQuote {
  amount: number
  daysLeft: number
  daysInPeriod: number
  free: boolean
  previousBlocks: number
  blocks: number
  limit: number
}

export interface RenewalQuote {
  cycle: BillingCycle
  blocks: number
  lowestBlocks: number
  limit: number
  branches: number
  amount: number
  periodStart: string
  lastDay: string
}

export interface BillingListRow {
  tenantId: string
  priceGroup: PriceGroupKey
  complimentary: boolean
  state: PeriodState
  onTrial: boolean
  blocks: number
  lastDay: string
  unpaid: number | null
}

export interface UpdateBillingData {
  priceGroup?: PriceGroupKey | null
  blocks?: number
  complimentary?: boolean
  useCurrentPrices?: boolean
}

type InvoiceResult = { invoice: BillingInvoice | null; blocks: number }

/** `tenantId` is for super admins; an owner always gets their own place. */
const place = (tenantId?: string) => ({ params: tenantId ? { tenantId } : undefined })

export const billingApi = {
  get: (tenantId?: string): Promise<BillingOverview> =>
    apiClient.get('/billing', place(tenantId)).then((r) => r.data),
  status: (): Promise<BillingStatus> => apiClient.get('/billing/status').then((r) => r.data),
  quoteAddBlocks: (add: number, tenantId?: string): Promise<AddBlocksQuote> =>
    apiClient.post('/billing/add-blocks/quote', { add }, place(tenantId)).then((r) => r.data),
  addBlocks: (add: number, tenantId?: string): Promise<InvoiceResult> =>
    apiClient.post('/billing/add-blocks', { add }, place(tenantId)).then((r) => r.data),
  quoteRenewal: (data: { cycle: BillingCycle; blocks?: number }, tenantId?: string): Promise<RenewalQuote> =>
    apiClient.post('/billing/renewal/quote', data, place(tenantId)).then((r) => r.data),
  renew: (data: { cycle: BillingCycle; blocks?: number }, tenantId?: string): Promise<InvoiceResult> =>
    apiClient.post('/billing/renewal', data, place(tenantId)).then((r) => r.data),
  setNextBlocks: (blocks: number | null, tenantId?: string) =>
    apiClient.put('/billing/next-blocks', { blocks }, place(tenantId)).then((r) => r.data),
  cancelInvoice: (id: string, tenantId?: string) =>
    apiClient.post(`/billing/invoices/${id}/cancel`, undefined, place(tenantId)).then((r) => r.data),

  // Super admins only
  list: (): Promise<BillingListRow[]> => apiClient.get('/admin/billing').then((r) => r.data),
  update: (tenantId: string, data: UpdateBillingData): Promise<BillingOverview> =>
    apiClient.patch(`/admin/billing/${tenantId}`, data).then((r) => r.data),
  extend: (tenantId: string, lastDay: string): Promise<BillingOverview> =>
    apiClient.post(`/admin/billing/${tenantId}/extend`, { lastDay }).then((r) => r.data),
  markPaid: (invoiceId: string, data: { method: string; reference?: string }) =>
    apiClient.post(`/admin/billing/invoices/${invoiceId}/mark-paid`, data).then((r) => r.data),
}
