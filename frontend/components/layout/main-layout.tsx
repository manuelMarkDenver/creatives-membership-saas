'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { MoreHorizontal } from 'lucide-react'
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { useDevices } from '@/lib/hooks/use-devices'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { useLeaveRequestCount } from '@/lib/hooks/use-leave-requests'
import { useHasStaffPage } from '@/lib/hooks/use-people'
import { useTenantContext } from '@/lib/providers/tenant-context'
import { setTenantContext } from '@/lib/api'
import {
  featureForPath,
  isCurrentPage,
  useRoleNavigation,
  type NavigationItem,
} from '@/lib/hooks/use-role-navigation'
import { authManager } from '@/lib/auth/auth-utils'
import { BillingBanner } from '@/components/billing/billing-banner'
import { FirstSteps } from '@/components/first-steps'
import { useTenantValidation } from '@/lib/hooks/use-auth-validation'
import { canUsePay } from '@/lib/pay-access'
import { hasPageFor, usePlaceConfig } from '@/lib/place-types'
import { APP_NAME, APP_WORDMARK_DARK, APP_WORDMARK_LIGHT } from '@/lib/branding'
import { cn } from '@/lib/utils'
import { getViewAs } from '@/lib/auth/view-as'
import { AccountMenu } from './account-menu'
import { DemoResetButton } from './demo-reset-button'
import TenantSwitcher from './tenant-switcher'
import { ViewAsBanner } from './view-as-banner'

interface MainLayoutProps {
  children: React.ReactNode
}

function MenuLink({ item, current, onClick }: { item: NavigationItem; current: boolean; onClick?: () => void }) {
  return (
    <Link
      href={item.href}
      onClick={onClick}
      aria-current={current ? 'page' : undefined}
      className={cn(
        'flex min-h-11 items-center gap-3 rounded-md px-3 text-[15px] font-medium',
        current ? 'bg-accent font-semibold text-accent-foreground' : 'hover:bg-muted',
      )}
    >
      <item.icon className="h-5 w-5 shrink-0" />
      <span className="truncate">{item.name}</span>
      {!!item.count && <Count n={item.count} quiet={item.quiet} className="ml-auto" />}
    </Link>
  )
}

/** How many wait, or in grey how many are not connected. */
function Count({ n, quiet, className }: { n: number; quiet?: boolean; className?: string }) {
  return (
    <span className={cn('min-w-5 rounded-full px-1.5 text-center text-xs font-bold leading-5', quiet ? 'bg-muted-foreground text-background' : 'bg-primary text-primary-foreground', className)}>
      {n > 99 ? '99+' : n}
      <span className="sr-only"> {quiet ? 'not connected' : 'waiting'}</span>
    </span>
  )
}

const BAR_ITEM =
  'flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-md px-0.5 text-xs font-medium'

export default function MainLayout({ children }: MainLayoutProps) {
  const [moreOpen, setMoreOpen] = useState(false)
  const pathname = usePathname() ?? ''
  // Signs out when the session has ended or the place no longer exists
  const { isReady } = useTenantValidation()
  const { data: profile, isLoading: profileLoading } = useProfile()
  const { currentTenant } = useTenantContext()

  // Clean up any corrupted saved sign-in data
  useEffect(() => {
    authManager.initialize()
  }, [])

  // Set tenant context when profile loads
  useEffect(() => {
    if (profile?.tenantId && !currentTenant) {
      setTenantContext(profile.tenantId)
    }
  }, [profile?.tenantId, currentTenant])

  // The place's type with its own switches: hides what it doesn't use, names its people.
  const { config: place, isLoaded: placeLoaded } = usePlaceConfig()
  const canSeePeople = ['SUPER_ADMIN', 'OWNER', 'MANAGER', 'STAFF'].includes(profile?.role as string)
  const { has: hasStaffPage } = useHasStaffPage(canSeePeople)
  const leaveRequests = useLeaveRequestCount()
  const { devices } = useDevices(profile?.tenantId, ['OWNER', 'MANAGER'].includes(profile?.role as string))
  const { groups, phoneItems, moreItems } = useRoleNavigation(
    profile?.role,
    placeLoaded ? place : undefined,
    currentTenant?.name,
    hasStaffPage,
    canUsePay(profile),
    leaveRequests,
    devices.filter((d) => d.state === 'offline').length,
  )
  const moreCount = moreItems.reduce((n, item) => n + (item.count ?? 0), 0)
  // An accountant only has Hours, leave requests, Staff pay and the schedules, so any other address goes to Hours. The server refuses the rest.
  const router = useRouter()
  const isAccountant = profile?.role === 'ACCOUNTANT'
  const elsewhere = isAccountant && !['/hours', '/leave-requests', '/staff-pay', '/settings/work-days'].some((p) => pathname === p || pathname.startsWith(`${p}/`))
  useEffect(() => {
    if (elsewhere) router.replace('/hours')
  }, [elsewhere, router])
  // A page this place doesn't have (e.g. plans at a home), reached by typing its address.
  const pageFeature = featureForPath(pathname)
  const pageUnavailable = placeLoaded && pageFeature !== null && !hasPageFor(place, pageFeature)

  if (!isReady || profileLoading || !profile || elsewhere) {
    return (
      <div className="flex min-h-screen items-center justify-center" role="status">
        <div className="text-center">
          <div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-4 border-muted border-t-primary" />
          <p className="text-muted-foreground">Loading...</p>
        </div>
      </div>
    )
  }

  const isSuperAdmin = profile.role === 'SUPER_ADMIN'
  const placeLabel = placeLoaded ? place.label : currentTenant?.placeConfig?.label ?? currentTenant?.category
  const placeName = currentTenant && (
    <div className="min-w-0">
      <p className="truncate text-sm font-semibold">{currentTenant.name}</p>
      <p className="truncate text-xs text-muted-foreground">
        {placeLabel}
        {currentTenant.isDemo && ' · Demo'}
      </p>
    </div>
  )

  const layoutContent = (
    <div className="min-h-screen">
      {/* Computer: menu on the left */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col gap-4 overflow-y-auto border-r bg-card px-3 py-5 lg:flex">
        <Link href={isSuperAdmin ? '/tenants' : isAccountant ? '/hours' : '/dashboard'} className="self-start px-2">
          <img src={APP_WORDMARK_LIGHT} alt={APP_NAME} className="h-8 w-auto dark:hidden" />
          <img src={APP_WORDMARK_DARK} alt={APP_NAME} className="hidden h-8 w-auto dark:block" />
        </Link>
        {isSuperAdmin ? (
          <TenantSwitcher />
        ) : (
          placeName && <div className="rounded-md bg-background px-3 py-2">{placeName}</div>
        )}
        <DemoResetButton tenant={currentTenant} role={profile.role} />
        <nav aria-label="Main menu" className="space-y-3">
          {groups.map((group, i) => (
            <div key={group.title ?? i} className={cn(i > 0 && 'border-t pt-3')}>
              {group.title && <p className="truncate px-3 pb-1 text-xs text-muted-foreground">{group.title}</p>}
              <ul className="space-y-0.5">
                {group.items.map((item) => (
                  <li key={item.href}>
                    <MenuLink item={item} current={isCurrentPage(item, pathname)} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className="mt-auto">
          <AccountMenu profile={profile} />
        </div>
      </aside>

      {/* Phone: place and account on top */}
      <header className="sticky top-0 z-40 flex min-h-14 items-center gap-3 border-b bg-card px-4 py-1.5 lg:hidden">
        <div className="min-w-0 flex-1">
          {isSuperAdmin ? (
            <TenantSwitcher />
          ) : (
            placeName || <img src={APP_WORDMARK_LIGHT} alt={APP_NAME} className="h-7 w-auto dark:hidden" />
          )}
        </div>
        <AccountMenu profile={profile} compact />
      </header>

      <div className="lg:sticky lg:top-0 lg:z-30 lg:ml-64">
        <ViewAsBanner />
      </div>
      <div className="lg:ml-64">
        <BillingBanner enabled={profile.role !== 'SUPER_ADMIN'} />
      </div>

      {/* pb leaves room for the phone bar */}
      <main className="px-4 pb-28 pt-5 sm:px-6 lg:ml-64 lg:px-8 lg:py-8">
        <div className="mx-auto max-w-6xl">
          {pageUnavailable ? (
            <div className="mx-auto max-w-md py-16 text-center">
              <h1 className="text-lg font-semibold">Not used at this place</h1>
              <p className="mt-2 text-muted-foreground">
                This page isn&apos;t part of a {place.label.toLowerCase()}.
              </p>
              {/* Without Hours there is nothing else for an accountant to go to */}
              {!(isAccountant && pageFeature === 'hours') && (
                <Link
                  href={isAccountant ? '/hours' : '/dashboard'}
                  className="mt-4 inline-flex min-h-11 items-center font-semibold text-accent-foreground underline"
                >
                  Back to {isAccountant ? 'Hours' : 'Overview'}
                </Link>
              )}
            </div>
          ) : (
            children
          )}
        </div>
      </main>

      {/* Phone: main pages along the bottom, the rest under More */}
      <nav
        aria-label="Main menu"
        className="fixed inset-x-0 bottom-0 z-40 flex border-t bg-card px-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] pt-1 lg:hidden"
      >
        {phoneItems.map((item) => {
          const current = isCurrentPage(item, pathname)
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={current ? 'page' : undefined}
              className={cn(BAR_ITEM, current && 'bg-accent font-semibold text-accent-foreground')}
            >
              <span className="relative">
                <item.icon className="h-5 w-5 shrink-0" />
                {!!item.count && <Count n={item.count} className="absolute -top-2 left-5" />}
              </span>
              <span className="line-clamp-2 max-w-full text-center leading-tight">{item.name}</span>
            </Link>
          )
        })}
        {moreItems.length > 0 && (
          <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
            <SheetTrigger
              className={cn(
                BAR_ITEM,
                moreItems.some((item) => isCurrentPage(item, pathname)) &&
                  'bg-accent font-semibold text-accent-foreground',
              )}
            >
              <span className="relative">
                <MoreHorizontal className="h-5 w-5 shrink-0" />
                {moreCount > 0 && <Count n={moreCount} quiet={moreItems.every((item) => !item.count || item.quiet)} className="absolute -top-2 left-5" />}
              </span>
              More
            </SheetTrigger>
            <SheetContent
              side="bottom"
              className="max-h-[80dvh] gap-1 overflow-y-auto rounded-t-xl bg-card p-4 pb-8"
            >
              <SheetTitle className="px-3 pb-2">More</SheetTitle>
              <SheetDescription className="sr-only">The rest of the menu</SheetDescription>
              {moreItems.map((item) => (
                <MenuLink
                  key={item.href}
                  item={item}
                  current={isCurrentPage(item, pathname)}
                  onClick={() => setMoreOpen(false)}
                />
              ))}
              <DemoResetButton tenant={currentTenant} role={profile.role} />
            </SheetContent>
          </Sheet>
        )}
      </nav>
    </div>
  )

  // First-time steps are for owners only, not for an admin looking at the place
  if (!getViewAs() && profile.role === 'OWNER' && profile.tenantId) {
    return <FirstSteps tenantId={profile.tenantId}>{layoutContent}</FirstSteps>
  }

  return layoutContent
}
