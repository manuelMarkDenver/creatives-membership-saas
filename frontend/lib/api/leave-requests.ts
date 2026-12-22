import { apiClient } from './client'

export interface LeaveRequest {
  id: string
  memberId: string
  name: string
  isStaff: boolean
  kind: string
  from: string
  to: string
  half: boolean
  /** As it was when they asked. */
  days: number
  note: string | null
  status: 'WAITING' | 'APPROVED' | 'DECLINED' | 'CANCELLED'
  askedAt: string
  decidedAt: string | null
  decidedBy: string | null
  reason: string | null
  /** The leave it became was removed later. */
  removed: { by: string | null; at: string } | null
}
/** What approving would do now. */
export interface RequestLook {
  found: { days: number; dates: string[]; balances: { year: number; left: number | null }[]; warnings: string[] } | null
  /** Why it can't be approved. */
  problem: string | null
  askedDays: number
  others: { name: string; dates: string[] }[]
  /** False: `others` only has people of this manager's branches. */
  seesAll: boolean
}
export interface LeavePageSettings {
  canChange: boolean
  placeName: string
  isOn: boolean
  link: string | null
  sendEmail: boolean
  waiting: number
}
export interface LeaveAccess {
  isOn: boolean
  isHere: boolean
  flexible: boolean
  employeeCode: string | null
  state: 'NONE' | 'CODE' | 'CODE_OVER' | 'PIN'
  codeExpiresAt: string | null
  given: { by: string | null; at: string } | null
}
export interface GivenCode {
  oneTimeCode: string
  employeeCode: string
  expiresAt: string
  hours: number
}

const BASE = '/admin/leave-requests'
const data = <T,>(r: { data: T }) => r.data

export const leaveRequestsApi = {
  count: () => apiClient.get<{ isOn: boolean; waiting: number }>(`${BASE}/count`).then(data),
  list: (show: 'waiting' | 'all', page: number) =>
    apiClient.get<{ total: number; pages: number; requests: LeaveRequest[] }>(BASE, { params: { show, page } }).then(data),
  look: (id: string) => apiClient.get<RequestLook>(`${BASE}/${id}/look`).then(data),
  approve: (id: string, dates: string[]) => apiClient.post(`${BASE}/${id}/approve`, { dates }),
  decline: (id: string, reason: string) => apiClient.post(`${BASE}/${id}/decline`, { reason }),

  settings: () => apiClient.get<LeavePageSettings>(`${BASE}/settings`).then(data),
  change: (body: { isOn?: boolean; sendEmail?: boolean }) => apiClient.put<LeavePageSettings>(`${BASE}/settings`, body).then(data),
  newLink: () => apiClient.post<LeavePageSettings>(`${BASE}/settings/new-link`).then(data),

  access: (memberId: string) => apiClient.get<LeaveAccess>(`${BASE}/people/${memberId}/access`).then(data),
  giveCode: (memberId: string) => apiClient.post<GivenCode>(`${BASE}/people/${memberId}/access`).then(data),
  removeAccess: (memberId: string) => apiClient.delete(`${BASE}/people/${memberId}/access`),
}
