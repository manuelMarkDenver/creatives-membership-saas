'use client'

import { Suspense } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { AlertTriangle } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { AddBlocks, NextPeriod, Renew } from '@/components/billing/owner-actions'
import { Invoices, UnpaidInvoice } from '@/components/billing/invoices'
import { AdminControls } from '@/components/billing/admin-controls'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { useBilling } from '@/lib/hooks/use-billing'
import { useTenantContext } from '@/lib/providers/tenant-context'
import type { BillingOverview } from '@/lib/api/billing'
import { count, formatDay, pesos } from '@/lib/utils/billing-format'

export default function BillingPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading billing...</p>}>
      <Billing />
    </Suspense>
  )
}

function Billing() {
  const { data: profile } = useProfile()
  const { currentTenant } = useTenantContext()
  const params = useSearchParams()
  const isSuperAdmin = profile?.role === 'SUPER_ADMIN'
  const isOwner = profile?.role === 'OWNER'
  // Owners always get their own place; a super admin comes from Tenants or uses the place picked in the switcher.
  const tenantId = isSuperAdmin ? params.get('tenantId') ?? currentTenant?.id : undefined
  const { data: billing, isLoading, error } = useBilling(tenantId, isOwner || (isSuperAdmin && !!tenantId))

  if (profile && !isOwner && !isSuperAdmin) {
    return <p className="text-sm text-muted-foreground">Only the owner can see billing.</p>
  }
  if (isSuperAdmin && !tenantId) {
    return (
      <p className="text-sm text-muted-foreground">
        Pick a place on the <Link href="/tenants" className="underline">Places</Link> page first.
      </p>
    )
  }
  if (error) return <p className="text-sm text-red-600">Could not load billing. {error.message}</p>
  if (isLoading || !billing) return <p className="text-sm text-muted-foreground">Loading billing...</p>

  const unpaid = billing.invoices.find((i) => i.status === 'PENDING')
  const periodOver = billing.state === 'grace' || billing.state === 'ended'

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Billing</h1>
        <p className="text-muted-foreground">What {billing.tenant.name} pays Tap1k.</p>
      </div>

      {billing.overLimit && <OverLimit billing={billing} />}

      <div className="grid gap-4 md:grid-cols-3">
        <PeopleCard billing={billing} />
        <PriceCard billing={billing} />
        <PeriodCard billing={billing} />
      </div>

      {unpaid && <UnpaidInvoice invoice={unpaid} tenantId={tenantId} isSuperAdmin={isSuperAdmin} />}

      {!billing.complimentary && !unpaid && (
        <div className="grid items-start gap-4 md:grid-cols-2">
          {billing.canAddBlocks && !periodOver && <AddBlocks billing={billing} tenantId={tenantId} />}
          <Renew billing={billing} tenantId={tenantId} />
          {billing.canAddBlocks && !periodOver && <NextPeriod billing={billing} tenantId={tenantId} />}
        </div>
      )}

      <Invoices invoices={billing.invoices} />

      {isSuperAdmin && billing.admin && <AdminControls key={`${billing.tenant.id}-${billing.blocks}`} billing={billing} />}
    </div>
  )
}

function OverLimit({ billing }: { billing: BillingOverview }) {
  const people = billing.words.people.toLowerCase()
  return (
    <Alert className="border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
      <AlertTriangle className="h-4 w-4" />
      <AlertDescription className="text-inherit">
        You have {billing.people} {people} and your limit is {billing.limit}.
        {billing.state !== 'ended' && ' Everyone can still tap.'}
        {billing.canAddBlocks ? ' Add a block to add new people.' : ' Contact Tap1k to add new people.'}
      </AlertDescription>
    </Alert>
  )
}

function PeopleCard({ billing }: { billing: BillingOverview }) {
  const { people, limit } = billing
  const share = limit ? Math.min(100, Math.round((people / limit) * 100)) : 0
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardDescription>{billing.words.people}</CardDescription>
        <CardTitle className="text-2xl">
          {people}
          {limit !== null && <span className="text-base font-normal text-muted-foreground"> of {limit}</span>}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm text-muted-foreground">
        {limit !== null && (
          <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div
              className={`h-full rounded-full ${billing.overLimit ? 'bg-amber-500' : 'bg-blue-600'}`}
              style={{ width: `${share}%` }}
            />
          </div>
        )}
        <p>
          {limit === null
            ? 'No limit.'
            : `${count(billing.blocks, 'block')} of ${billing.blockSize}. Staff who tap count too. Website logins don't.`}
        </p>
        {limit !== null && billing.nextBlocks !== null && <p>Next period: {count(billing.nextBlocks, 'block')}.</p>}
      </CardContent>
    </Card>
  )
}

function PriceCard({ billing }: { billing: BillingOverview }) {
  const { prices, blocks } = billing
  const extraBlocks = blocks - 1
  const extraBranches = prices.extraBranchPrice > 0 ? Math.max(0, billing.branches - 1) : 0
  const yearly = billing.cycle === 'YEARLY'
  if (billing.complimentary) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardDescription>Price</CardDescription>
          <CardTitle className="text-2xl">Free</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">This place uses Tap1k for free.</CardContent>
      </Card>
    )
  }
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardDescription>{billing.onTrial ? 'Price after the trial' : 'Price'}</CardDescription>
        <CardTitle className="text-2xl">
          {pesos(yearly ? billing.yearlyPrice : billing.monthlyPrice)}
          <span className="text-base font-normal text-muted-foreground"> a {yearly ? 'year' : 'month'}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-sm text-muted-foreground">
        <p>First block: {pesos(prices.firstBlockPrice)} a month</p>
        {extraBlocks > 0 && (
          <p>
            {count(extraBlocks, 'more block')}: {pesos(extraBlocks * prices.extraBlockPrice)} a month
          </p>
        )}
        {extraBranches > 0 && (
          <p>
            {count(extraBranches, 'more branch', 'more branches')}: {pesos(extraBranches * prices.extraBranchPrice)} a
            month
          </p>
        )}
        <p>A year costs {prices.yearlyMonths} months.</p>
      </CardContent>
    </Card>
  )
}

function PeriodCard({ billing }: { billing: BillingOverview }) {
  if (billing.complimentary) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardDescription>Paid until</CardDescription>
          <CardTitle className="text-2xl">No end date</CardTitle>
        </CardHeader>
      </Card>
    )
  }
  const over = billing.state === 'grace' || billing.state === 'ended'
  const label = billing.onTrial ? (over ? 'Free trial ended' : 'Free trial until') : over ? 'Ended' : 'Paid until'
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl">{formatDay(billing.lastDay)}</CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        {over ? (
          <Badge variant="destructive">Payment due</Badge>
        ) : (
          <p>{billing.daysLeft === 1 ? 'Today is the last day.' : `${billing.daysLeft} days left, today included.`}</p>
        )}
      </CardContent>
    </Card>
  )
}
