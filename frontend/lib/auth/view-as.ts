/**
 * A super admin viewing a place as its owner. The place's session takes the normal spot in this
 * browser (so every page works as it does for the owner) and the admin's own sign-in waits here.
 */
const KEY = 'view_as'

export interface ViewAsSession {
  id: string
  mode: 'VIEW_ONLY' | 'FULL'
  expiresAt: string
}

interface Stored {
  adminUser: string
  adminToken: string
  place: { id: string; name: string }
  session: ViewAsSession
}

export function getViewAs(): Stored | null {
  if (typeof window === 'undefined') return null
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Stored | null
    return stored?.adminToken && stored.adminUser && stored.session ? stored : null
  } catch {
    return null
  }
}

export function enterViewAs(
  started: { token: string; place: { id: string; name: string }; session: ViewAsSession },
  tenant: object,
): void {
  const adminUser = localStorage.getItem('user_data')
  const adminToken = localStorage.getItem('auth_token')
  if (!adminUser || !adminToken) throw new Error('Sign in again first.')
  const { place, session, token } = started
  localStorage.setItem(KEY, JSON.stringify({ adminUser, adminToken, place, session } satisfies Stored))
  localStorage.setItem(
    'user_data',
    JSON.stringify({ ...JSON.parse(adminUser), role: 'OWNER', tenantId: place.id, tenant: place }),
  )
  localStorage.setItem('auth_token', token)
  localStorage.setItem('currentTenant', JSON.stringify(tenant))
  // A full load, so nothing the admin had open stays around
  window.location.href = '/dashboard'
}

export function saveViewAsSession(session: ViewAsSession): void {
  const stored = getViewAs()
  if (stored) localStorage.setItem(KEY, JSON.stringify({ ...stored, session }))
}

let leaving = false
/** True from the moment this tab goes back to the admin until the new page loads. */
export const isLeavingViewAs = () => leaving

/** Back to the admin's own sign-in, on the place's page. False when no place was being viewed. */
export function leaveViewAs(ended = false): boolean {
  if (leaving) return true
  const stored = getViewAs()
  if (!stored) return false
  leaving = true
  localStorage.setItem('user_data', stored.adminUser)
  localStorage.setItem('auth_token', stored.adminToken)
  localStorage.removeItem(KEY)
  window.location.href = `/tenants/${stored.place.id}${ended ? '?viewing=ended' : ''}`
  return true
}

export const forgetViewAs = () => localStorage.removeItem(KEY)
