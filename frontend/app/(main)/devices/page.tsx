'use client'

import { PageHeader } from '@/components/layout/page-header'
import type { Device } from '@/lib/api/devices'
import { sinceText, useDevices } from '@/lib/hooks/use-devices'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { usePlaceConfig } from '@/lib/place-types'
import { cn } from '@/lib/utils'
import { manilaDate } from '@/lib/utils/manila-day'

/** For owners and managers, only to look. Platform admins add and remove devices on their own page. */
export default function DevicesPage() {
  const { data: profile } = useProfile()
  const { tenantId } = usePlaceConfig()
  const allowed = ['OWNER', 'MANAGER'].includes(profile?.role as string)
  const { devices, isLoading, isError } = useDevices(tenantId, allowed)
  if (!profile) return <p className="text-muted-foreground">Loading...</p>
  if (!allowed) return <p className="text-muted-foreground">Only owners and managers can open this page.</p>

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Devices" about="The tablets, phones and other devices people tap their cards on." />
      {isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <p className="text-destructive">Could not load the devices. Refresh the page to try again.</p>
      ) : devices.length === 0 ? (
        <p className="text-muted-foreground">No devices here yet.</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {devices.map((d) => (
            <li key={d.id} className="flex min-h-16 gap-3 px-4 py-3">
              <span
                aria-hidden
                className={cn('mt-2 h-2.5 w-2.5 shrink-0 rounded-full', d.state === 'connected' ? 'bg-emerald-600' : 'bg-muted-foreground/40')}
              />
              <div className="min-w-0 break-words">
                <p className="font-semibold">{d.name}</p>
                <p className={cn(d.state !== 'connected' && 'text-muted-foreground')}>{stateText(d)}</p>
                {d.state === 'offline' && (
                  <p className="text-sm text-muted-foreground">
                    Its latest taps may not be here yet. Turn it on and connect it to the internet, and they come by themselves.
                  </p>
                )}
                {d.missing && (
                  <p className="text-sm text-amber-700 dark:text-amber-400">
                    Missing {d.missing.total.toLocaleString('en-US')} {d.missing.total === 1 ? 'change' : 'changes'}: {d.missing.text}
                  </p>
                )}
                <p className="text-sm text-muted-foreground">{d.branchName}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function stateText(d: Device): string {
  switch (d.state) {
    case 'connected':
      return 'Connected'
    case 'offline':
      return `Not connected since ${sinceText(d.lastSyncAt!)}`
    case 'unused':
      return `Not used since ${manilaDate(d.lastSyncAt!)}`
    case 'new':
      return 'Not set up yet'
    case 'off':
      return 'Turned off'
  }
}
