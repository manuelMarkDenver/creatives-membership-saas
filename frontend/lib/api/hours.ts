import { apiClient } from './client'
import type { DayMarks } from './work-days'

export type TapDirection = 'IN' | 'OUT'

export interface HoursTap {
  at: string
  direction: TapDirection
  branchId: string
  /** "e:<eventId>" or "c:<correctionId>" (added on the web): what a correction targets. */
  ref?: string
  /** Time changed, or added on the web. */
  edited?: boolean
  /** The time it really had; null = added on the web. */
  originalAt?: string | null
}

export type CorrectionAction = 'ADD' | 'CHANGE' | 'CANCEL'
export type CorrectionKind = 'TAP' | 'ACTIVITY_START' | 'ACTIVITY_END'

export interface HoursCorrection {
  id: string
  action: CorrectionAction
  kind: CorrectionKind
  ref: string
  activityName: string | null
  oldAt: string | null
  newAt: string | null
  reason: string
  createdAt: string
  createdBy: { id: string | null; name: string }
}

export interface HoursCancelled {
  ref: string
  kind: CorrectionKind
  at: string
  branchId: string
  activityName: string | null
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
  /** Missing on older servers, like `mark`. */
  paid?: boolean
  /** Shorter or longer than the place wants. */
  mark?: 'SHORT' | 'LONG' | null
  startRef?: string
  /** Set when an END event closed it (not an OUT tap or the next start). */
  endRef?: string
  edited?: boolean
}

export type LeaveReason = 'SICK' | 'EMERGENCY' | 'PERSONAL'

export interface HoursRow {
  memberId: string
  name: string
  nickname: string | null
  /** Works here, apart from the place's own people. */
  isStaff?: boolean
  /** Still in, so the tap out isn't missing yet. */
  atWork?: boolean
  /** No fixed hours: nothing is missing or marked. */
  flexible?: boolean
  /** Their day can end the next morning. */
  worksShifts?: boolean
  /** Local date (YYYY-MM-DD) in the report's timezone. */
  date: string
  firstIn: string | null
  lastOut: string | null
  totalSeconds: number
  /** Without unpaid breaks. Missing on older servers. */
  paidSeconds?: number
  /** The unpaid breaks in totalSeconds. */
  unpaidSeconds?: number
  /** Why they left before the end of their shift. */
  leaveReason?: LeaveReason | null
  tapCount: number
  missingTapOut: boolean
  taps: HoursTap[]
  /** Time per activity this day; it is part of totalSeconds, not extra. */
  activities?: HoursActivityTotal[]
  activityPeriods?: HoursActivityPeriod[]
  openActivity?: boolean
  /** The day has corrections made on the web; the times above include them. */
  edited?: boolean
  corrections?: HoursCorrection[]
  cancelled?: HoursCancelled[]
  /** Added on the Hours page: late, absent, on leave... Only where there are schedules. */
  marks?: DayMarks
  /** Only there for its marks: nobody tapped. */
  noTaps?: boolean
}

export interface HoursPerson {
  id: string
  name: string
  nickname: string | null
  isStaff?: boolean
  /** Their home branch. */
  branchId?: string | null
}

export interface HoursReport {
  timezone: string
  /** e.g. "+08:00". Missing on older servers. */
  utcOffset?: string
  from: string
  to: string
  maxRangeDays: number
  branches: { id: string; name: string }[]
  people: HoursPerson[]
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

export interface HoursCorrectionItem {
  action: CorrectionAction
  /** ADD only. */
  kind?: CorrectionKind
  /** CHANGE / CANCEL. */
  target?: string
  /** ADD of an activity start / end. */
  activityId?: string
  /** ADD only. */
  branchId?: string
  /** ADD / CHANGE: ISO time on the row's day. */
  at?: string
}

export interface CreateHoursCorrections {
  memberId: string
  date: string
  reason: string
  /** Hours for a day without any taps. The server refuses it when there are some. */
  newDay?: boolean
  items: HoursCorrectionItem[]
}

export const hoursApi = {
  async get(query: HoursQuery): Promise<HoursReport> {
    const response = await apiClient.get('/admin/hours', { params: query })
    return response.data
  },
  /** Web-only corrections (owners and managers). The original taps are never changed. */
  async correct(body: CreateHoursCorrections): Promise<{ corrections: HoursCorrection[] }> {
    const response = await apiClient.post('/admin/hours/corrections', body)
    return response.data
  },
}
