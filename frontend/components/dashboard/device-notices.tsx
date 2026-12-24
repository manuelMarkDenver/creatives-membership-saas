'use client'

import Link from 'next/link'
import { ChevronRight, CloudOff } from 'lucide-react'
import type { Device } from '@/lib/api/devices'
import { sinceText, useDevices } from '@/lib/hooks/use-devices'
import { manilaDate } from '@/lib/utils/manila-day'

/**
 * Devices that need a look. Amber only when one misses changes; just not connected is grey, because many
 * places turn it off at night. Nothing at all when everything is connected.
 */
export function DeviceNotices({ tenantId }: { tenantId: string }) {
  const { devices } = useDevices(tenantId)
  const behind = devices.filter((d) => d.missing)
  const away = devices.filter((d) => d.state === 'offline' && !d.missing)
  const unused = devices.filter((d) => d.state === 'unused')
  if (behind.length + away.length + unused.length === 0) return null
  // The branch only where names alone could be confused
  const several = new Set(devices.map((d) => d.branchName)).size > 1
  const title = (d: Device) => (several ? `${d.name} (${d.branchName})` : d.name)

  return (
    <section aria-label="Devices" className="space-y-2">
      {behind.map((d) => (
        <div key={d.id} role="status" className="flex gap-3 rounded-xl border border-amber-400 bg-amber-50 px-4 py-3 dark:bg-amber-950/40">
          <CloudOff className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400" />
          <div className="min-w-0 break-words">
            <p className="font-semibold">
              {title(d)} is missing {d.missing!.total.toLocaleString('en-US')} {d.missing!.total === 1 ? 'change' : 'changes'}
            </p>
            <p>{d.missing!.text}</p>
            <p className="text-sm text-muted-foreground">
              Not connected since {sinceText(d.lastSyncAt!)}. It catches up by itself once it is on and has internet.
            </p>
          </div>
        </div>
      ))}
      {away.length > 0 && (
        <Link href="/devices" className="flex min-h-12 items-center gap-3 rounded-xl border bg-card px-4 py-2 hover:bg-accent/50">
          <CloudOff className="h-5 w-5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 break-words">
            {away.length === 1 ? `${title(away[0])} is not connected since ${sinceText(away[0].lastSyncAt!)}` : `${away.length} devices are not connected`}
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
        </Link>
      )}
      {unused.map((d) => (
        <p key={d.id} className="break-words text-sm text-muted-foreground">
          {title(d)}: not used since {manilaDate(d.lastSyncAt!)}.
        </p>
      ))}
    </section>
  )
}
