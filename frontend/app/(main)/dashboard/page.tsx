'use client'

import { useState, useEffect } from 'react'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { useTenants, useSystemStats } from '@/lib/hooks/use-tenants'
import { useBranchesByTenant } from '@/lib/hooks/use-branches'
import { useRevenueMetrics, useOwnerInsights, useBranchPerformance, useMemberGrowthStats } from '@/lib/hooks/use-analytics'
import { formatPHPCompact, formatPHP } from '@/lib/utils/currency'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { CollapsibleStatsOverview, type StatItem } from '@/components/ui/collapsible-stats-overview'
import ChangePasswordModal from '@/components/modals/change-password-modal'
import { RevenueCard } from '@/components/analytics/revenue-card'
import { MetricCard } from '@/components/analytics/metric-card'
import { Building2, Users, MapPin, Crown, TrendingUp, Activity, Plus, Globe, Key, MoreHorizontal, ExternalLink, Settings, Eye, DollarSign, UserCheck, Percent, CalendarDays, CreditCard, ChevronDown, ChevronUp, BarChart3 } from 'lucide-react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import Link from 'next/link'
import { usePlaceConfig, type DashboardWidgetKey, type PlaceConfig } from '@/lib/place-types'
import { PRESENCE_WIDGETS, usePresenceDashboard } from '@/components/dashboard/presence-widgets'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

function SuperAdminDashboard() {
  const { data: systemStats, isLoading: statsLoading } = useSystemStats()
  const { data: tenantsData, isLoading: tenantsLoading } = useTenants(undefined, { enabled: true })
  const tenants = tenantsData || []
  const [recentTenantsExpanded, setRecentTenantsExpanded] = useState(true)

  if (statsLoading || tenantsLoading) {
    return <div className="animate-pulse">Loading Super Admin Dashboard...</div>
  }

  const stats = systemStats?.overview || {
    totalTenants: 0,
    totalBranches: 0,
    totalUsers: 0,
    activeTenants: 0,
    totalActiveSubscriptions: 0,
    totalSubscriptions: 0,
    totalRevenue: 0
  }

  // Prepare stats for mobile-first layout
  const dashboardStats: StatItem[] = [
    {
      key: 'totalTenants',
      label: 'Tenants',
      value: stats.totalTenants,
      icon: Building2,
      color: 'text-blue-700 dark:text-blue-400',
      description: `${stats.activeTenants} active`
    },
    {
      key: 'totalUsers',
      label: 'Users',
      value: stats.totalUsers,
      icon: Users,
      color: 'text-green-700 dark:text-green-400',
      description: 'All roles included'
    },
    {
      key: 'totalBranches',
      label: 'Branches',
      value: stats.totalBranches,
      icon: MapPin,
      color: 'text-purple-700 dark:text-purple-400',
      description: 'Across all tenants'
    },
    {
      key: 'activeSubscriptions',
      label: 'Active Subs',
      value: stats.totalActiveSubscriptions,
      icon: TrendingUp,
      color: 'text-emerald-700 dark:text-emerald-400',
      description: `of ${stats.totalSubscriptions} total`
    },
    {
      key: 'revenue',
      label: 'Revenue',
      value: formatPHPCompact(stats.totalRevenue / 100),
      icon: TrendingUp,
      color: 'text-indigo-700 dark:text-indigo-400',
      description: 'All time earnings'
    },
    {
      key: 'systemHealth',
      label: 'Health',
      value: 'Healthy',
      icon: Activity,
      color: 'text-green-700 dark:text-green-400',
      description: 'All systems operational'
    }
  ]

  // Compact summary for mobile (first 3 most important stats)
  const compactSummary = [
    dashboardStats[0], // Tenants
    dashboardStats[1], // Users  
    dashboardStats[3], // Active Subscriptions
  ]

  return (
    <div className="space-y-4">
      {/* Header - Mobile Optimized */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2">
            <Crown className="h-6 w-6 sm:h-8 sm:w-8 text-amber-500" />
            Super Admin Dashboard
          </h1>
          <p className="text-sm sm:text-base text-muted-foreground">
            System-wide overview and management
          </p>
        </div>
        <Link href="/tenants">
          <Button className="bg-amber-600 hover:bg-amber-700 w-full sm:w-auto">
            <Plus className="w-4 h-4 mr-2" />
            Create Tenant
          </Button>
        </Link>
      </div>

      {/* Mobile-First Stats Overview */}
      <CollapsibleStatsOverview 
        title="System Statistics"
        stats={dashboardStats}
        compactSummary={compactSummary}
      />

      {/* Recent Tenants - Collapsible on Mobile */}
      <Card className="border-2 shadow-md bg-white dark:bg-gray-800">
        <div 
          className="flex items-center justify-between p-4 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors"
          onClick={() => setRecentTenantsExpanded(!recentTenantsExpanded)}
        >
          <div className="flex items-center gap-2">
            <Globe className="h-5 w-5 text-blue-500" />
            <h3 className="font-semibold text-lg">Recent Tenants</h3>
          </div>
          <Button 
            variant="ghost" 
            size="sm" 
            className="h-8 w-8 p-0"
            onClick={(e) => {
              e.stopPropagation()
              setRecentTenantsExpanded(!recentTenantsExpanded)
            }}
          >
            {recentTenantsExpanded ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </Button>
        </div>
        
        {recentTenantsExpanded && (
          <CardContent className="pt-0">
            <p className="text-sm text-muted-foreground mb-4">
              Latest gym tenants added to the system
            </p>
            <div className="space-y-4">
            {(tenants || []).slice(0, 5).map((tenant: any) => (
              <div key={tenant.id} className="group relative flex items-center justify-between p-6 border rounded-xl hover:bg-gradient-to-r hover:from-gray-50 hover:to-blue-50 dark:hover:from-gray-800 dark:hover:to-blue-900/20 transition-all duration-200 hover:shadow-md hover:border-blue-200 dark:hover:border-blue-800">
                <div className="flex items-center space-x-4">
                  <div className="relative">
                    <div className="w-14 h-14 bg-gradient-to-br from-blue-500 to-purple-600 rounded-xl flex items-center justify-center text-white font-bold text-lg shadow-lg">
                      {tenant.name.charAt(0).toUpperCase()}
                    </div>
                    {/* Status indicator */}
                    <div className="absolute -top-1 -right-1 w-4 h-4 bg-green-500 border-2 border-white rounded-full"></div>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-3 mb-1">
                      <h4 className="font-bold text-lg text-gray-900 dark:text-white truncate">{tenant.name}</h4>
                      <div className="flex gap-1">
                        <Badge variant="secondary" className="text-xs px-2 py-1 rounded-full">
                          {tenant.placeConfig?.label ?? tenant.category?.replace('_', ' ')}
                        </Badge>
                        <Badge variant="outline" className="text-xs px-2 py-1 rounded-full border-blue-200 text-blue-700 dark:border-blue-800 dark:text-blue-400">
                          <MapPin className="w-3 h-3 mr-1" />
                          {(tenant.branches?.length || 0)} branches
                        </Badge>
                      </div>
                    </div>
                    <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">{tenant.email || tenant.address || 'No contact info'}</p>
                    <div className="flex items-center gap-4 text-xs text-gray-500 dark:text-gray-400">
                      <span className="flex items-center gap-1">
                        <Globe className="w-3 h-3" />
                        Created: {new Date(tenant.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                </div>
                
                <div className="flex items-center gap-4">
                  {/* Subscription Status Pills */}
                  <div className="hidden sm:flex flex-col gap-2 items-end">
                    {tenant.branches?.map((branch: any, index: number) => {
                      // Get the latest subscription for this branch
                      const latestSubscription = branch.subscriptions?.[0];
                      const isExpired = latestSubscription && new Date(latestSubscription.endDate) <= new Date();
                      const daysRemaining = latestSubscription 
                        ? Math.ceil((new Date(latestSubscription.endDate).getTime() - new Date().getTime()) / (1000 * 60 * 60 * 24))
                        : 0;
                      
                      return (
                        <div key={branch.id || index} className="flex items-center gap-2 bg-white dark:bg-gray-800 px-3 py-2 rounded-full border shadow-sm">
                          <div className="w-2 h-2 bg-blue-500 rounded-full"></div>
                          <span className="text-xs font-medium text-gray-700 dark:text-gray-300 truncate max-w-24">
                            {branch.name}
                          </span>
                          {latestSubscription ? (
                            <>
                              <Badge 
                                variant={isExpired ? 'destructive' : 
                                        latestSubscription.status === 'ACTIVE' ? 'default' : 'secondary'}
                                className="text-xs px-2 py-1 rounded-full"
                              >
                                {latestSubscription.plan?.name || 'Unknown'}
                              </Badge>
                              {!isExpired && latestSubscription.status === 'ACTIVE' && (
                                <span className="text-xs text-green-600 dark:text-green-400 font-medium">
                                  {daysRemaining > 0 
                                    ? `${daysRemaining}d left`
                                    : 'Expires today'}
                                </span>
                              )}
                              {isExpired && (
                                <span className="text-xs text-red-500 font-medium">
                                  Expired
                                </span>
                              )}
                            </>
                          ) : (
                            <Badge variant="outline" className="text-xs px-2 py-1 rounded-full border-orange-200 text-orange-600 dark:border-orange-800 dark:text-orange-400">
                              No subscription
                            </Badge>
                          )}
                        </div>
                      );
                    }) || (
                      <div className="text-xs text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-gray-800 px-3 py-2 rounded-full">
                        No subscription data available
                      </div>
                    )}
                  </div>
                  
                  {/* Action Buttons */}
                  <div className="flex items-center gap-2">
                    {/* Quick Actions */}
                    <div className="hidden md:flex gap-2">
                      <Button 
                        variant="outline" 
                        size="sm" 
                        className="h-8 px-3 text-xs hover:bg-blue-50 hover:border-blue-300 dark:hover:bg-blue-900/20"
                        onClick={() => window.open(`/dashboard?tenant=${tenant.id}`, '_blank')}
                      >
                        <Eye className="w-3 h-3 mr-1" />
                        View
                      </Button>
                      <Link href={`/tenants`}>
                        <Button 
                          variant="outline" 
                          size="sm" 
                          className="h-8 px-3 text-xs hover:bg-green-50 hover:border-green-300 dark:hover:bg-green-900/20"
                        >
                          <Settings className="w-3 h-3 mr-1" />
                          Manage
                        </Button>
                      </Link>
                    </div>
                    
                    {/* More Actions Dropdown */}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button 
                          variant="ghost" 
                          size="sm" 
                          className="h-8 w-8 p-0 hover:bg-gray-100 dark:hover:bg-gray-800 opacity-0 group-hover:opacity-100 transition-opacity"
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-48">
                        <DropdownMenuItem 
                          onClick={() => window.open(`/dashboard?tenant=${tenant.id}`, '_blank')}
                          className="cursor-pointer"
                        >
                          <Eye className="w-4 h-4 mr-2" />
                          View Details
                        </DropdownMenuItem>
                        <DropdownMenuItem asChild>
                          <Link href={`/tenants`} className="cursor-pointer flex items-center w-full">
                            <Settings className="w-4 h-4 mr-2" />
                            Manage Tenant
                          </Link>
                        </DropdownMenuItem>
                        <DropdownMenuItem 
                          onClick={() => window.open(`/tenants`, '_blank')}
                          className="cursor-pointer"
                        >
                          <ExternalLink className="w-4 h-4 mr-2" />
                          Open in New Tab
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
        )}
      </Card>
    </div>
  )
}

/**
 * The gym widgets (business overview, analytics, branch overview): today's owner dashboard,
 * unchanged for a gym. They share the branch / period filters, so they live together.
 */
function GymWidgets({ widgets, place }: { widgets: DashboardWidgetKey[]; place: PlaceConfig }) {
  const [selectedBranch, setSelectedBranch] = useState<string>('all')
  const [selectedPeriod, setSelectedPeriod] = useState<'today' | 'this_week' | 'this_month' | 'this_year'>('this_month')
  const [analyticsExpanded, setAnalyticsExpanded] = useState(true)
  const [branchOverviewExpanded, setBranchOverviewExpanded] = useState(true)

  const { data: profile } = useProfile()
  const { data: branchesData, isLoading: branchesLoading, refetch: refetchBranches } = useBranchesByTenant(
    profile?.tenantId || ''
  )
  const branches = branchesData || []

  const { data: revenueMetrics, isLoading: revenueLoading, refetch: refetchRevenue } = useRevenueMetrics({
    branchId: selectedBranch === 'all' ? undefined : selectedBranch,
    period: selectedPeriod,
  })

  const { data: ownerInsights, isLoading: insightsLoading, refetch: refetchInsights } = useOwnerInsights({
    branchId: selectedBranch === 'all' ? undefined : selectedBranch,
    period: selectedPeriod,
  })

  const { data: branchPerformance, refetch: refetchPerformance } = useBranchPerformance({
    period: selectedPeriod,
  })

  const { data: memberGrowth, isLoading: memberGrowthLoading, refetch: refetchGrowth } = useMemberGrowthStats({
    branchId: selectedBranch === 'all' ? undefined : selectedBranch,
    period: selectedPeriod,
  })

  // Force refetch dashboard data when component mounts
  useEffect(() => {
    // Small delay to ensure navigation is complete
    const timer = setTimeout(() => {
      refetchBranches()
      refetchRevenue()
      refetchInsights()
      refetchPerformance()
      refetchGrowth()
    }, 100)
    return () => clearTimeout(timer)
  }, [refetchBranches, refetchRevenue, refetchInsights, refetchPerformance, refetchGrowth])

  // Feature flag for advanced analytics
  const showAdvancedAnalytics = process.env.NEXT_PUBLIC_FEATURE_ADVANCED_ANALYTICS === 'true'

  if (branchesLoading) {
    return <div className="animate-pulse">Loading Owner Dashboard...</div>
  }

  // Calculate real stats from analytics data
  const totalMembers = memberGrowth?.totalMembers || 0
  const activeBranches = branches.length // All branches are active (soft delete is used)

  // Prepare owner dashboard stats
  const ownerStats: StatItem[] = [
    {
      key: 'branches',
      label: 'Branches',
      value: activeBranches,
      icon: MapPin,
      color: 'text-blue-700 dark:text-blue-400',
      description: `${activeBranches} of ${branches.length} active`
    },
    ...(place.features.revenue ? [{
      key: 'revenue',
      label: 'Revenue',
      value: revenueMetrics?.totalRevenue ? formatPHPCompact(revenueMetrics.totalRevenue) : '₱0',
      icon: TrendingUp,
      color: 'text-green-700 dark:text-green-400',
      description: 'Total revenue'
    }] : []),
    {
      key: 'activeMembers',
      label: place.words.people,
      value: totalMembers.toLocaleString(),
      icon: Users,
      color: 'text-purple-700 dark:text-purple-400',
      description: 'Across all branches'
    }
  ]

  return (
    <div className="space-y-4">
      {/* Mobile-First Stats Overview */}
      {widgets.includes('business-overview') && (
      <CollapsibleStatsOverview 
        title="Business Overview"
        stats={ownerStats}
        compactSummary={ownerStats.slice(0, 3)} // Show all 3 stats in compact view
      />
      )}

      {/* Analytics Section - Collapsible on Mobile */}
      {widgets.includes('analytics') && (
      <Card className="border-2 shadow-md">
        <div 
          className="flex items-center justify-between p-4 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors"
          onClick={() => setAnalyticsExpanded(!analyticsExpanded)}
        >
          <div className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-blue-500" />
            <h3 className="font-semibold text-lg">Analytics & Reports</h3>
          </div>
          <Button 
            variant="ghost" 
            size="sm" 
            className="h-8 w-8 p-0"
            onClick={(e) => {
              e.stopPropagation()
              setAnalyticsExpanded(!analyticsExpanded)
            }}
          >
            {analyticsExpanded ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </Button>
        </div>
        
        {analyticsExpanded && (
          <div className="p-4 pt-0 space-y-4">
            {/* Filters */}
            <div className="flex flex-col sm:flex-row gap-4">
              <div className="flex-1">
                <label className="text-sm font-medium mb-2 block">Branch Filter</label>
                <Select value={selectedBranch} onValueChange={setSelectedBranch}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select branch" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Branches</SelectItem>
                    {branches.map((branch: any) => (
                      <SelectItem key={branch.id} value={branch.id}>
                        {branch.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex-1">
                <label className="text-sm font-medium mb-2 block">Time Period</label>
                <Select value={selectedPeriod} onValueChange={(value: any) => setSelectedPeriod(value)}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select period" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="today">Today</SelectItem>
                    <SelectItem value="this_week">This Week</SelectItem>
                    <SelectItem value="this_month">This Month</SelectItem>
                    <SelectItem value="this_year">This Year</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            
            {/* Analytics Cards Grid */}
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
              <MetricCard
                title="Subscription Revenue"
                value={formatPHP(revenueMetrics?.subscriptionRevenue || 0)}
                subtitle="Membership income"
                icon={CreditCard}
                isLoading={revenueLoading}
              />
              <MetricCard
                title="Daily Revenue"
                value={formatPHP(revenueMetrics?.dailyRevenue || 0)}
                subtitle="Walk-in entries"
                icon={CalendarDays}
                isLoading={revenueLoading}
              />
              <RevenueCard
                totalRevenue={revenueMetrics?.totalRevenue || 0}
                growthRate={revenueMetrics?.growthRate || 0}
                growthAmount={revenueMetrics?.growthAmount || 0}
                isLoading={revenueLoading}
              />
              {showAdvancedAnalytics ? (
                <MetricCard
                  title="Collection Rate"
                  value={`${ownerInsights?.collectionRate.toFixed(1) || 0}%`}
                  subtitle="Payments vs expected"
                  icon={Percent}
                  isLoading={insightsLoading}
                />
              ) : (
                <MetricCard
                  title="Active Members"
                  value={memberGrowth?.activeMembers?.toLocaleString() || '0'}
                  subtitle={selectedBranch === 'all' ? 'All branches' : 'Selected branch'}
                  icon={Users}
                  isLoading={memberGrowthLoading}
                />
              )}
              <MetricCard
                title="Daily Sessions"
                value={revenueMetrics?.dailyEntryCount?.toLocaleString() || '0'}
                subtitle="Walk-in entries"
                icon={Activity}
                isLoading={revenueLoading}
              />
            </div>
            

          </div>
        )}
      </Card>
      )}

      {/* Branch Overview - Collapsible on Mobile */}
      {widgets.includes('branch-overview') && branches.length > 0 && (
        <Card className="border-2 shadow-md bg-white dark:bg-gray-800">
          <div 
            className="flex items-center justify-between p-4 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors"
            onClick={() => setBranchOverviewExpanded(!branchOverviewExpanded)}
          >
            <div className="flex items-center gap-2">
              <MapPin className="h-5 w-5 text-blue-500" />
              <h3 className="font-semibold text-lg">Branch Overview</h3>
            </div>
            <Button 
              variant="ghost" 
              size="sm" 
              className="h-8 w-8 p-0"
              onClick={(e) => {
                e.stopPropagation()
                setBranchOverviewExpanded(!branchOverviewExpanded)
              }}
            >
              {branchOverviewExpanded ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </Button>
          </div>
          
          {branchOverviewExpanded && (
            <CardContent className="pt-0">
              <p className="text-sm text-muted-foreground mb-4 px-4">
                Performance summary for all your locations
              </p>
              <div className="space-y-4">
                {branches.map((branch: any) => {
                  const performance = branchPerformance?.find((bp: any) => bp.branchId === branch.id)
                  const memberCount = branch._count?.gymUserBranches || branch._count?.activeMembers || 0
                  return (
                    <div key={branch.id} className="flex items-center justify-between p-4 border rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors">
                      <div className="flex-1">
                        <h4 className="font-semibold">{branch.name}</h4>
                        <p className="text-sm text-muted-foreground">{branch.address || 'No address set'}</p>
                        {performance && (
                          <div className="flex items-center gap-3 mt-2 text-xs text-muted-foreground">
                            <span className="flex items-center gap-1">
                              <Users className="h-3 w-3" />
                              {memberCount} {place.words.people.toLowerCase()}
                            </span>
                            {performance.totalRevenue > 0 && (
                              <span className="flex items-center gap-1 text-green-600 dark:text-green-400">
                                <TrendingUp className="h-3 w-3" />
                                {formatPHP(performance.totalRevenue)} revenue
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center space-x-2">
                        <Badge variant="default">
                          Active
                        </Badge>
                      </div>
                    </div>
                  )
                })}
              </div>
            </CardContent>
          )}
        </Card>
      )}
    </div>
  )
}

const GYM_WIDGETS: DashboardWidgetKey[] = ['business-overview', 'analytics', 'branch-overview']

/** Splits the widget list into runs: gym widgets go together (shared filters), others one by one. */
function widgetRuns(widgets: DashboardWidgetKey[]): DashboardWidgetKey[][] {
  const runs: DashboardWidgetKey[][] = []
  for (const w of widgets) {
    const last = runs[runs.length - 1]
    if (GYM_WIDGETS.includes(w) && last && GYM_WIDGETS.includes(last[0])) last.push(w)
    else runs.push([w])
  }
  return runs
}

/**
 * The owner's (and, for places with no gym widgets, the manager's) dashboard: the place type's
 * widget list, in order. A gym gets exactly today's owner dashboard.
 */
function PlaceDashboard({ role }: { role: string }) {
  const [changePasswordOpen, setChangePasswordOpen] = useState(false)
  const { data: profile } = useProfile()
  const { config: place, isLoaded } = usePlaceConfig()
  // Managers see only the presence widgets (the money ones were never theirs).
  const widgets = role === 'OWNER' ? place.dashboard : place.dashboard.filter((w) => w in PRESENCE_WIDGETS)
  const needsPresence = widgets.some((w) => w in PRESENCE_WIDGETS)
  const presence = usePresenceDashboard(isLoaded && needsPresence)

  if (!isLoaded) {
    return <div className="animate-pulse">Loading dashboard...</div>
  }

  return (
    <div className="space-y-4">
      {/* Header - Mobile Optimized */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2">
            <Building2 className="h-6 w-6 sm:h-8 sm:w-8 text-blue-500" />
            {role === 'OWNER' ? 'Owner Dashboard' : 'Dashboard'}
          </h1>
          <p className="text-sm sm:text-base text-muted-foreground">
            Welcome back, {profile?.firstName}! Here's your business overview.
          </p>
        </div>
        <Button 
          onClick={() => setChangePasswordOpen(true)}
          variant="outline"
          className="w-full sm:w-auto"
        >
          <Key className="w-4 h-4 mr-2" />
          Change Password
        </Button>
      </div>

      {widgetRuns(widgets).map((run) => {
        if (GYM_WIDGETS.includes(run[0])) {
          return <GymWidgets key={run.join('+')} widgets={run} place={place} />
        }
        const Widget = PRESENCE_WIDGETS[run[0] as keyof typeof PRESENCE_WIDGETS]
        return Widget ? (
          <Widget key={run[0]} data={presence.data} isLoading={presence.isLoading} place={place} />
        ) : null
      })}

      {/* Change Password Modal */}
      <ChangePasswordModal 
        open={changePasswordOpen} 
        onOpenChange={setChangePasswordOpen} 
      />
    </div>
  )
}

/** Managers: the presence widgets of places that track who is in; the default page otherwise. */
function ManagerDashboard() {
  const { config: place, isLoaded } = usePlaceConfig()
  if (!isLoaded) return <div className="animate-pulse">Loading dashboard...</div>
  return place.dashboard.some((w) => w in PRESENCE_WIDGETS) ? <PlaceDashboard role="MANAGER" /> : <DefaultDashboard />
}

function DefaultDashboard() {
  const [changePasswordOpen, setChangePasswordOpen] = useState(false)
  const { data: profile } = useProfile()
  
  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Dashboard</h1>
          <p className="text-muted-foreground">
            Welcome, {profile?.firstName}!
          </p>
        </div>
        <Button 
          onClick={() => setChangePasswordOpen(true)}
          variant="outline"
          className="w-full sm:w-auto"
        >
          <Key className="w-4 h-4 mr-2" />
          Change Password
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Welcome to the System</CardTitle>
          <CardDescription>
            Your role: {profile?.role?.replace('_', ' ')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p>Here you can view analytics and reports based on your access level.</p>
        </CardContent>
      </Card>
      
      {/* Change Password Modal */}
      <ChangePasswordModal 
        open={changePasswordOpen} 
        onOpenChange={setChangePasswordOpen} 
      />
    </div>
  )
}

export default function DashboardPage() {
  const { data: profile } = useProfile()

  if (!profile) {
    return <div className="animate-pulse">Loading dashboard...</div>
  }

  if (profile.role === 'SUPER_ADMIN') {
    return <SuperAdminDashboard />
  }

  if (profile.role === 'OWNER') {
    return <PlaceDashboard role="OWNER" />
  }

  if (profile.role === 'MANAGER') {
    return <ManagerDashboard />
  }

  if (profile.role === 'CLIENT') {
    return <DefaultDashboard />
  }

  return <DefaultDashboard />
}
