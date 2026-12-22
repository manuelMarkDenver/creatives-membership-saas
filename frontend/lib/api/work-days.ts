import { apiClient } from './client'

export interface WorkHours {
  /** HH:MM. An end that isn't after the start is on the next day. */
  start: string
  end: string
  breakMinutes: number
}
/** Seven, Sunday first. Null = rest day. */
export type Week = (WorkHours | null)[]

export interface ScheduleVersion {
  id: string
  /** Null = from the start. */
  from: string | null
  days: Week
  graceMinutes: number
  by: string | null
}
export interface WorkSchedule {
  id: string
  name: string
  archived: boolean
  now: ScheduleVersion | null
  /** Oldest first, also what is planned. */
  versions: ScheduleVersion[]
}
export interface ScheduleUse {
  id: string
  startsOn: string
  /** Null = none, unless followsUsual. */
  scheduleId: string | null
  followsUsual: boolean
  by: string | null
}
export interface SchedulesOverview {
  today: string
  /** May change what every branch shares. */
  wholePlace: boolean
  usualId: string | null
  usual: ScheduleUse[]
  schedules: (WorkSchedule & { people: number; canChange: boolean })[]
}
export interface PersonSchedule {
  today: string
  flexible: boolean
  scheduleId: string | null
  isUsual: boolean
  usualId: string | null
  uses: ScheduleUse[]
  schedules: WorkSchedule[]
}

export type HolidayKind = 'REGULAR' | 'SPECIAL' | 'SPECIAL_WORKING'
export interface Holiday {
  date: string
  name: string
  kind: HolidayKind
}
export interface PlaceHolidays {
  year: number
  isConfirmed: boolean
  canChange: boolean
  days: (Holiday & { own: boolean; leftOut: boolean; id: string | null })[]
}

export interface LeaveKind {
  id: string
  name: string
  paid: boolean
  daysPerYear: number | null
  /** On the leave page: also for up to a week afterwards. */
  askAfterwards: boolean
  archived: boolean
}
export type LeaveKindForm = Pick<LeaveKind, 'name' | 'paid' | 'daysPerYear'> & { askAfterwards?: boolean }
export interface LeaveBalance extends LeaveKind {
  used: number
  left: number | null
}
export interface Leave {
  id: string
  name: string
  paid: boolean
  from: string
  to: string
  half: boolean
  days: number
  note: string | null
  by: string | null
  at: string
  removed: { by: string | null; at: string } | null
}
export interface LeaveForm {
  memberId: string
  kindId: string
  from: string
  to: string
  half: boolean
  note?: string
}
export interface LeavePreview {
  days: number
  dates: string[]
  balances: { year: number; days: number; used: number; left: number | null }[]
  warnings: string[]
}

/** A day with something to show on Hours. */
export interface DayMarks {
  memberId: string
  name: string
  isStaff: boolean
  branchId: string | null
  date: string
  schedule: { startsAt: string; endsAt: string; breakMinutes: number; graceMinutes: number; workMinutes: number } | null
  restDay: boolean
  holidays: { name: string; kind: HolidayKind }[]
  leave: { name: string; paid: boolean; share: 1 | 0.5 } | null
  lateMinutes: number
  leftEarlyMinutes: number
  absent: boolean
}

const BASE = '/admin/work-days'
const data = <T,>(r: { data: T }) => r.data

export const workDaysApi = {
  schedules: () => apiClient.get<SchedulesOverview>(`${BASE}/schedules`).then(data),
  addSchedule: (body: { name: string; days: Week; graceMinutes: number; usualFrom?: string }) =>
    apiClient.post<WorkSchedule>(`${BASE}/schedules`, body).then(data),
  changeSchedule: (id: string, body: { name?: string; archived?: boolean }) => apiClient.patch(`${BASE}/schedules/${id}`, body),
  addVersion: (id: string, body: { days: Week; graceMinutes: number; startsOn: string }) =>
    apiClient.post(`${BASE}/schedules/${id}/versions`, body),
  removeVersion: (id: string, versionId: string) => apiClient.delete(`${BASE}/schedules/${id}/versions/${versionId}`),
  setUsual: (body: { scheduleId: string | null; startsOn: string }) => apiClient.put(`${BASE}/usual`, body),
  removeUse: (id: string) => apiClient.delete(`${BASE}/uses/${id}`),
  person: (id: string) => apiClient.get<PersonSchedule>(`${BASE}/people/${id}/schedule`).then(data),
  setPerson: (id: string, body: { scheduleId: string | null; followsUsual?: boolean; startsOn: string }) =>
    apiClient.put(`${BASE}/people/${id}/schedule`, body),

  holidays: (year: number) => apiClient.get<PlaceHolidays>(`${BASE}/holidays`, { params: { year } }).then(data),
  /** With a kind: a day of its own. Without: this day of the list doesn't count here. */
  addHoliday: (body: { date: string; name: string; kind?: HolidayKind }) => apiClient.post(`${BASE}/holidays`, body),
  removeHoliday: (id: string) => apiClient.delete(`${BASE}/holidays/${id}`),

  leaveKinds: () => apiClient.get<{ canChange: boolean; kinds: LeaveKind[] }>(`${BASE}/leave-kinds`).then(data),
  addLeaveKind: (body: LeaveKindForm) => apiClient.post(`${BASE}/leave-kinds`, body),
  changeLeaveKind: (id: string, body: Partial<LeaveKindForm> & { archived?: boolean }) => apiClient.patch(`${BASE}/leave-kinds/${id}`, body),
  personLeave: (id: string, year: number) =>
    apiClient.get<{ balances: LeaveBalance[]; leaves: Leave[] }>(`${BASE}/people/${id}/leave`, { params: { year } }).then(data),
  previewLeave: (body: LeaveForm) => apiClient.post<LeavePreview>(`${BASE}/leave/preview`, body).then(data),
  addLeave: (body: LeaveForm) => apiClient.post<{ warnings: string[] }>(`${BASE}/leave`, body).then(data),
  removeLeave: (id: string) => apiClient.delete(`${BASE}/leave/${id}`),

  marks: (query: { from: string; to: string; memberId?: string }) =>
    apiClient.get<{ days: DayMarks[] }>(`${BASE}/marks`, { params: query }).then((r) => r.data.days),
}

export interface HolidayList {
  id: string
  year: number
  days: Holiday[]
  issuance: string
  source: string
  confirmedBy: string | null
  confirmedAt: string | null
}
export interface HolidayYear {
  year: number
  current: HolidayList | null
  drafts: HolidayList[]
  earlier: HolidayList[]
  /** To fill a first draft. `isWhole` false: only the days that are the same every year. `toCome`: not announced yet. */
  suggested: { days: Holiday[]; isWhole: boolean; toCome: string[]; issuance: string; source: string } | null
}
export interface HolidayComparison {
  rows: { date: string; name: string; before: HolidayKind | null; after: HolidayKind | null; changed: boolean }[]
  current: HolidayList | null
  warnings: string[]
  blocked: string | null
  seen: string
}
export type HolidayDraft = Pick<HolidayList, 'year' | 'days' | 'issuance' | 'source'>

const ALL = '/admin/holidays'
/** The list of every place. Super admins only. */
export const holidaysApi = {
  overview: () => apiClient.get<{ today: string; years: HolidayYear[] }>(ALL).then(data),
  saveDraft: (body: HolidayDraft, id?: string) =>
    id ? apiClient.put(`${ALL}/drafts/${id}`, body) : apiClient.post(`${ALL}/drafts`, body),
  removeDraft: (id: string) => apiClient.delete(`${ALL}/drafts/${id}`),
  compare: (id: string) => apiClient.get<HolidayComparison>(`${ALL}/drafts/${id}/compare`).then(data),
  confirm: (id: string, seen: string) => apiClient.post(`${ALL}/drafts/${id}/confirm`, { seen, compared: true }),
}
