'use client'

import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { branchList, BranchPicker } from '@/components/staff/branch-picker'
import { useBranchesByTenant } from '@/lib/hooks/use-branches'
import { Access, accessFor, apiError, saveBranches, StaffMember, useRefreshStaff } from '@/lib/hooks/use-staff'
import { usePlaceConfig } from '@/lib/place-types'

/** Which branches a manager or staff member can open, and what they may do there. */
export function BranchAssignmentManager({ member, onClose }: { member: StaffMember; onClose: () => void }) {
  const { config: place } = usePlaceConfig()
  const refresh = useRefreshStaff()
  const has = member.branches.map((b) => b.id)
  const [picked, setPicked] = useState<string[]>(has)
  const [main, setMain] = useState(member.branches.find((b) => b.isMain)?.id ?? '')
  const [access, setAccess] = useState<Access>(
    !has.length
      ? accessFor(member.role)
      : member.branches.some((b) => b.access === 'MANAGER_ACCESS')
        ? 'MANAGER_ACCESS'
        : 'STAFF_ACCESS',
  )
  const branches = useBranchesByTenant(member.tenantId)
  const options = branchList(branches.data)

  const mainId = picked.includes(main) ? main : picked[0] ?? ''
  const save = useMutation({
    mutationFn: () =>
      saveBranches({
        userId: member.id,
        current: member.branches,
        branchIds: picked,
        access,
        mainId: mainId || undefined,
      }),
    onSuccess: () => {
      toast.success('Saved')
      onClose()
    },
    onError: (e) => toast.error(apiError(e, 'Could not save. Try again.')),
    onSettled: refresh,
  })
  const loading = branches.isLoading
  const failed = branches.isError

  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Branches for {member.name}</DialogTitle>
          <DialogDescription>They only see what happens at the branches you pick.</DialogDescription>
        </DialogHeader>

        {loading ? (
          <p className="text-muted-foreground">Loading...</p>
        ) : failed ? (
          <p className="text-destructive">Could not load the branches. Close this and try again.</p>
        ) : options.length === 0 ? (
          <p className="text-muted-foreground">No branches yet.</p>
        ) : (
          <div className="space-y-5">
            <div>
              <BranchPicker branches={options} picked={picked} onChange={setPicked} locked={has} />
              {has.length > 0 && (
                <p className="mt-2 text-sm text-muted-foreground">
                  You can add branches here, but not take one away yet.
                </p>
              )}
            </div>

            {picked.length > 1 && (
              <div className="space-y-1.5">
                <Label htmlFor="main-branch">Main branch</Label>
                <Select value={mainId} onValueChange={setMain}>
                  <SelectTrigger id="main-branch" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {options
                      .filter((b) => picked.includes(b.id))
                      .map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.name}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <fieldset>
              <legend className="mb-2 text-sm font-medium">What they can do there</legend>
              <RadioGroup value={access} onValueChange={(v) => setAccess(v as Access)}>
                {(
                  [
                    ['STAFF_ACCESS', 'Daily work', `${place.words.people} and check-ins`],
                    ['MANAGER_ACCESS', 'Run the branch', 'Also staff, reports and branch settings'],
                  ] as const
                ).map(([value, name, about]) => (
                  <Label
                    key={value}
                    htmlFor={value}
                    className="flex cursor-pointer items-center gap-3 rounded-lg border p-3 font-normal has-[[data-state=checked]]:border-primary"
                  >
                    <RadioGroupItem id={value} value={value} />
                    <span>
                      <span className="block font-semibold">{name}</span>
                      <span className="block text-sm text-muted-foreground">{about}</span>
                    </span>
                  </Label>
                ))}
              </RadioGroup>
            </fieldset>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button onClick={() => save.mutate()} disabled={loading || failed || !picked.length || save.isPending}>
            {save.isPending ? 'Saving...' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
