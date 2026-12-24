'use client'

import Link from 'next/link'
import { Copy } from 'lucide-react'
import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import type { AwayDevice } from '@/lib/api/devices'
import { sinceText, useAwayDevices } from '@/lib/hooks/use-devices'
import { APP_NAME } from '@/lib/branding'
import { manilaDate, manilaTime } from '@/lib/utils/manila-day'

/** What the owner should know, ready to paste. Tablets keep unsent taps until they are sent, and refuse cards after 3 days. */
const messageFor = (d: AwayDevice) =>
  `Hi${d.owner ? ` ${d.owner.name.split(' ')[0]}` : ''}, your ${APP_NAME} device "${d.name}" at ${d.placeName} has not been connected since ${manilaDate(d.lastSyncAt)}, ${manilaTime(d.lastSyncAt)}. ` +
  `Taps made on it since then are saved only on the device, so they don't show on the website yet. ` +
  `Please turn it on and connect it to the internet, and they will come in by themselves. ` +
  `Until then, please don't reset it or remove the app, or those taps are lost. After 3 days without a connection it stops accepting cards.`

/** Devices of all places that are not connected, with the owner to contact. */
export function AwayDevices() {
  const { data, isError } = useAwayDevices()
  const copy = (d: AwayDevice) =>
    navigator.clipboard.writeText(messageFor(d)).then(
      () => toast.success('Message copied'),
      () => toast.error('Could not copy'),
    )
  return (
    <section>
      <h2 className="mb-2 font-semibold">Devices not connected</h2>
      {isError ? (
        <p className="text-destructive">Could not load the devices. Refresh the page to try again.</p>
      ) : !data ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : data.length === 0 ? (
        <p className="text-muted-foreground">All devices are connected.</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {data.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0 break-words">
                <Link href={`/tenants/${d.placeId}`} className="font-semibold hover:underline">
                  {d.placeName}
                </Link>
                <p className="text-sm text-muted-foreground">
                  {d.name} · {d.branchName} ·{' '}
                  {d.state === 'offline' ? `Not connected since ${sinceText(d.lastSyncAt)}` : `Not used since ${manilaDate(d.lastSyncAt)}`}
                </p>
                <p className="flex flex-wrap gap-x-3 text-sm">
                  {d.owner ? (
                    <>
                      <span>{d.owner.name}</span>
                      {d.owner.phone && (
                        <a href={`tel:${d.owner.phone.replace(/[^\d+]/g, '')}`} className="text-primary underline">
                          {d.owner.phone}
                        </a>
                      )}
                      {d.owner.email && (
                        <a href={`mailto:${d.owner.email}`} className="break-all text-primary underline">
                          {d.owner.email}
                        </a>
                      )}
                    </>
                  ) : (
                    <span className="text-muted-foreground">No owner login</span>
                  )}
                </p>
              </div>
              {d.state === 'offline' && (
                <Button variant="outline" size="sm" onClick={() => copy(d)}>
                  <Copy />
                  Copy message
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
