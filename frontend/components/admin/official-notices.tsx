'use client'

import Link from 'next/link'
import { useOfficialUpdates } from '@/lib/hooks/use-official-updates'

/** Super admin: holidays and official rates that wait for a decision. Hidden when there is nothing. */
export function OfficialNotices() {
  const { data } = useOfficialUpdates()
  if (!data?.items.length) return null
  return (
    <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
      <h2 className="font-semibold">Holidays and official rates to look at</h2>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
        {data.items.map((i) => (
          <li key={i.kind + i.id} className="break-words">
            {i.title}
          </li>
        ))}
      </ul>
      <Link href="/admin/official-updates" className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold underline">
        Open Official updates
      </Link>
    </section>
  )
}
