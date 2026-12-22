import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { officialUpdatesApi } from '@/lib/api/official-updates'
import { apiError } from '@/lib/hooks/use-staff'

export const useOfficialUpdates = () =>
  useQuery({ queryKey: ['official-updates'], queryFn: officialUpdatesApi.overview, staleTime: 0 })

/** Loads everything that uses the lists again, also after a refusal: something changed meanwhile. */
export function useUpdateAction<T>(run: (input: T) => Promise<unknown>, done: string, onEnd?: () => void) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: () => toast.success(done),
    onError: (e) => toast.error(apiError(e, 'Could not save. Try again.')),
    onSettled: () => {
      onEnd?.()
      return Promise.all(['official-updates', 'official-rates', 'holidays', 'work-days', 'hours'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })))
    },
  })
}
