'use client'

import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { paymentsAdminApi, type PaymentProblem } from '@/lib/api/billing-payments'
import { billingKeys, useBillingAction } from '@/lib/hooks/use-billing'
import { manilaDate } from '@/lib/utils/manila-day'

/** Super admin: online payments that came in but were not put on an invoice. Hidden when there are none. */
export function PaymentProblems() {
  const { data } = useQuery({ queryKey: [...billingKeys.all, 'problems'], queryFn: paymentsAdminApi.problems })
  if (!data?.length) return null
  return (
    <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
      <h2 className="font-semibold">Payments to check</h2>
      <p className="text-sm">This money came in, but no invoice was marked as paid.</p>
      <ul className="mt-3 divide-y divide-amber-200 dark:divide-amber-800">
        {data.map((p) => (
          <Problem key={p.id} payment={p} />
        ))}
      </ul>
    </section>
  )
}

function Problem({ payment: p }: { payment: PaymentProblem }) {
  const resolve = useBillingAction(() => paymentsAdminApi.resolve(p.id), 'Done.')
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
      <div className="min-w-0 break-words">
        <p className="font-semibold">
          {p.currency} {p.amount.toLocaleString('en-US')} from {p.placeName ?? 'an unknown place'}
          {p.invoiceNumber !== null && `, invoice #${p.invoiceNumber}`}
        </p>
        <p>{p.problem}.</p>
        <p className="break-all opacity-80">
          {manilaDate(p.createdAt)}, {p.method}, {p.reference}
        </p>
      </div>
      <div className="flex gap-2">
        {p.tenantId && (
          <Button variant="outline" size="sm" asChild>
            <Link href={`/billing?tenantId=${p.tenantId}`}>Open billing</Link>
          </Button>
        )}
        <Button variant="outline" size="sm" disabled={resolve.isPending} onClick={() => resolve.mutate(undefined)}>
          Done
        </Button>
      </div>
    </li>
  )
}
