import { useMutation, useQuery } from '@tanstack/react-query'
import { payApi, PayError } from '@/lib/api/pay'

export function usePayView(token: string, refetchInterval: number | false = false) {
  return useQuery({
    queryKey: ['pay', token],
    queryFn: () => payApi.view(token),
    retry: (failures, error) => !(error instanceof PayError && error.status === 404) && failures < 2,
    refetchInterval,
  })
}

/** Goes to the checkout. Stays "pending" while the browser leaves this page. */
export function usePayNow(token: string) {
  return useMutation({
    mutationFn: async () => {
      const { url } = await payApi.checkout(token)
      window.location.assign(url)
      await new Promise((resolve) => setTimeout(resolve, 5000))
    },
  })
}
