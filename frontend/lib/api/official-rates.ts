import { apiClient } from './client'

export type BenefitKey = 'sss' | 'philhealth' | 'pagibig'
/** Whole centavos, and hundredths of a percent (250 = 2.5%). Which ones there are differs per benefit. */
export type RateNumbers = Record<string, number | null>

export interface Rate {
  id: string
  status: 'DRAFT' | 'CONFIRMED'
  /** YYYY-MM */
  from: string
  through: string
  issuance: string
  source: string
  note: string | null
  checkedOn: string | null
  checkedBy: string | null
  confirmedBy: string | null
  lines: { name: string; value: string }[]
  numbers: RateNumbers
}

export interface RatePage {
  key: BenefitKey
  name: string
  url: string
  link: string
  triedAt: string | null
  readAt: string | null
  problem: { refused: boolean; text: string } | null
  lookedAt: string | null
  lookedBy: string | null
  changedAt: string | null
  reading: string | null
  added: string[]
  removed: string[]
  more: number
  needsLook: 'CHANGED' | 'BY_HAND' | null
}

export interface BenefitRates {
  key: BenefitKey
  name: string
  current: Rate | null
  upcoming: Rate[]
  past: Rate[]
  replaced: Rate[]
  drafts: Rate[]
  latestId: string | null
  page: RatePage
}

interface Shares {
  employeeCentavos: number
  employerCentavos: number
}
export interface Comparison {
  before: Rate | null
  after: Rate
  lines: { name: string; before: string | null; after: string; changed: boolean }[]
  examples: { payCentavos: number; before: Shares | null; after: Shares; big: boolean }[]
  warnings: string[]
  blocked: string | null
  seen: string
}

export interface DraftForm {
  benefit: BenefitKey
  from: string
  through: string
  issuance: string
  source: string
  numbers: RateNumbers
}

const BASE = '/admin/official-rates'
const data = <T,>(r: { data: T }) => r.data

/** Super admins only. */
export const officialRatesApi = {
  overview: () => apiClient.get<{ today: string; benefits: BenefitRates[] }>(BASE).then(data),
  notices: () => apiClient.get<{ notices: string[] }>(`${BASE}/notices`).then(data),
  saveDraft: (form: DraftForm, id?: string) =>
    id ? apiClient.put(`${BASE}/drafts/${id}`, form) : apiClient.post(`${BASE}/drafts`, form),
  removeDraft: (id: string) => apiClient.delete(`${BASE}/drafts/${id}`),
  compare: (id: string) => apiClient.get<Comparison>(`${BASE}/drafts/${id}/compare`).then(data),
  confirm: (id: string, seen: string) => apiClient.post(`${BASE}/drafts/${id}/confirm`, { seen, compared: true }),
  stillValid: (key: BenefitKey, rateId: string, through: string) =>
    apiClient.post(`${BASE}/${key}/still-valid`, { rateId, through, compared: true }),
  setPage: (key: BenefitKey, url: string) => apiClient.put(`${BASE}/${key}/page`, { url }),
  // It reads the page twice, and official sites can be slow
  checkPage: (key: BenefitKey) => apiClient.post<RatePage>(`${BASE}/${key}/page/check`, {}, { timeout: 60_000 }).then(data),
  seenPage: (key: BenefitKey, reading: string | null) =>
    apiClient.post(`${BASE}/${key}/page/seen`, reading ? { reading } : {}),
}
