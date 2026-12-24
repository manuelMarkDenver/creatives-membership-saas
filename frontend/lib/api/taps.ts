import { apiClient } from './client'

export type TapKind = 'IN' | 'OUT' | 'REFUSED' | 'WALK_IN' | 'WALK_OUT' | 'ACTIVITY_START' | 'ACTIVITY_END'
export type TapsShown = 'all' | 'in' | 'refused' | 'walk-ins'

export interface TapRow {
  id: string
  at: string
  /** null = let in, but its time was cancelled on the Hours page. */
  kind: TapKind | null
  memberId: string | null
  name: string | null
  isStaff: boolean
  cardUid: string | null
  branchId: string
  result: string | null
  reason: string | null
  activityName: string | null
  /** Whole pesos. Walk-ins only. */
  amount: number | null
  voided: boolean
  /** Changed or cancelled on the Hours page. */
  corrected: boolean
}

export interface TapsDay {
  date: string
  branches: { id: string; name: string }[]
  summary: { cameIn: number; refused: number; walkIns: number; walkInCash: number }
  taps: TapRow[]
  page: number
  pageSize: number
  total: number
}

export const tapsApi = {
  day: async (params: { date: string; branchId?: string; show: TapsShown; page: number }): Promise<TapsDay> =>
    (await apiClient.get('/admin/taps', { params })).data,
}
