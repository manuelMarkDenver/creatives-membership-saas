'use client'

import { useQuery } from '@tanstack/react-query'
import { apiClient } from '@/lib/api/client'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { useTenantContext } from '@/lib/providers/tenant-context'

/**
 * Place types on the web. The list and every place's config come from the server
 * (backend/src/modules/place-types/place-types.ts); this file only has the shapes and a fallback
 * used until the server answers.
 */

export type MemberBilling = 'PASSES' | 'NONE'

export interface PlaceFeatures {
  plans: boolean
  walkIns: boolean
  revenue: boolean
  expiry: boolean
  hours: boolean
  activities: boolean
  staffHours: boolean
  staffPay: boolean
}
export type FeatureKey = keyof PlaceFeatures

export type DashboardWidgetKey =
  | 'business-overview'
  | 'analytics'
  | 'branch-overview'
  | 'in-now'
  | 'today'
  | 'week-hours'
  | 'missing-tap-outs'

export interface PlaceTypeDefinition {
  key: string
  label: string
  group: string
  /** One of the four groups people see, or 'other'. Not there while the server is older than the website. */
  template?: string
  words: { person: string; people: string; in: string; out: string }
  memberBilling: MemberBilling
  features: PlaceFeatures
  dashboard: DashboardWidgetKey[]
  notAvailable: string[]
}

export interface PlaceConfig extends PlaceTypeDefinition {
  typeFeatures: PlaceFeatures
  overrides: Partial<PlaceFeatures>
  /** ISO code of the place, for phone numbers. */
  country?: string
}

/** Has a list of breaks for its staff (activity-defaults.ts on the server). */
export const hasStaffBreaks = (place: PlaceConfig) => place.features.staffHours || place.group === 'time-clock'

/** Whether a page that needs this feature has something to show here. Staff breaks are on the activities page. */
export const hasPageFor = (place: PlaceConfig, feature: FeatureKey) =>
  place.features[feature] || (feature === 'activities' && hasStaffBreaks(place))

/** The activities page only has the staff breaks where activities are off. */
export const activitiesPageName = (place: PlaceConfig) => (place.features.activities ? 'Activities' : 'Staff breaks')

/** A household has one branch (place-templates.ts on the server, which refuses more). */
export const hasOneBranch = (place: PlaceConfig) => place.template === 'households' || place.key === 'home'

export interface PlaceTypesList {
  /** The four groups and "Other". Not there while the server is older than the website. */
  templates?: { key: string; label: string }[]
  groups: { key: string; label: string }[]
  types: PlaceTypeDefinition[]
  featureKeys: FeatureKey[]
}

/**
 * Until the server answers: today's gym behaviour, so nothing a gym uses disappears. Pages that
 * differ per place (dashboard) wait for the real config instead.
 */
export const FALLBACK_PLACE_CONFIG: PlaceConfig = {
  key: 'gym',
  label: 'Gym',
  group: 'pay-for-access',
  words: { person: 'Member', people: 'Members', in: 'In', out: 'Out' },
  memberBilling: 'PASSES',
  features: { plans: true, walkIns: true, revenue: true, expiry: true, hours: true, activities: true, staffHours: false, staffPay: false },
  dashboard: ['business-overview', 'analytics', 'branch-overview'],
  notAvailable: [],
  typeFeatures: { plans: true, walkIns: true, revenue: true, expiry: true, hours: true, activities: true, staffHours: false, staffPay: false },
  overrides: {},
}

export const placeTypeKeys = {
  list: ['place-types'] as const,
  current: (tenantId: string | null) => ['place-types', 'current', tenantId] as const,
}

/** All types and groups (super admin's select). */
export function usePlaceTypes() {
  return useQuery({
    queryKey: placeTypeKeys.list,
    queryFn: async (): Promise<PlaceTypesList> => (await apiClient.get('/place-types')).data,
    staleTime: 60 * 60 * 1000,
  })
}

/**
 * The current place's config (its type with its own switches), fresh from the server.
 * Super admins get the place picked in the tenant switcher.
 */
export function usePlaceConfig() {
  const { data: profile } = useProfile()
  const { currentTenant } = useTenantContext()
  const tenantId =
    profile?.role === 'SUPER_ADMIN' ? currentTenant?.id ?? null : profile?.tenantId ?? currentTenant?.id ?? null
  const query = useQuery({
    queryKey: placeTypeKeys.current(tenantId),
    queryFn: async (): Promise<PlaceConfig> => {
      const { data } = await apiClient.get('/place-types/current', { params: tenantId ? { tenantId } : undefined })
      return { ...data.placeType, country: data.country }
    },
    enabled: !!tenantId,
    staleTime: 60 * 1000,
  })
  return {
    config: query.data ?? FALLBACK_PLACE_CONFIG,
    isLoaded: !!query.data,
    isLoading: query.isLoading && !!tenantId,
    tenantId,
  }
}
