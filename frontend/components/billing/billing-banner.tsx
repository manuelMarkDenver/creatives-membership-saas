'use client'

import Link from 'next/link'
import { Clock } from 'lucide-react'
import { useBilling } from '@/lib/hooks/use-billing'
import type { BillingOverview } from '@/lib/api/billing'
import { addDaysTo, formatDay } from '@/lib/utils/billing-format'

const GRACE_DAYS = 7

function messageFor(b: BillingOverview): string | null {
  if (b.complimentary) return null
  const plan = b.onTrial ? 'free trial' : 'plan'
  const lastDay = formatDay(b.lastDay)
  if (b.state === 'ended') return `Your ${plan} ended on ${lastDay}. Please renew.`
  if (b.state === 'grace') {
    return `Your ${plan} ended on ${lastDay}. Please renew by ${formatDay(addDaysTo(b.lastDay, GRACE_DAYS))}.`
  }
  if (b.state === 'warning') return `Your ${plan} ends on ${lastDay}. Renew to keep it going.`
  if (b.overLimit) {
    return `You have ${b.people} ${b.words.people.toLowerCase()} and your limit is ${b.limit}. Everyone can still tap, but you can't add new people.`
  }
  return null
}

/** For the owner, on every page: the plan is about to end, has ended, or is over its limit. Blocks nothing. */
export function BillingBanner({ enabled }: { enabled: boolean }) {
  const { data } = useBilling(undefined, enabled)
  const message = enabled && data ? messageFor(data) : null
  if (!message) return null
  const urgent = data?.state === 'grace' || data?.state === 'ended'
  return (
    <div
      role="status"
      className={`flex items-center gap-2 border-b px-4 py-3 text-sm sm:px-6 lg:px-8 ${
        urgent
          ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200'
          : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200'
      }`}
    >
      <Clock className="h-4 w-4 shrink-0" />
      <p>
        {message}{' '}
        <Link href="/billing" className="font-medium underline">
          Open Billing
        </Link>
      </p>
    </div>
  )
}
