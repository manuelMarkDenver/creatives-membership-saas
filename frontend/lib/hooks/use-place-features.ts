import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { apiClient } from '@/lib/api/client'
import { apiError } from '@/lib/hooks/use-staff'
import { tenantKeys } from '@/lib/hooks/use-tenants'

/** Super admin: features and add-ons per place. Names, texts and prices come from the server. */

export interface PlaceSwitch {
  key: string
  name: string
  about: string
  on: boolean
  /** Why it can't be switched here. */
  blocked: string | null
  /** What to say before it is switched from where it is now. */
  confirm: string | null
  /** The position that doesn't match this kind of place, and why. Not there while the server is older. */
  misfit?: { when: boolean; why: string } | null
}
export interface FeatureSwitch extends PlaceSwitch {
  /** What this kind of place normally has. */
  usual: boolean
  /** Switched by hand, away from the usual. */
  changed: boolean
}
export interface AddOnSwitch extends PlaceSwitch {
  monthlyPrice: number | null
  /** What the price is for, after "₱299 a month". */
  priceFor: string
  freeForNow: boolean
}
export interface PlaceFeaturesList {
  /** The kind of place, in words. */
  kind: string
  /** Which of the four groups it is in. Not there while the server is older. */
  group?: string
  features: FeatureSwitch[]
  addOns: AddOnSwitch[]
  ownerChoices: { key: string; name: string; about: string; on: boolean }[]
}

export interface PlaceInShort {
  tenantId: string
  addOns: string[]
  changed: { key: string; name: string; on: boolean }[]
}

const keys = {
  all: ['place-features'] as const,
  place: (id: string) => ['place-features', id] as const,
}

export function usePlacesFeatures() {
  return useQuery({
    queryKey: keys.all,
    queryFn: async (): Promise<{ addOns: { key: string; name: string }[]; places: PlaceInShort[] }> =>
      (await apiClient.get('/admin/place-features')).data,
  })
}

export function usePlaceFeatures(tenantId: string) {
  return useQuery({
    queryKey: keys.place(tenantId),
    queryFn: async (): Promise<PlaceFeaturesList> => (await apiClient.get(`/admin/place-features/${tenantId}`)).data,
  })
}

/** Switches one feature or add-on, or with 'usual' puts the features back to the usual ones. */
export function useSwitchFeature(tenantId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (change: { key: string; on: boolean } | 'usual'): Promise<PlaceFeaturesList> =>
      (change === 'usual'
        ? await apiClient.post(`/admin/place-features/${tenantId}/usual`)
        : await apiClient.patch(`/admin/place-features/${tenantId}/${change.key}`, { on: change.on })
      ).data,
    onSuccess: (list) => {
      queryClient.setQueryData(keys.place(tenantId), list)
      toast.success('Saved')
    },
    onError: (error) => {
      toast.error(apiError(error, 'Could not save. Try again.'))
      queryClient.invalidateQueries({ queryKey: keys.place(tenantId) })
    },
    onSettled: () => {
      // The list of places, and the menu and pages of the place
      queryClient.invalidateQueries({ queryKey: keys.all, exact: true })
      queryClient.invalidateQueries({ queryKey: tenantKeys.lists() })
      queryClient.invalidateQueries({ queryKey: ['place-types', 'current'] })
      queryClient.invalidateQueries({ queryKey: ['cross-branch', tenantId] })
    },
  })
}
