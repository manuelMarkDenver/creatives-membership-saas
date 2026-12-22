import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { officialRatesApi } from '@/lib/api/official-rates'
import { apiError } from '@/lib/hooks/use-staff'

const KEY = ['official-rates'] as const

export const useOfficialRates = () => useQuery({ queryKey: [...KEY, 'overview'], queryFn: officialRatesApi.overview, staleTime: 0 })
export const useRateNotices = () => useQuery({ queryKey: [...KEY, 'notices'], queryFn: officialRatesApi.notices })
export const useComparison = (id: string) =>
  useQuery({ queryKey: [...KEY, 'compare', id], queryFn: () => officialRatesApi.compare(id), staleTime: 0, gcTime: 0 })

/** Runs a change, loads everything again, also after a refusal: that often means something changed meanwhile. */
export function useRateAction<T, R>(run: (input: T) => Promise<R>, done?: string, onDone?: () => void) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      if (done) toast.success(done)
      onDone?.()
    },
    onError: (e) => toast.error(apiError(e, 'Could not save. Try again.')),
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  })
}
