import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { authManager, type AuthUser } from '@/lib/auth/auth-utils'
import { useTenantContext } from '@/lib/providers/tenant-context'
import type { Tenant } from '@/types'

/** Keeps the sign-in on this device. Nothing loaded for whoever used it before stays. */
export function useStartSession() {
  const queryClient = useQueryClient()
  const { setCurrentTenant } = useTenantContext()
  return useCallback(
    (user: AuthUser, token: string) => {
      queryClient.clear()
      authManager.setAuthData(user, token)
      // A super admin has no place of their own and picks one later
      setCurrentTenant((user.tenant as Tenant | null | undefined) ?? null)
    },
    [queryClient, setCurrentTenant],
  )
}
