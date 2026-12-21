import { useQuery } from '@tanstack/react-query'
import { membersApi, PendingAssignmentData } from '@/lib/api/gym-members'
import { branchList } from '@/components/staff/branch-picker'
import { useProfile } from './use-gym-users'
import { useMyBranchIds } from './use-people'
import { useBranchesByTenant } from './use-branches'
import { usePlaceConfig } from '@/lib/place-types'

/** Cards the tablets are waiting for, at the branches this person may see: at most one per branch. */
export function usePendingAssignments() {
  const { data: profile } = useProfile()
  const mine = useMyBranchIds()
  const { tenantId } = usePlaceConfig()
  const { data: branches } = useBranchesByTenant(tenantId ?? '', { includeDeleted: false })
  const role = profile?.role as string | undefined
  const branchIds =
    role === 'OWNER' || role === 'SUPER_ADMIN'
      ? branchList(branches).map((b) => b.id)
      : mine

  return useQuery({
    queryKey: ['pending-assignments', profile?.id, branchIds.join(',')],
    queryFn: async (): Promise<PendingAssignmentData[]> => {
      // One branch that can't answer must not hide the others.
      const all = await Promise.all(branchIds.map((id) => membersApi.getPendingAssignment(id).catch(() => null)))
      return all.filter((p): p is PendingAssignmentData => !!p)
    },
    enabled: branchIds.length > 0,
    refetchInterval: 10_000,
  })
}
