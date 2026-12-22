import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { apiError } from '@/lib/hooks/use-staff'

export const workDaysKey = (tenantId: string | null, ...more: unknown[]) => ['work-days', tenantId, ...more]
export const HOLIDAYS_KEY = ['holidays'] as const

/** Runs a change, then loads schedules, holidays, leave and marks again, also after a refusal. */
export function useWorkDaysAction<T = void>(run: (input: T) => Promise<unknown>, done?: string, onDone?: () => void) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      if (done) toast.success(done)
      onDone?.()
    },
    onError: (e) => toast.error(apiError(e, 'Could not save. Try again.')),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['work-days'] })
      queryClient.invalidateQueries({ queryKey: HOLIDAYS_KEY })
      queryClient.invalidateQueries({ queryKey: ['official-updates'] })
      queryClient.invalidateQueries({ queryKey: ['hours'] }) // the marks are there
    },
  })
}
