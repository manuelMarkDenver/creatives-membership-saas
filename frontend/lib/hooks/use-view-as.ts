import { useMutation } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { viewAsApi } from '@/lib/api/view-as'
import { enterViewAs } from '@/lib/auth/view-as'
import { apiError } from '@/lib/hooks/use-staff'
import type { Tenant } from '@/types'

/** Opens a place the way its owner sees it. Super admins only; the server checks. */
export function useViewAsOwner() {
  return useMutation({
    mutationFn: async (place: Tenant) => enterViewAs(await viewAsApi.start(place.id), place),
    onError: (error) => toast.error(apiError(error, 'Could not open the place. Try again.')),
  })
}
