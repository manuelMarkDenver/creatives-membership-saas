'use client'

import { useEffect, useState } from 'react'
import { toast } from 'react-toastify'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { apiClient } from '@/lib/api/client'
import { useBranchesByTenant } from '@/lib/hooks/use-branches'
import { useProfile } from '@/lib/hooks/use-gym-users'

type Scope = 'HOME' | 'ALL' | 'SELECTED'

type MemberLike = {
  id: string
  tenantId?: string | null
  gymMemberProfile?: {
    tenantId?: string
    accessLevel?: string
    primaryBranchId?: string | null
    profileMetadata?: { allowedBranchIds?: string[] } | null
  } | null
}

const toScope = (level?: string): Scope =>
  level === 'ALL_BRANCHES' ? 'ALL' : level === 'MULTI_BRANCH' ? 'SELECTED' : 'HOME'

const LABELS: Record<Scope, string> = {
  HOME: 'Home branch only',
  ALL: 'All branches',
  SELECTED: 'Selected branches',
}

function errorMessage(e: unknown, fallback: string): string {
  const err = e as { response?: { data?: { message?: string } }; message?: string }
  return err?.response?.data?.message || err?.message || fallback
}

/**
 * Which branches a member may enter. Cross-branch access is a paid add-on switched on per gym by a
 * super admin; without it every member is home-branch only, whatever is stored.
 */
export function BranchAccessEditor({ member }: { member: MemberLike }) {
  const { data: viewer } = useProfile()
  const profile = member.gymMemberProfile
  const tenantId = profile?.tenantId || member.tenantId || ''
  const { data: branchesData } = useBranchesByTenant(tenantId, { includeDeleted: false })
  const branches: { id: string; name: string }[] = Array.isArray(branchesData) ? branchesData : []

  const [addOn, setAddOn] = useState<boolean | null>(null)
  const [scope, setScope] = useState<Scope>(toScope(profile?.accessLevel))
  const [allowed, setAllowed] = useState<string[]>(profile?.profileMetadata?.allowedBranchIds ?? [])
  const [saved, setSaved] = useState<Scope>(toScope(profile?.accessLevel))
  const [saving, setSaving] = useState(false)

  const canEdit = viewer?.role === 'SUPER_ADMIN' || viewer?.role === 'OWNER'

  useEffect(() => {
    if (!tenantId) return
    apiClient
      .get(`/admin/tenants/${tenantId}/cross-branch`)
      .then((r) => setAddOn(!!r.data?.enabled))
      .catch(() => setAddOn(false))
  }, [tenantId])

  // Without the add-on the effective access is home-only, whatever is stored.
  const effective: Scope = addOn ? saved : 'HOME'
  const otherBranches = branches.filter((b) => b.id !== profile?.primaryBranchId)

  const save = async () => {
    setSaving(true)
    try {
      await apiClient.patch(`/admin/members/${member.id}/branch-access`, {
        scope,
        allowedBranchIds: scope === 'SELECTED' ? allowed : [],
      })
      setSaved(scope)
      toast.success('Branch access saved. Tablets pick it up on their next sync.')
    } catch (e) {
      toast.error(errorMessage(e, 'Failed to save branch access'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-2">
      <Badge variant="outline" className="text-xs">
        {LABELS[effective]}
      </Badge>
      {addOn === false && (
        <p className="text-xs text-muted-foreground">Cross-branch access is an add-on not enabled for this gym.</p>
      )}
      {addOn && canEdit && (
        <div className="space-y-2 rounded-md border p-2">
          <select
            className="w-full rounded-md border bg-background px-2 py-1 text-sm"
            value={scope}
            onChange={(e) => setScope(e.target.value as Scope)}
          >
            <option value="HOME">{LABELS.HOME}</option>
            <option value="SELECTED">{LABELS.SELECTED}</option>
            <option value="ALL">{LABELS.ALL}</option>
          </select>
          {scope === 'SELECTED' && (
            <div className="space-y-1">
              {otherBranches.length === 0 && <p className="text-xs text-muted-foreground">No other branches.</p>}
              {otherBranches.map((b) => (
                <label key={b.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={allowed.includes(b.id)}
                    onChange={(e) =>
                      setAllowed((prev) => (e.target.checked ? [...prev, b.id] : prev.filter((x) => x !== b.id)))
                    }
                  />
                  {b.name}
                </label>
              ))}
            </div>
          )}
          <Button
            size="sm"
            onClick={save}
            disabled={saving || (scope === 'SELECTED' && allowed.length === 0)}
          >
            {saving ? 'Saving…' : 'Save branch access'}
          </Button>
        </div>
      )}
    </div>
  )
}
