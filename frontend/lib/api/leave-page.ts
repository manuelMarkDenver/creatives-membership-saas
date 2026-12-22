/**
 * The page where people ask for leave without a login (backend/src/modules/leave-requests). Plain fetch, not apiClient:
 * a login that happens to be on this device must not be sent or ended by it. The link and the sign-in go in headers,
 * so they stay out of addresses.
 */
const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api/v1'

export interface AskKind {
  id: string
  name: string
  /** Can also be asked for some days afterwards. */
  askAfterwards: boolean
  used: number
  left: number | null
}
export interface MyRequest {
  id: string
  kind: string
  from: string
  to: string
  half: boolean
  days: number
  note: string | null
  /** REMOVED: it was approved, and the place took the leave away later. */
  status: 'WAITING' | 'APPROVED' | 'DECLINED' | 'CANCELLED' | 'REMOVED'
  reason: string | null
  askedAt: string
}
export interface MyLeave {
  firstName: string
  today: string
  year: number
  daysAfterwards: number
  kinds: AskKind[]
  requests: MyRequest[]
}
export interface AskForm {
  kindId: string
  from: string
  to: string
  half: boolean
  note?: string
}
export interface AskPreview {
  days: number
  dates: string[]
  balances: { year: number; left: number | null }[]
  warnings: string[]
}

export class LeavePageError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message)
  }
}

async function call<T>(link: string, method: 'GET' | 'POST', path: string, { body, token }: { body?: object; token?: string } = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_URL}/leave-page${path}`, {
      method,
      cache: 'no-store',
      headers: {
        'x-leave-link': link,
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(body && { 'Content-Type': 'application/json' }),
      },
      ...(body && { body: JSON.stringify(body) }),
      // The server may have to wake up first, which takes up to a minute.
      signal: AbortSignal.timeout(90_000),
    })
  } catch {
    throw new LeavePageError('No connection. Check your internet and try again.', 0)
  }
  const answer = await response.json().catch(() => null)
  if (!response.ok) {
    const message = Array.isArray(answer?.message) ? answer.message[0] : answer?.message
    throw new LeavePageError(response.status >= 500 || !message ? 'Something went wrong. Please try again.' : message, response.status, answer?.code)
  }
  return answer as T
}

type Session = { token: string; minutes: number }
export const leavePageApi = {
  place: (link: string) => call<{ placeName: string }>(link, 'GET', ''),
  signIn: (link: string, body: { code: string; pin: string }) => call<Session>(link, 'POST', '/sign-in', { body }),
  setPin: (link: string, body: { code: string; oneTimeCode: string; pin: string }) => call<Session>(link, 'POST', '/set-pin', { body }),
  mine: (link: string, token: string) => call<MyLeave>(link, 'GET', '/mine', { token }),
  preview: (link: string, token: string, body: AskForm) => call<AskPreview>(link, 'POST', '/preview', { token, body }),
  ask: (link: string, token: string, body: AskForm) => call<{ asked: true }>(link, 'POST', '/requests', { token, body }),
  cancel: (link: string, token: string, id: string) =>
    call<{ cancelled: true }>(link, 'POST', `/requests/${encodeURIComponent(id)}/cancel`, { token }),
}
