'use client'

import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { branchList } from '@/components/staff/branch-picker'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useBranchPerformance, useMemberGrowthStats, useOwnerInsights, useRevenueMetrics } from '@/lib/hooks/use-analytics'
import { useBranchesByTenant } from '@/lib/hooks/use-branches'
import type { DashboardWidgetKey, PlaceConfig } from '@/lib/place-types'
import { peso } from '@/lib/utils/peso'

type Period = 'today' | 'this_week' | 'this_month' | 'this_year'
const PERIODS: { value: Period; label: string; before: string }[] = [
  { value: 'today', label: 'Today', before: 'yesterday' },
  { value: 'this_week', label: 'This week', before: 'last week' },
  { value: 'this_month', label: 'This month', before: 'last month' },
  { value: 'this_year', label: 'This year', before: 'last year' },
]

/** A figure that isn't here is a dash, never a zero. */
const DASH = '—'
const ADVANCED = process.env.NEXT_PUBLIC_FEATURE_ADVANCED_ANALYTICS === 'true'

/** The owner's money, people and branches. Owners only: the server refuses these figures to anyone else. */
export function GymWidgets({
  widgets,
  place,
  tenantId,
}: {
  widgets: DashboardWidgetKey[]
  place: PlaceConfig
  tenantId: string
}) {
  const queryClient = useQueryClient()
  const [branch, setBranch] = useState('all')
  const [period, setPeriod] = useState<Period>('this_month')
  const query = { branchId: branch === 'all' ? undefined : branch, period }
  const { revenue: money, walkIns } = place.features

  const branchQuery = useBranchesByTenant(tenantId, { includeDeleted: false })
  const branches = branchList(branchQuery.data) as (ReturnType<typeof branchList>[number] & {
    _count?: { gymUserBranches?: number; activeMembers?: number }
  })[]
  const revenue = useRevenueMetrics(query, money)
  const growth = useMemberGrowthStats(query)
  const performance = useBranchPerformance({ period })
  const insights = useOwnerInsights(query)

  // Coming back to this page shows today's numbers, not the ones from a while ago.
  useEffect(() => {
    queryClient.invalidateQueries({ queryKey: ['analytics'] })
    queryClient.invalidateQueries({ queryKey: ['branches'] })
  }, [queryClient])

  const failed =
    branchQuery.isError || (money && revenue.isError) || growth.isError || performance.isError || (ADVANCED && insights.isError)
  const r = revenue.isError ? undefined : revenue.data
  const g = growth.isError ? undefined : growth.data
  const people = place.words.people
  const before = PERIODS.find((p) => p.value === period)?.before

  const figures: { label: string; value: string; note?: string }[] = [
    ...(money
      ? [
          {
            label: 'Money in',
            value: r ? peso(r.totalRevenue) : DASH,
            note:
              r && r.previousPeriodRevenue > 0
                ? r.growthAmount === 0
                  ? `Same as ${before}`
                  : `${r.growthAmount < 0 ? 'Down' : 'Up'} ${peso(Math.abs(r.growthAmount))} from ${before}`
                : undefined,
          },
          ...(walkIns
            ? [
                { label: 'From passes', value: r ? peso(r.subscriptionRevenue) : DASH },
                {
                  label: 'From walk-ins',
                  value: r ? peso(r.dailyRevenue) : DASH,
                  note: r ? `${r.dailyEntryCount.toLocaleString()} ${r.dailyEntryCount === 1 ? 'walk-in' : 'walk-ins'}` : undefined,
                },
              ]
            : []),
        ]
      : []),
    {
      label: `Active ${people.toLowerCase()}`,
      value: g ? g.activeMembers.toLocaleString() : DASH,
    },
    ...(ADVANCED && money
      ? [{ label: 'Collected', value: insights.data ? `${insights.data.collectionRate.toFixed(1)}%` : DASH }]
      : []),
  ]

  return (
    <div className="space-y-6">
      {(widgets.includes('business-overview') || widgets.includes('analytics')) && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto text-lg font-semibold">How it&apos;s going</h2>
            <Select value={period} onValueChange={(v) => setPeriod(v as Period)}>
              <SelectTrigger aria-label="Period">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PERIODS.map((p) => (
                  <SelectItem key={p.value} value={p.value}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {branches.length > 1 && (
              <Select value={branch} onValueChange={setBranch}>
                <SelectTrigger aria-label="Branch">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All branches</SelectItem>
                  {branches.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          {failed && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-destructive">
              Some figures couldn&apos;t load.
              <Button
                variant="outline"
                onClick={() => {
                  branchQuery.refetch()
                  if (money) revenue.refetch()
                  growth.refetch()
                  performance.refetch()
                  insights.refetch()
                }}
              >
                Try again
              </Button>
            </div>
          )}
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]">
            {figures.map((f) => (
              <div key={f.label} className="rounded-xl border bg-card p-4">
                <dt className="text-sm text-muted-foreground">{f.label}</dt>
                <dd className="text-xl font-bold tabular-nums sm:text-2xl">{f.value}</dd>
                {f.note && <dd className="text-sm text-muted-foreground">{f.note}</dd>}
              </div>
            ))}
          </dl>
        </section>
      )}

      {widgets.includes('branch-overview') && branches.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{branches.length === 1 ? 'Your branch' : `${branches.length} branches`}</h2>
          <ul className="divide-y rounded-xl border bg-card">
            {branches.map((b) => {
              const figure = performance.isError ? undefined : performance.data?.find((p) => p.branchId === b.id)
              const count = b._count?.gymUserBranches ?? b._count?.activeMembers
              return (
                <li key={b.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="break-words font-semibold">{b.name}</p>
                    <p className="break-words text-sm text-muted-foreground">{b.address || 'No address yet'}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    {money && <p className="font-semibold tabular-nums">{figure ? peso(figure.totalRevenue) : DASH}</p>}
                    <p className="text-sm text-muted-foreground">
                      {count ?? DASH} {people.toLowerCase()}
                    </p>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
}
