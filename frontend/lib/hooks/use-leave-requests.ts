import { useQuery } from '@tanstack/react-query'
import { leaveRequestsApi } from '@/lib/api/leave-requests'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { workDaysKey } from '@/lib/hooks/use-work-days'
import { hasStaffBreaks, usePlaceConfig } from '@/lib/place-types'

/** Under the key of leave, so it is asked again after anything about leave changed. */
export const requestsKey = (tenantId: string | null, ...more: unknown[]) => workDaysKey(tenantId, 'requests', ...more)

/** For the menu: whether the place has a leave page, and how many requests wait for this login. */
export function useLeaveRequestCount() {
  const { data: profile } = useProfile()
  const { config, isLoaded, tenantId } = usePlaceConfig()
  const may = ['OWNER', 'MANAGER', 'ACCOUNTANT', 'SUPER_ADMIN'].includes(profile?.role as string)
  const { data } = useQuery({
    queryKey: requestsKey(tenantId, 'count'),
    queryFn: leaveRequestsApi.count,
    enabled: may && isLoaded && !!tenantId && hasStaffBreaks(config),
    staleTime: 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    retry: false,
  })
  return data ?? { isOn: false, waiting: 0 }
}
