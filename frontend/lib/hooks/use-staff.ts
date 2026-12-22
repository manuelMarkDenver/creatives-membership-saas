import { useMutation, useQueryClient } from '@tanstack/react-query'
import { apiClient } from '@/lib/api/client'
import { statsKeys, useSystemStaffStats } from '@/lib/hooks/use-stats'
import { userKeys, useUsersByTenant } from '@/lib/hooks/use-gym-users'
import type { Role, User } from '@/types'

export type StaffRole = 'MANAGER' | 'STAFF' | 'ACCOUNTANT'

export type Access = 'MANAGER_ACCESS' | 'STAFF_ACCESS'
export interface StaffBranch {
  id: string
  name: string
  /** Unknown in the list of every place. */
  access?: string
  isMain?: boolean
}

/** Someone who can sign in to a place, whichever list they came from. */
export interface StaffMember {
  id: string
  name: string
  firstName: string
  lastName: string
  email: string
  phoneNumber: string
  role: string
  removed: boolean
  /** Let into Staff pay by the owner. Unknown in the list of every place. */
  canManagePay?: boolean
  tenantId: string
  placeName: string
  branches: StaffBranch[]
}

export function apiError(error: unknown, fallback: string): string {
  const e = error as { response?: { data?: { message?: string | string[] } } }
  const message = e?.response?.data?.message
  return Array.isArray(message) ? message.join(', ') : message || fallback
}

export const accessFor = (role: string): Access => (role === 'MANAGER' ? 'MANAGER_ACCESS' : 'STAFF_ACCESS')
const roleOrder = ['OWNER', 'MANAGER', 'ACCOUNTANT', 'STAFF']
// Staff share a list with everyone else on the server, so ask for each role by itself.

type UserRow = User & { gymUserBranches?: { branchId: string; accessLevel: string; isPrimary: boolean; branch?: { name: string } }[] }

/** Staff of one place, or of every place when a super admin hasn't picked one. */
export function useStaff(tenantId: string, everyPlace: boolean) {
  const place = everyPlace ? '' : tenantId
  const owners = useUsersByTenant(place, { role: 'OWNER' as Role })
  const managers = useUsersByTenant(place, { role: 'MANAGER' as Role })
  const staff = useUsersByTenant(place, { role: 'STAFF' as Role })
  const accountants = useUsersByTenant(place, { role: 'ACCOUNTANT' as Role })
  const system = useSystemStaffStats(everyPlace)

  const queries = everyPlace ? [system] : [owners, managers, accountants, staff]
  const people: StaffMember[] = everyPlace
    ? (system.data?.staff ?? []).map((s) => {
        const [firstName, ...rest] = s.name.split(' ')
        return {
          id: s.id,
          name: s.name,
          firstName,
          lastName: rest.join(' '),
          email: s.email ?? '',
          phoneNumber: '',
          role: s.role,
          removed: !!s.deletedAt,
          tenantId: s.tenant?.id ?? '',
          placeName: s.tenant?.name ?? '',
          branches: s.branches.map((b) => ({ id: b.id, name: b.name })),
        }
      })
    : [owners, managers, accountants, staff]
        .flatMap((q) => (q.data ?? []) as UserRow[])
        .map((u) => ({
          id: u.id,
          name: `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || u.email || '',
          firstName: u.firstName ?? '',
          lastName: u.lastName ?? '',
          email: u.email ?? '',
          phoneNumber: u.phoneNumber ?? '',
          role: u.role as string,
          removed: !!u.deletedAt,
          canManagePay: u.canManagePay,
          tenantId: u.tenantId ?? tenantId,
          placeName: '',
          branches: (u.gymUserBranches ?? []).map((b) => ({
            id: b.branchId,
            name: b.branch?.name ?? '',
            access: b.accessLevel,
            isMain: b.isPrimary,
          })),
        }))

  people.sort(
    (a, b) =>
      a.placeName.localeCompare(b.placeName) ||
      roleOrder.indexOf(a.role) - roleOrder.indexOf(b.role) ||
      a.name.localeCompare(b.name),
  )
  return { people, isLoading: queries.some((q) => q.isLoading), isError: queries.some((q) => q.isError) }
}

export function useRefreshStaff() {
  const queryClient = useQueryClient()
  return () => {
    queryClient.invalidateQueries({ queryKey: [...userKeys.all, 'tenant'] })
    queryClient.invalidateQueries({ queryKey: statsKeys.systemStaff() })
  }
}

/**
 * Sets someone's branches and what they can do there. New ones are given before old ones are taken
 * away, because staff always keep at least one. Only an owner may take one away.
 */
export async function saveBranches(p: {
  userId: string
  current: StaffBranch[]
  branchIds: string[]
  access: Access
  mainId?: string
}) {
  for (const branchId of p.branchIds) {
    const isPrimary = branchId === p.mainId
    const has = p.current.find((b) => b.id === branchId)
    if (!has) {
      await apiClient.post(`/branches/${branchId}/users`, { userId: p.userId, accessLevel: p.access, isPrimary })
    } else if (has.access !== p.access || !!has.isMain !== isPrimary) {
      await apiClient.put(`/branches/${branchId}/users/${p.userId}`, { accessLevel: p.access, isPrimary })
    }
  }
  for (const { id } of p.current) {
    if (!p.branchIds.includes(id)) await apiClient.delete(`/branches/${id}/users/${p.userId}`)
  }
}

export interface StaffForm {
  firstName: string
  lastName: string
  email: string
  phoneNumber?: string
  role: StaffRole
}

/** Lets a login into Staff pay, or takes that away. The server only listens to the owner and super admins. */
const savePayAccess = (userId: string, tenantId: string, allowed: boolean) =>
  apiClient.put(`/admin/staff-logins/${userId}/pay-access`, { allowed }, { headers: { 'x-tenant-id': tenantId } })

/**
 * Adds a login, gives it its branches (an accountant has none, they see the whole place) and lets it into
 * Staff pay when asked. `missed` says what failed after the login itself was made.
 */
export function useAddStaff(tenantId: string) {
  const refresh = useRefreshStaff()
  return useMutation({
    mutationFn: async ({ form, branchIds, pay }: { form: StaffForm; branchIds: string[]; pay: boolean }) => {
      const { data: user } = await apiClient.post<{ id: string }>(
        '/gym/users',
        { ...form, phoneNumber: form.phoneNumber || undefined },
        { headers: { 'x-tenant-id': tenantId } },
      )
      const missed: string[] = []
      if (form.role !== 'ACCOUNTANT') {
        await saveBranches({ userId: user.id, current: [], branchIds, access: accessFor(form.role), mainId: branchIds[0] }).catch(
          () => missed.push('their branches'),
        )
      }
      if (pay) await savePayAccess(user.id, tenantId, true).catch(() => missed.push('Staff pay'))
      return { missed }
    },
    onSettled: refresh,
  })
}

/** Saves the details. A new role also changes what they may do at the branches they already have. */
export function useEditStaff() {
  const refresh = useRefreshStaff()
  return useMutation({
    mutationFn: async ({ member, form, pay }: { member: StaffMember; form: StaffForm; pay?: boolean }) => {
      const isOwner = member.role === 'OWNER'
      const { role, ...details } = form
      await apiClient.patch(`/gym/users/${member.id}`, isOwner ? details : { ...details, role }, {
        headers: { 'x-tenant-id': member.tenantId },
      })
      // After the role, because only some roles can have it. Left out: not changed.
      if (pay !== undefined && pay !== !!member.canManagePay) await savePayAccess(member.id, member.tenantId, pay)
      if (isOwner || role === member.role || role === 'ACCOUNTANT') return
      await saveBranches({
        userId: member.id,
        current: member.branches,
        branchIds: member.branches.map((b) => b.id),
        access: accessFor(role),
        mainId: member.branches.find((b) => b.isMain)?.id,
      })
    },
    onSettled: refresh,
  })
}

/** Stops or gives back someone's sign-in. Nothing they did is deleted. */
export function useStaffAccess() {
  const refresh = useRefreshStaff()
  return useMutation({
    mutationFn: ({ member, allow }: { member: StaffMember; allow: boolean }) =>
      apiClient.post(
        `/gym/users/${member.id}/${allow ? 'restore' : 'soft-delete'}`,
        { reason: allow ? 'Staff login given back' : 'Staff login removed' },
        { headers: { 'x-tenant-id': member.tenantId } },
      ),
    onSettled: refresh,
  })
}
