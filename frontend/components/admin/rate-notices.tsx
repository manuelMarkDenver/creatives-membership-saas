'use client'

import Link from 'next/link'
import { useRateNotices } from '@/lib/hooks/use-official-rates'

/** Super admin: official rates that need a person. Hidden when there is nothing. */
export function RateNotices() {
  const { data } = useRateNotices()
  if (!data?.notices.length) return null
  return (
    <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
      <h2 className="font-semibold">Official rates to check</h2>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
        {data.notices.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      <Link href="/admin/official-rates" className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold underline">
        Open Official rates
      </Link>
    </section>
  )
}
