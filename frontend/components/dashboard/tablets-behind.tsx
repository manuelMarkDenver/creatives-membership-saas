'use client'

import { useQuery } from '@tanstack/react-query'
import { CloudOff } from 'lucide-react'
import { tabletsBehindApi, type TabletBehind } from '@/lib/api/tablets-behind'
import { manilaDate, manilaDay, manilaTime } from '@/lib/utils/manila-day'

/** Tablets sync every 30 seconds, so the notice goes away by itself soon after. */
const REFRESH_MS = 30_000

/** Tablets that miss changes made here. Nothing at all when there are none, or when it can't tell. */
export function TabletsBehind({ tenantId }: { tenantId: string }) {
  const { data, isError } = useQuery({
    queryKey: ['tablets-behind', tenantId],
    queryFn: tabletsBehindApi.list,
    enabled: !!tenantId,
    refetchInterval: REFRESH_MS,
    // An old answer could be wrong by now
    staleTime: 0,
    gcTime: 0,
  })
  if (isError || !data?.length) return null
  const behind = data.filter((t) => t.missing)
  const unused = data.filter((t) => !t.missing)
  // The branch only where names alone could be confused
  const several = new Set(data.map((t) => t.branchName)).size > 1
  const title = (t: TabletBehind) => (several ? `${t.name} (${t.branchName})` : t.name)

  return (
    <section aria-label="Devices" className="space-y-2">
      {behind.map((t) => (
        <div key={t.id} role="status" className="flex gap-3 rounded-xl border border-amber-400 bg-amber-50 px-4 py-3 dark:bg-amber-950/40">
          <CloudOff className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400" />
          <div className="min-w-0 break-words">
            <p className="font-semibold">
              {title(t)} is missing {t.missing!.total.toLocaleString('en-US')} {t.missing!.total === 1 ? 'change' : 'changes'}
            </p>
            <p>{t.missing!.text}</p>
            <p className="text-sm text-muted-foreground">
              Last synced {lastSync(t.lastSyncAt)}. It catches up by itself once it is on and has internet.
            </p>
          </div>
        </div>
      ))}
      {unused.map((t) => (
        <p key={t.id} className="break-words text-sm text-muted-foreground">
          {title(t)}: not used since {manilaDate(t.lastSyncAt)}.
        </p>
      ))}
    </section>
  )
}

const lastSync = (at: string) => (manilaDay(at) === manilaDay() ? `at ${manilaTime(at)}` : `${manilaDate(at)}, ${manilaTime(at)}`)
