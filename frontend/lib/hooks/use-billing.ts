import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { billingApi } from '@/lib/api/billing'

export const billingKeys = {
  all: ['billing'] as const,
  place: (tenantId?: string) => [...billingKeys.all, 'place', tenantId ?? 'own'] as const,
  status: () => [...billingKeys.all, 'status'] as const,
  list: () => [...billingKeys.all, 'list'] as const,
}

/** One place's billing. Super admins pass the place; owners always get their own. */
export function useBilling(tenantId?: string, enabled = true) {
  return useQuery({
    queryKey: billingKeys.place(tenantId),
    queryFn: () => billingApi.get(tenantId),
    enabled,
    staleTime: 60 * 1000,
  })
}

/** State and dates of one's own place. Managers and staff may read it too. */
export function useBillingStatus(enabled = true) {
  return useQuery({
    queryKey: billingKeys.status(),
    queryFn: billingApi.status,
    enabled,
    staleTime: 60 * 1000,
  })
}

/** One line per place, for the Tenants page. */
export function useBillingList(enabled = true) {
  return useQuery({ queryKey: billingKeys.list(), queryFn: billingApi.list, enabled })
}

/** Runs a billing change, says what happened, and refreshes every billing figure on screen. */
export function useBillingAction<T, R>(run: (input: T) => Promise<R>, done: string | ((result: R) => string)) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: (result) => {
      toast.success(typeof done === 'string' ? done : done(result))
      return queryClient.invalidateQueries({ queryKey: billingKeys.all })
    },
    onError: (error: Error) => {
      toast.error(error.message || 'Something went wrong')
    },
  })
}
