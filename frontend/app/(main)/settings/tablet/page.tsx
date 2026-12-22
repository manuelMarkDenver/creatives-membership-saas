'use client'

import { toast } from 'react-toastify'
import { PageHeader } from '@/components/layout/page-header'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useAuthValidation } from '@/lib/hooks/use-auth-validation'
import { apiError } from '@/lib/hooks/use-staff'
import { useTenantSettings, useUpdateTenantSettings } from '@/lib/hooks/use-tenant-settings'

/** What the tablet shows when someone taps. Saved as soon as it is switched. */
export default function TabletSettingsPage() {
  const { user } = useAuthValidation()
  const { data: settings, isLoading, isError } = useTenantSettings()
  const save = useUpdateTenantSettings()

  if (user && user.role !== 'OWNER') {
    return <p className="text-muted-foreground">Only the owner can change this.</p>
  }
  if (isLoading) return <p className="text-muted-foreground">Loading...</p>
  if (isError || !settings) {
    return <p className="text-destructive">Could not load the settings. Refresh the page to try again.</p>
  }

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader
        title="Devices"
        about="What it shows when someone taps."
        back={{ name: 'Settings', href: '/settings' }}
      />
      <div className="rounded-xl border bg-card">
        <Label
          htmlFor="tablet-photos"
          className="flex min-h-16 cursor-pointer items-center justify-between gap-4 px-4 py-2 font-normal"
        >
          <span>
            <span className="block text-base font-semibold">Show photos</span>
            <span className="block text-sm text-muted-foreground">
              Helps you see if it is their own card. Anyone near the device can see the photo. Off: only the avatar shows.
            </span>
          </span>
          <Switch
            id="tablet-photos"
            checked={save.isPending ? save.variables?.tabletPhotosEnabled : settings.tabletPhotosEnabled ?? true}
            disabled={save.isPending}
            onCheckedChange={(tabletPhotosEnabled) =>
              save.mutate(
                { tabletPhotosEnabled },
                {
                  onSuccess: () => toast.success('Saved. Devices follow in about a minute.'),
                  onError: (error) => toast.error(apiError(error, 'Could not save. Try again.')),
                },
              )
            }
          />
        </Label>
      </div>
    </div>
  )
}
