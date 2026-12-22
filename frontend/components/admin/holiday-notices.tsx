'use client'

import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { holidaysApi } from '@/lib/api/work-days'
import { HOLIDAYS_KEY } from '@/lib/hooks/use-work-days'

/** Super admin: a year whose holidays still have to be confirmed. Hidden when there is nothing. */
export function HolidayNotices() {
  const { data } = useQuery({ queryKey: [...HOLIDAYS_KEY, 'notices'], queryFn: holidaysApi.notices })
  if (!data?.notices.length) return null
  return (
    <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
      <h2 className="font-semibold">Holidays to confirm</h2>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
        {data.notices.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      <Link href="/admin/holidays" className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold underline">
        Open Holidays
      </Link>
    </section>
  )
}
