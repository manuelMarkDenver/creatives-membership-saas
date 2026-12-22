/**
 * The public pay page of an invoice (backend/src/modules/billing/payments). Plain fetch, not
 * apiClient: nobody is signed in here, and an owner's own login must not be sent or ended by it.
 */
const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api/v1'

export interface PayView {
  placeName: string
  number: number
  status: 'PENDING' | 'PAID' | 'CANCELLED'
  whatFor: string
  periodStart: string
  lastDay: string
  amount: number
  currency: string
  paidOn: string | null
  canPayOnline: boolean
  /** Plain text, may be empty. */
  howToPay: string
}

export class PayError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

async function call<T>(path: string, method: 'GET' | 'POST'): Promise<T> {
  let response: Response
  try {
    // The server may have to wake up first, which takes up to a minute.
    response = await fetch(`${API_URL}/pay/${path}`, { method, cache: 'no-store', signal: AbortSignal.timeout(90_000) })
  } catch {
    throw new PayError('Could not reach Tap1k. Check your connection and try again.', 0)
  }
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new PayError(body?.message || 'Something went wrong. Please try again.', response.status)
  return body as T
}

export const payApi = {
  view: (token: string) => call<PayView>(encodeURIComponent(token), 'GET'),
  /** Where to send the payer: the provider's page or a link from Tap1k. */
  checkout: (token: string) => call<{ url: string }>(`${encodeURIComponent(token)}/checkout`, 'POST'),
}
