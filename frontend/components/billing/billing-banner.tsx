'use client'

import Link from 'next/link'
import { Clock } from 'lucide-react'
import { useBilling, useBillingStatus } from '@/lib/hooks/use-billing'
import { useProfile } from '@/lib/hooks/use-gym-users'
import type { BillingOverview, BillingStatus } from '@/lib/api/billing'
import { formatDay } from '@/lib/utils/billing-format'

const STOPPED = 'Taps have stopped and you can only look until it is renewed.'

function ownerMessage(b: BillingOverview): string | null {
  if (b.complimentary) return null
  const plan = b.onTrial ? 'free trial' : 'plan'
  const lastDay = formatDay(b.lastDay)
  if (b.state === 'ended') return `Your ${plan} ended on ${lastDay}. ${STOPPED}`
  if (b.state === 'grace') {
    return `Your ${plan} ended on ${lastDay}. Everything works until ${formatDay(b.lastWorkingDay)}. Please renew by then.`
  }
  if (b.state === 'warning') return `Your ${plan} ends on ${lastDay}. Renew to keep it going.`
  if (b.overLimit) {
    return `You have ${b.people} ${b.words.people.toLowerCase()} and your limit is ${b.limit}. Everyone can still tap, but you can't add new people.`
  }
  return null
}

function staffMessage(b: BillingStatus): string | null {
  if (!b.lastDay || !b.lastWorkingDay) return null
  const ended = `This place's ${b.onTrial ? 'free trial' : 'plan'} ended on ${formatDay(b.lastDay)}.`
  if (b.state === 'ended') return `${ended} ${STOPPED} Please tell the owner.`
  if (b.state === 'grace') {
    return `${ended} Everything works until ${formatDay(b.lastWorkingDay)}. Please tell the owner.`
  }
  return null
}

/**
 * On every page: the plan is about to end, has ended, or is over its limit. Managers and staff only
 * hear that it ended, and can't open Billing. The server does the stopping, not this.
 */
export function BillingBanner({ enabled }: { enabled: boolean }) {
  const role = useProfile().data?.role
  const isOwner = role === 'OWNER'
  const isStaff = role === 'MANAGER' || role === 'STAFF'
  const { data: overview } = useBilling(undefined, enabled && isOwner)
  const { data: status } = useBillingStatus(enabled && isStaff)
  if (!enabled) return null
  const message = isOwner ? overview && ownerMessage(overview) : isStaff ? status && staffMessage(status) : null
  if (!message) return null
  const state = isOwner ? overview?.state : status?.state
  const urgent = state === 'grace' || state === 'ended'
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
        {message}
        {isOwner && (
          <>
            {' '}
            <Link href="/billing" className="font-medium underline">
              Open Billing
            </Link>
          </>
        )}
      </p>
    </div>
  )
}
