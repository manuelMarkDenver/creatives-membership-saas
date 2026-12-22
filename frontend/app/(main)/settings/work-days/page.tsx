'use client'

import Link from 'next/link'
import { PageHeader } from '@/components/layout/page-header'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { canUsePay } from '@/lib/pay-access'
import { hasStaffBreaks, usePlaceConfig } from '@/lib/place-types'
import { PlaceHolidayList } from './holidays'
import { LeavePageSettings } from './leave-page'
import { LeaveKinds } from './leave-kinds'
import { Schedules } from './schedules'

/** When people work here, which days are holidays and what leave they get. An accountant only looks. */
export default function WorkDaysPage() {
  const { data: profile } = useProfile()
  const { tenantId, config, isLoaded } = usePlaceConfig()
  const role = profile?.role as string | undefined
  if (!profile) return <p className="text-muted-foreground">Loading...</p>
  if (role === 'STAFF') return <p className="text-muted-foreground">Only owners and managers can open this page.</p>
  if (!tenantId) return <p className="text-muted-foreground">Pick a place first.</p>
  if (!isLoaded) return <p className="text-muted-foreground">Loading...</p>
  if (!hasStaffBreaks(config))
    return <p className="text-muted-foreground">Schedules are for people who work here. Turn on staff hours first.</p>
  const back =
    role === 'SUPER_ADMIN'
      ? { name: 'Place', href: `/tenants/${tenantId}` }
      : role === 'ACCOUNTANT'
        ? { name: 'Hours', href: '/hours' }
        : { name: 'Settings', href: '/settings' }
  const readOnly = role === 'ACCOUNTANT'
  return (
    <div key={tenantId} className="max-w-2xl space-y-8">
      <PageHeader
        title="Schedules and leave"
        about="For the marks on Hours: late, left early, absent, rest day, holiday and on leave."
        back={back}
      />
      <p className="-mt-6 text-sm text-muted-foreground">
        {/* Without the add-on there is no pay to change */}
        {!config.features.staffPay
          ? 'This changes no hours and no pay.'
          : 'This changes no hours. It changes pay only for what is switched on in Staff pay settings.'}{' '}
        {config.features.staffPay && canUsePay(profile) && (
          <Link href="/staff-pay/settings" className="font-semibold text-accent-foreground underline">
            Open Staff pay settings
          </Link>
        )}
      </p>
      <Schedules tenantId={tenantId} readOnly={readOnly} />
      <PlaceHolidayList tenantId={tenantId} readOnly={readOnly} />
      <LeaveKinds tenantId={tenantId} readOnly={readOnly} />
      {!readOnly && <LeavePageSettings tenantId={tenantId} />}
    </div>
  )
}
