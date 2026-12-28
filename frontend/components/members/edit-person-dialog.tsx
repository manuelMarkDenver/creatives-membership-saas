'use client'

import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AvatarPicker } from '@/components/members/avatar-picker'
import PhotoUpload from '@/components/members/photo-upload'
import {
  EMPTY_PERSON,
  Field,
  goodEmail,
  hasFitness,
  LongField,
  PersonFields,
  PhoneField,
  Pick,
  usePersonFields,
} from '@/components/members/person-form'
import { membersApi } from '@/lib/api/gym-members'
import { nameOf, Person, usePersonAction, useRefreshPeople, worksHere } from '@/lib/hooks/use-people'
import { apiError } from '@/lib/hooks/use-staff'
import { usePlaceConfig } from '@/lib/place-types'
import { manilaDay } from '@/lib/utils/manila-day'

const NUMBERS: (keyof PersonFields)[] = ['height', 'weight']
const FITNESS: (keyof PersonFields)[] = [
  'height',
  'weight',
  'fitnessLevel',
  'fitnessGoals',
  'favoriteEquipment',
  'preferredWorkoutTime',
  'preferredTrainer',
  'trainerContactNumber',
]

export function fieldsOf(person: Person): PersonFields {
  const all = { ...person.gymMemberProfile, ...person } as unknown as Record<string, unknown>
  const fields = { ...EMPTY_PERSON }
  for (const key of Object.keys(fields) as (keyof PersonFields)[]) {
    const value = all[key]
    fields[key] = value === null || value === undefined ? '' : String(value)
  }
  fields.dateOfBirth = fields.dateOfBirth.slice(0, 10)
  fields.joinedDate = fields.joinedDate && manilaDay(fields.joinedDate)
  return fields
}

/** Only what changed, so nothing else on the person is touched. An emptied field is cleared. */
export function changesOf(before: PersonFields, after: PersonFields) {
  const changes: Record<string, unknown> = {}
  for (const key of Object.keys(after) as (keyof PersonFields)[]) {
    const value = after[key].trim()
    if (value === before[key]) continue
    // An emptied employee code is refused by the server, which says so
    if (key === 'firstName' || key === 'lastName' || key === 'externalMemberId') changes[key] = value
    else if (!value) changes[key] = null
    else if (key === 'dateOfBirth') changes[key] = new Date(`${value}T00:00:00Z`).toISOString()
    else changes[key] = NUMBERS.includes(key) ? Math.round(Number(value)) : value
  }
  return changes
}

/** Everything about someone except their name and how to reach them. */
export function MoreFields(props: {
  fields: PersonFields
  set: (f: keyof PersonFields, v: string) => void
  saved: PersonFields
}) {
  const { fields, set, saved } = props
  const { config } = usePlaceConfig()
  const p = { fields, set }
  const phone = { ...p, saved, country: config.country }
  const fitness = hasFitness(config.key) || FITNESS.some((f) => fields[f])
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="dateOfBirth" label="Birthday" type="date" {...p} />
        <Pick name="gender" label="Gender" options={['MALE', 'FEMALE', 'OTHER']} {...p} />
      </div>
      <fieldset className="space-y-4">
        <legend className="font-semibold">In an emergency, call</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field name="emergencyContactName" label="Name" {...p} />
          <PhoneField name="emergencyContactPhone" label="Phone" {...phone} />
        </div>
        <Field name="emergencyContactRelation" label="Who they are (mother, friend...)" {...p} />
      </fieldset>
      <LongField name="medicalConditions" label="Health notes" {...p} />
      <LongField name="notes" label="Other notes" {...p} />
      {fitness && (
        <fieldset className="space-y-4">
          <legend className="font-semibold">Fitness</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="height" label="Height (cm)" type="number" {...p} />
            <Field name="weight" label="Weight (kg)" type="number" {...p} />
            <Pick name="fitnessLevel" label="Level" options={['Beginner', 'Intermediate', 'Advanced']} {...p} />
            <Field name="preferredWorkoutTime" label="Usual time" {...p} />
            <Field name="favoriteEquipment" label="Favorite equipment" {...p} />
            <Field name="preferredTrainer" label="Trainer" {...p} />
          </div>
          <PhoneField name="trainerContactNumber" label="Trainer's phone" {...phone} />
          <LongField name="fitnessGoals" label="Goals" {...p} />
        </fieldset>
      )}
    </>
  )
}

export function EditPersonDialog({ person, onClose }: { person: Person; onClose: () => void }) {
  const { config } = usePlaceConfig()
  const before = fieldsOf(person)
  const { fields, set } = usePersonFields(before)
  const action = usePersonAction()
  const refresh = useRefreshPeople()
  const ready = !!fields.firstName.trim() && goodEmail(fields.email)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!ready) return
    const changes = changesOf(before, fields)
    if (Object.keys(changes).length === 0) return onClose()
    action.mutate(() => membersApi.updateMember(person.id, changes), {
      onSuccess: () => {
        toast.success('Saved')
        onClose()
      },
      onError: (error) => toast.error(apiError(error, 'Could not save')),
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Edit {nameOf(person)}</DialogTitle>
            <DialogDescription>A new photo is saved right away. The rest is saved when you press Save.</DialogDescription>
          </DialogHeader>
          <PhotoUpload
            memberId={person.id}
            currentPhotoUrl={person.photoUrl}
            onUploadComplete={refresh}
            onUploadError={(message) => toast.error(message)}
          />
          <AvatarPicker value={fields.avatar} onChange={(key) => set('avatar', key)} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="firstName" label="First name" fields={fields} set={set} />
            <Field name="lastName" label="Last name" fields={fields} set={set} />
            <PhoneField name="phoneNumber" label="Phone" fields={fields} set={set} saved={before} country={config.country} />
            <Field name="email" label="Email" type="email" fields={fields} set={set} />
          </div>
          {worksHere(person, config) && (
            <fieldset className="space-y-4">
              <legend className="font-semibold">Work</legend>
              <Field name="externalMemberId" label="Employee code" maxLength={30} fields={fields} set={set} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field name="joinedDate" label="Start date" type="date" fields={fields} set={set} />
                <Field name="endedOn" label="Last day (when they leave)" type="date" fields={fields} set={set} />
              </div>
            </fieldset>
          )}
          <MoreFields fields={fields} set={set} saved={before} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || action.isPending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
