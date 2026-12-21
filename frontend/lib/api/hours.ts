import { apiClient } from './client'

export type TapDirection = 'IN' | 'OUT'

export interface HoursTap {
  at: string
  direction: TapDirection
  branchId: string
}

export interface HoursActivityTotal {
  activityId: string
  name: string
  seconds: number
}

export interface HoursActivityPeriod {
  activityId: string
  name: string
  start: string
  /** null = still open at the end of the day (adds no time). */
  end: string | null
  seconds: number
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
  /** Time per activity this day; it is part of totalSeconds, not extra. */
  activities?: HoursActivityTotal[]
  activityPeriods?: HoursActivityPeriod[]
  openActivity?: boolean
}

export interface HoursReport {
  timezone: string
  from: string
  to: string
  maxRangeDays: number
  branches: { id: string; name: string }[]
  people: { id: string; name: string; nickname: string | null }[]
  /** Activities used in these rows, one column each. Empty for places without activities. Keyed by id. */
  activities?: { id: string; code?: string | null; name: string; archived: boolean }[]
  /** What the place calls a tap in / out (Settings → Activities → Defaults). Missing on older servers. */
  labels?: { in: string; out: string }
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
