import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { apiClient } from '@/lib/api/client'

export interface CardCounts {
  /** Cards bought for the place, whatever their state. */
  total: number
  available: number
  disabled: number
  assignedToMembers: number
  dailyCards: number
}

export interface CardSummary {
  totals: CardCounts
  branches: (CardCounts & { branchId: string; branchName: string })[]
}

export interface CardList<T> {
  total: number
  items: T[]
}

export interface AssignedCard {
  uid: string
  type: string
  active: boolean
  branchName?: string
  memberName: string | null
  memberEmail: string | null
  inventory: { status: string } | null
}

export interface AvailableCard {
  uid: string
  batchId: string | null
  createdAt: string
  branchName?: string
}

/** Walk-in cards come with the number already hidden. */
export interface WalkInCard {
  uidLast4: string
  active: boolean
  createdAt: string
  branchName?: string
}

export interface CardQuery {
  branchId?: string
  q?: string
  page: number
  pageSize: number
}

export function useInventorySummary(params: { branchId?: string; enabled: boolean }) {
  return useQuery({
    queryKey: ['inventory', 'summary', params.branchId || null],
    queryFn: async (): Promise<CardSummary> =>
      (await apiClient.get('/inventory/summary', { params: { branchId: params.branchId || undefined } })).data,
    enabled: params.enabled,
  })
}

function useCards<T>(list: 'assigned' | 'available' | 'daily', query: CardQuery) {
  return useQuery({
    queryKey: ['inventory', list, query],
    queryFn: async (): Promise<CardList<T>> =>
      (
        await apiClient.get(`/inventory/${list}`, {
          params: { ...query, branchId: query.branchId || undefined, q: query.q || undefined },
        })
      ).data,
    placeholderData: keepPreviousData,
  })
}

export const useAssignedInventory = (query: CardQuery) => useCards<AssignedCard>('assigned', query)
export const useAvailableInventory = (query: CardQuery) => useCards<AvailableCard>('available', query)
export const useDailyCards = (query: CardQuery) => useCards<WalkInCard>('daily', query)
