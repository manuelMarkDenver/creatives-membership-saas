import { apiClient } from './client'

export interface DemoResetResult {
  deleted: { events: number; corrections: number }
  created: { taps: number; activityEvents: number }
  people: number
  activities: number
  from: string
  to: string
  /** Pay periods locked again. Missing on an older server. */
  lockedPeriods?: number
  /** Passes sold and walk-ins, at a sample gym. Missing on an older server. */
  passes?: number
  walkIns?: number
  /** Years whose holidays aren't confirmed yet, so they pay nothing. */
  holidaysToConfirm?: number[]
}

/** Demo / sample places (Tenant.isDemo). Super admins only; the server refuses any other place. */
export const demoApi = {
  reset: async (tenantId: string): Promise<DemoResetResult> => {
    const res = await apiClient.post(`/admin/demo/${tenantId}/reset`, undefined, { timeout: 180_000 })
    return res.data
  },
}
