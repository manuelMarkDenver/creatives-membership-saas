import { useQuery } from '@tanstack/react-query'
import { devicesApi } from '@/lib/api/devices'
import { manilaDate, manilaDay, manilaTime } from '@/lib/utils/manila-day'

// Devices sync every 30 seconds, so what is said about them goes away by itself soon after.
// An old answer could be wrong by now, so none is kept.
const FRESH = { refetchInterval: 30_000, staleTime: 0, gcTime: 0 } as const

/** The place's devices. The menu, the first page, Devices and Hours all read this one answer. */
export function useDevices(tenantId: string | null | undefined, enabled = true) {
  const query = useQuery({ queryKey: ['devices', tenantId], queryFn: devicesApi.list, enabled: !!tenantId && enabled, ...FRESH })
  // When it can't tell, it says nothing
  return { ...query, devices: query.isError ? [] : (query.data ?? []) }
}

export const useAwayDevices = () => useQuery({ queryKey: ['devices-away'], queryFn: devicesApi.away, ...FRESH })

/** "1:41 PM" today, else "Dec 24, 2026, 1:41 PM". */
export const sinceText = (at: string) => (manilaDay(at) === manilaDay() ? manilaTime(at) : `${manilaDate(at)}, ${manilaTime(at)}`)
