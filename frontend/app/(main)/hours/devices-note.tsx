'use client'

import { CloudOff } from 'lucide-react'
import { useDevices, sinceText } from '@/lib/hooks/use-devices'
import { manilaDay } from '@/lib/utils/manila-day'

/** Taps can still be on a device that isn't connected, so hours from then on may be incomplete. */
export function DevicesNote({ tenantId, branchId, to }: { tenantId: string; branchId: string; to: string }) {
  const { devices } = useDevices(tenantId)
  const away = devices.filter(
    (d) => d.state === 'offline' && (branchId === 'all' || d.branchId === branchId) && manilaDay(d.lastSyncAt!) <= to,
  )
  if (away.length === 0) return null
  return (
    <div role="status" className="flex gap-3 rounded-xl border bg-card px-4 py-3 text-sm">
      <CloudOff className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
      <ul className="min-w-0 space-y-1 break-words">
        {away.map((d) => (
          <li key={d.id}>
            {d.name} is not connected since {sinceText(d.lastSyncAt!)}. Taps made on it after that may be missing here.
          </li>
        ))}
      </ul>
    </div>
  )
}
