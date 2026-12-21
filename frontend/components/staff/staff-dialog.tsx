'use client'

import { useState } from 'react'
import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useBranchesByTenant } from '@/lib/hooks/use-branches'
import { apiError, StaffForm, StaffMember, StaffRole, useAddStaff, useEditStaff } from '@/lib/hooks/use-staff'
import { usePlaceConfig } from '@/lib/place-types'
import { branchList, BranchPicker } from './branch-picker'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Adds a staff login, or edits one when `member` is given. */
export function StaffDialog(props: { tenantId: string; member?: StaffMember; onClose: () => void }) {
  const { member, onClose } = props
  const { config: place } = usePlaceConfig()
  const [form, setForm] = useState<StaffForm>({
    firstName: member?.firstName ?? '',
    lastName: member?.lastName ?? '',
    email: member?.email ?? '',
    phoneNumber: member?.phoneNumber ?? '',
    role: member?.role === 'MANAGER' ? 'MANAGER' : 'STAFF',
  })
  const [picked, setPicked] = useState<string[]>([])
  const branches = useBranchesByTenant(member ? '' : props.tenantId)
  const options = branchList(branches.data)
  // With one branch there is nothing to choose.
  const branchIds = options.length === 1 ? [options[0].id] : picked

  const add = useAddStaff(props.tenantId)
  const edit = useEditStaff()
  const saving = add.isPending || edit.isPending
  const set = (patch: Partial<StaffForm>) => setForm((f) => ({ ...f, ...patch }))

  // The all-places list doesn't carry phone numbers, so leave them alone there.
  const showPhone = !member?.placeName

  const ready =
    !!form.firstName.trim() &&
    !!form.lastName.trim() &&
    EMAIL.test(form.email.trim()) &&
    (!!member || branchIds.length > 0)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!ready || saving) return
    const clean: StaffForm = {
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      email: form.email.trim(),
      phoneNumber: showPhone ? form.phoneNumber?.trim() : undefined,
      role: form.role,
    }
    try {
      if (member) {
        await edit.mutateAsync({ member, form: clean })
        toast.success('Saved')
      } else {
        const { branchesSaved } = await add.mutateAsync({ form: clean, branchIds })
        if (branchesSaved) toast.success(`${clean.firstName} can now sign in with Google`)
        else toast.warning(`${clean.firstName} was added, but not their branches. Set them from the list.`)
      }
      onClose()
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response?.status
      toast.error(status === 409 ? 'That email already has a login.' : apiError(error, 'Could not save. Try again.'))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-5">
          <DialogHeader>
            <DialogTitle>{member ? `Edit ${member.name}` : 'Add staff'}</DialogTitle>
            <DialogDescription>
              {member
                ? 'Their name, contact and role.'
                : 'They sign in with the Google button, using this email. No password needed.'}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="staff-first" label="First name">
              <Input id="staff-first" value={form.firstName} onChange={(e) => set({ firstName: e.target.value })} />
            </Field>
            <Field id="staff-last" label="Last name">
              <Input id="staff-last" value={form.lastName} onChange={(e) => set({ lastName: e.target.value })} />
            </Field>
          </div>
          <Field id="staff-email" label={member ? 'Email' : 'Google email'}>
            <Input
              id="staff-email"
              type="email"
              inputMode="email"
              autoComplete="off"
              value={form.email}
              onChange={(e) => set({ email: e.target.value })}
            />
          </Field>
          {showPhone && (
            <Field id="staff-phone" label="Phone (optional)">
              <Input
                id="staff-phone"
                type="tel"
                autoComplete="off"
                value={form.phoneNumber}
                onChange={(e) => set({ phoneNumber: e.target.value })}
              />
            </Field>
          )}

          {member?.role !== 'OWNER' && (
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Role</legend>
              <RadioGroup value={form.role} onValueChange={(role) => set({ role: role as StaffRole })}>
                {(
                  [
                    ['STAFF', 'Staff', `Works with ${place.words.people.toLowerCase()} at their branches`],
                    ['MANAGER', 'Manager', 'Runs their branches, with cards and settings'],
                  ] as const
                ).map(([value, name, about]) => (
                  <Label
                    key={value}
                    htmlFor={`role-${value}`}
                    className="flex cursor-pointer items-center gap-3 rounded-lg border p-3 font-normal has-[[data-state=checked]]:border-primary"
                  >
                    <RadioGroupItem id={`role-${value}`} value={value} />
                    <span>
                      <span className="block font-semibold">{name}</span>
                      <span className="block text-sm text-muted-foreground">{about}</span>
                    </span>
                  </Label>
                ))}
              </RadioGroup>
            </fieldset>
          )}

          {!member && options.length > 1 && (
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Branches they can open</legend>
              <BranchPicker branches={options} picked={picked} onChange={setPicked} />
            </fieldset>
          )}
          {!member && branches.isSuccess && options.length === 0 && (
            <p className="text-sm text-destructive">Add a branch first. Staff need one to work at.</p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || saving}>
              {saving ? 'Saving...' : member ? 'Save' : 'Add staff'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Field(props: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={props.id}>{props.label}</Label>
      {props.children}
    </div>
  )
}
