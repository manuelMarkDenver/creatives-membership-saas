import { apiClient } from './client'

export type TapDirection = 'IN' | 'OUT'

export interface HoursTap {
  at: string
  direction: TapDirection
  branchId: string
}

export interface HoursRow {
  memberId: string
  name: string
  nickname: string | null
  /** Local date (YYYY-MM-DD) in the report's timezone. */
  date: string
  firstIn: string | null
  lastOut: string | null
  totalSeconds: number
  tapCount: number
  missingTapOut: boolean
  taps: HoursTap[]
}

export interface HoursReport {
  timezone: string
  from: string
  to: string
  maxRangeDays: number
  branches: { id: string; name: string }[]
  people: { id: string; name: string; nickname: string | null }[]
  rows: HoursRow[]
}

export interface HoursQuery {
  from: string
  to: string
  branchId?: string
  memberId?: string
}

export const hoursApi = {
  async get(query: HoursQuery): Promise<HoursReport> {
    const response = await apiClient.get('/admin/hours', { params: query })
    return response.data
  },
}
