'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { BranchOption, BranchPicker } from '@/components/staff/branch-picker'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { apiClient } from '@/lib/api/client'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { Person, usePersonAction } from '@/lib/hooks/use-people'
import { apiError } from '@/lib/hooks/use-staff'

type Scope = 'HOME' | 'ALL' | 'SELECTED'

const LABELS: Record<Scope, string> = {
  HOME: 'Home branch only',
  ALL: 'Every branch',
  SELECTED: 'Home branch and the ones picked here',
}

/**
 * Which branches someone may enter. More than the home branch is a paid add-on a super admin
 * switches on per place; without it everyone is home branch only, whatever is saved.
 */
export function BranchAccessEditor({ person, branches }: { person: Person; branches: BranchOption[] }) {
  const { data: viewer } = useProfile()
  const profile = person.gymMemberProfile
  const tenantId = person.tenantId ?? ''
  const role = viewer?.role as string | undefined
  const canChange = role === 'OWNER' || role === 'SUPER_ADMIN'
  // The server tells only the owner whether the add-on is on.
  const { data: addOn, isError } = useQuery({
    queryKey: ['cross-branch', tenantId],
    queryFn: async () => !!(await apiClient.get(`/admin/tenants/${tenantId}/cross-branch`)).data?.enabled,
    enabled: !!tenantId && canChange,
    retry: false,
  })
  const saved: Scope =
    profile?.accessLevel === 'ALL_BRANCHES' ? 'ALL' : profile?.accessLevel === 'MULTI_BRANCH' ? 'SELECTED' : 'HOME'
  const [scope, setScope] = useState<Scope>(saved)
  const [allowed, setAllowed] = useState<string[]>(
    (profile?.profileMetadata as { allowedBranchIds?: string[] } | null)?.allowedBranchIds ?? [],
  )
  const action = usePersonAction()

  if (!addOn || !canChange) {
    return (
      <p>
        {!isError && addOn === false ? LABELS.HOME : LABELS[saved]}
        {addOn === false && (
          <span className="block text-sm text-muted-foreground">Using more branches is an add-on. Ask Tap1k to turn it on.</span>
        )}
      </p>
    )
  }

  const save = () =>
    action.mutate(
      () =>
        apiClient.patch(`/admin/members/${person.id}/branch-access`, {
          scope,
          allowedBranchIds: scope === 'SELECTED' ? allowed : [],
        }),
      {
        onSuccess: () => toast.success('Saved. Devices pick it up the next time they sync.'),
        onError: (error) => toast.error(apiError(error, 'Could not save')),
      },
    )

  return (
    <div className="space-y-3">
      <Select value={scope} onValueChange={(v) => setScope(v as Scope)}>
        <SelectTrigger className="w-full" aria-label="Branches they can enter">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(LABELS) as Scope[]).map((s) => (
            <SelectItem key={s} value={s}>
              {LABELS[s]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {scope === 'SELECTED' && (
        <BranchPicker
          branches={branches.filter((b) => b.id !== profile?.primaryBranchId)}
          picked={allowed}
          onChange={setAllowed}
        />
      )}
      <Button variant="outline" onClick={save} disabled={action.isPending || (scope === 'SELECTED' && allowed.length === 0)}>
        Save branches
      </Button>
    </div>
  )
}
