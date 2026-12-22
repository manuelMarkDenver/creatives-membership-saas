import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { tenantSettingsApi, type TenantSettings } from '@/lib/api/tenant-settings'
import { useAuthValidation } from '@/lib/hooks/use-auth-validation'

export function useTenantSettings() {
  const { user } = useAuthValidation()

  return useQuery({
    queryKey: ['tenant-settings', user?.tenantId],
    queryFn: () => tenantSettingsApi.getSettings(),
    enabled: !!user?.tenantId,
  })
}

export function useUpdateTenantAdminEmails() {
  const queryClient = useQueryClient()
  const { user } = useAuthValidation()

  return useMutation({
    mutationFn: (data: {
      adminEmailRecipients: string[]
      emailNotificationsEnabled: boolean
    }) => tenantSettingsApi.updateAdminEmails(data),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['tenant-settings', user?.tenantId]
      })
    },
  })
}

export function useUpdateTenantSettings() {
  const queryClient = useQueryClient()
  const { user } = useAuthValidation()

  return useMutation({
    mutationFn: (data: {
      welcomeEmailEnabled?: boolean
      tenantSignupNotificationEnabled?: boolean
      tabletPhotosEnabled?: boolean
    }) => tenantSettingsApi.updateSettings(data),
    onSuccess: (saved) => {
      // Right away, so a switch doesn't jump back while the settings load again
      queryClient.setQueryData<TenantSettings>(['tenant-settings', user?.tenantId], (old) => ({ ...old, ...saved }))
      queryClient.invalidateQueries({
        queryKey: ['tenant-settings', user?.tenantId]
      })
    },
  })
}