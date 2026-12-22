import { apiClient } from './client'

export interface UpdateItem {
  kind: 'HOLIDAYS' | 'RATES' | 'STILL_VALID' | 'PROCLAMATION' | 'PROCLAMATION_LIST' | 'RATE_PAGE' | 'NO_HOLIDAYS' | 'EID' | 'TAX_TABLE'
  id: string
  title: string
  lines: string[]
  /** TO_COME: not announced yet, no mistake. */
  checks: { state: 'OK' | 'WARN' | 'TO_COME'; text: string }[]
  source: { name: string; link: string } | null
  /** The code to approve with. Null: only on the full page. */
  seen: string | null
}

export interface OfficialUpdates {
  items: UpdateItem[]
  /** Null: not every page was looked at yet. */
  checkedAt: string | null
  /** Holidays without a day yet, on lists that are in use. */
  toCome: string[]
  proclamations: { link: string; readAt: string | null; newestOn: string | null; localCount: number }
}

const BASE = '/admin/official-updates'
const PATHS: Partial<Record<UpdateItem['kind'], string>> = { HOLIDAYS: 'holidays', RATES: 'rates', STILL_VALID: 'still-valid' }

/** Super admins only. */
export const officialUpdatesApi = {
  overview: () => apiClient.get<OfficialUpdates>(BASE).then((r) => r.data),
  approve: ({ kind, id, seen }: UpdateItem) => apiClient.post(`${BASE}/${PATHS[kind]}/${id}/approve`, { seen }),
  /** One proclamation, or the whole list when we couldn't read it. */
  looked: ({ kind, id }: UpdateItem) => apiClient.post(`${BASE}/proclamations/${kind === 'PROCLAMATION' ? `${id}/` : ''}looked`),
}
