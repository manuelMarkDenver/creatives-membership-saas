'use client'

import { useState } from 'react'
import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AvatarPicker } from '@/components/members/avatar-picker'
import PhotoUpload from '@/components/members/photo-upload'
import { DaysField, goodDays } from '@/components/members/pass-dialogs'
import { changesOf, MoreFields } from '@/components/members/edit-person-dialog'
import { EMPTY_PERSON, Field, goodEmail, PhoneField, usePersonFields } from '@/components/members/person-form'
import { BranchOption } from '@/components/staff/branch-picker'
import { apiClient } from '@/lib/api/client'
import { gymMemberPhotosApi } from '@/lib/api/gym-member-photos'
import { membersApi } from '@/lib/api/gym-members'
import { useSendWelcomeEmail } from '@/lib/hooks/use-email'
import { usePersonAction } from '@/lib/hooks/use-people'
import { apiError } from '@/lib/hooks/use-staff'
import { useTenantSettings } from '@/lib/hooks/use-tenant-settings'
import { usePlaceConfig } from '@/lib/place-types'
import { manilaDay } from '@/lib/utils/manila-day'

/** Adds someone. Days and payment are asked only where people pay, never of staff. Mount it only while open. */
export function AddPersonDialog(props: {
  staff: boolean
  branches: BranchOption[]
  onClose: () => void
  onAdded: (id: string) => void
}) {
  const { config, tenantId } = usePlaceConfig()
  const { data: settings } = useTenantSettings()
  const welcome = useSendWelcomeEmail()
  const action = usePersonAction<{ id: string; missed: string[] }>()
  const { fields, set } = usePersonFields({ ...EMPTY_PERSON, joinedDate: manilaDay() })
  const [days, setDays] = useState('30')
  const [amount, setAmount] = useState('')
  const [branchId, setBranchId] = useState(
    (props.branches.find((b) => b.isMainBranch) ?? props.branches[0])?.id ?? '',
  )
  const [photo, setPhoto] = useState<{ file: File; url: string | null } | null>(null)

  const pays = config.memberBilling === 'PASSES' && !props.staff
  // They get an employee code and a start date
  const works = props.staff || config.group === 'time-clock'
  const word = props.staff ? 'staff' : config.words.person.toLowerCase()
  const ready =
    !!fields.firstName.trim() && goodEmail(fields.email) && (!pays || (goodDays(days) && Number(amount) > 0))

  const add = async () => {
    const firstName = fields.firstName.trim()
    const lastName = fields.lastName.trim()
    const email = fields.email.trim()
    const { data } = await apiClient.post('/gym/members', {
      ...(lastName ? { firstName, lastName } : { name: firstName }),
      email: email || undefined,
      phoneNumber: fields.phoneNumber.trim() || undefined,
      branchId: branchId || undefined,
      ...(props.staff ? { isStaff: true } : {}),
      ...(works && {
        externalMemberId: fields.externalMemberId.trim() || undefined,
        joinedDate: fields.joinedDate || undefined,
      }),
      ...(pays ? { days: Number(days), paymentAmount: Number(amount) } : {}),
    })
    const id = data.userId as string

    // They exist now, so a problem from here on is told, not treated as a failure.
    const missed: string[] = []
    const extra = changesOf(EMPTY_PERSON, fields)
    for (const key of ['firstName', 'lastName', 'email', 'phoneNumber', 'externalMemberId', 'joinedDate']) delete extra[key]
    if (Object.keys(extra).length > 0) {
      await membersApi.updateMember(id, extra).catch(() => missed.push('the extra details'))
    }
    if (photo) await gymMemberPhotosApi.uploadPhoto(id, photo.file).catch(() => missed.push('the photo'))
    if (settings?.welcomeEmailEnabled && email && !props.staff) {
      await welcome
        .mutateAsync({
          email,
          name: `${firstName} ${lastName}`.trim(),
          tenantId: tenantId ?? '',
          membershipPlanName: pays ? `${days} days` : config.label,
          registrationDate: new Date().toLocaleDateString(),
        })
        .catch(() => missed.push('the welcome email'))
    }
    return { id, missed }
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!ready) return
    action.mutate(add, {
      onSuccess: ({ id, missed }) => {
        toast.success(`Added ${fields.firstName.trim()}. Next, give them a card.`)
        if (missed.length > 0) toast.warn(`Could not save ${missed.join(' or ')}.`)
        props.onAdded(id)
      },
      onError: (error) => toast.error(apiError(error, `Could not add the ${word}`)),
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Add {word}</DialogTitle>
            <DialogDescription>
              {props.staff
                ? 'Only the first name is needed. They tap in and out for their hours. For signing in to this website, use Settings, Staff logins.'
                : pays
                  ? 'A name, how many days, and what they paid.'
                  : 'Only the first name is needed.'}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="firstName" label="First name" autoFocus fields={fields} set={set} />
            <Field name="lastName" label="Last name" fields={fields} set={set} />
          </div>
          {works && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field name="joinedDate" label="Start date" type="date" fields={fields} set={set} />
              <Field
                name="externalMemberId"
                label="Employee code (optional)"
                placeholder="Made for you"
                maxLength={30}
                fields={fields}
                set={set}
              />
            </div>
          )}
          {pays && (
            <>
              <DaysField value={days} onChange={setDays} />
              <div className="space-y-1.5">
                <Label htmlFor="add-amount">Amount paid (₱)</Label>
                <Input
                  id="add-amount"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </div>
            </>
          )}
          {props.branches.length > 1 && (
            <div className="space-y-1.5">
              <Label htmlFor="add-branch">Home branch</Label>
              <Select value={branchId} onValueChange={setBranchId}>
                <SelectTrigger id="add-branch" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {props.branches.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <details>
            <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Photo and more (optional)</summary>
            <div className="space-y-4 pt-2">
              <PhotoUpload
                temporaryMode
                currentPhotoUrl={photo?.url ?? null}
                onFileChange={(file, url) => setPhoto(file ? { file, url } : null)}
                onUploadError={(message) => toast.error(message)}
              />
              <AvatarPicker value={fields.avatar} onChange={(key) => set('avatar', key)} />
              <div className="grid gap-4 sm:grid-cols-2">
                <PhoneField name="phoneNumber" label="Phone" fields={fields} set={set} saved={EMPTY_PERSON} country={config.country} />
                <Field name="email" label="Email" type="email" fields={fields} set={set} />
              </div>
              <MoreFields fields={fields} set={set} saved={EMPTY_PERSON} />
            </div>
          </details>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={props.onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || action.isPending}>
              {action.isPending ? 'Adding...' : `Add ${word}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
