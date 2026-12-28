'use client'

import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PhoneInput } from '@/components/ui/phone-input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'

export interface PersonFields {
  firstName: string
  lastName: string
  email: string
  phoneNumber: string
  dateOfBirth: string
  gender: string
  emergencyContactName: string
  emergencyContactPhone: string
  emergencyContactRelation: string
  medicalConditions: string
  notes: string
  height: string
  weight: string
  fitnessLevel: string
  fitnessGoals: string
  favoriteEquipment: string
  preferredWorkoutTime: string
  preferredTrainer: string
  trainerContactNumber: string
  /** '' is the plain one. */
  avatar: string
  // Only for people who work here
  /** Employee code. */
  externalMemberId: string
  /** Start date. */
  joinedDate: string
  /** Last day they worked here. */
  endedOn: string
}

export const EMPTY_PERSON: PersonFields = {
  firstName: '',
  lastName: '',
  email: '',
  phoneNumber: '',
  dateOfBirth: '',
  gender: '',
  emergencyContactName: '',
  emergencyContactPhone: '',
  emergencyContactRelation: '',
  medicalConditions: '',
  notes: '',
  height: '',
  weight: '',
  fitnessLevel: '',
  fitnessGoals: '',
  favoriteEquipment: '',
  preferredWorkoutTime: '',
  preferredTrainer: '',
  trainerContactNumber: '',
  avatar: '',
  externalMemberId: '',
  joinedDate: '',
  endedOn: '',
}

/** Kinds of place where height, goals and trainers make sense. */
const FITNESS_PLACES = ['gym', 'martial-arts', 'crossfit', 'dance', 'yoga', 'pool', 'climbing', 'courts', 'sports-club']
export const hasFitness = (placeKey: string) => FITNESS_PLACES.includes(placeKey)

export const goodEmail = (email: string) => !email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())

type Set = (field: keyof PersonFields, value: string) => void

export function usePersonFields(start: PersonFields) {
  const [fields, setFields] = useState(start)
  const set: Set = (field, value) => setFields((f) => ({ ...f, [field]: value }))
  return { fields, set }
}

export function Field(props: {
  name: keyof PersonFields
  label: string
  fields: PersonFields
  set: Set
  type?: string
  autoFocus?: boolean
  placeholder?: string
  maxLength?: number
}) {
  const id = `person-${props.name}`
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{props.label}</Label>
      <Input
        id={id}
        type={props.type ?? 'text'}
        autoFocus={props.autoFocus}
        placeholder={props.placeholder}
        maxLength={props.maxLength}
        value={props.fields[props.name]}
        onChange={(e) => props.set(props.name, e.target.value)}
      />
    </div>
  )
}

/** `saved` is what they had, `country` that of the place (see PhoneInput). */
export function PhoneField(props: {
  name: keyof PersonFields
  label: string
  fields: PersonFields
  set: Set
  saved: PersonFields
  country?: string
}) {
  const id = `person-${props.name}`
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{props.label}</Label>
      <PhoneInput
        id={id}
        value={props.fields[props.name]}
        saved={props.saved[props.name]}
        country={props.country}
        onChange={(e) => props.set(props.name, e.target.value)}
      />
    </div>
  )
}

export function Pick(props: {
  name: keyof PersonFields
  label: string
  options: string[]
  fields: PersonFields
  set: Set
}) {
  const id = `person-${props.name}`
  const value = props.fields[props.name]
  // Something typed long ago stays pickable.
  const options = value && !props.options.includes(value) ? [value, ...props.options] : props.options
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{props.label}</Label>
      <Select value={value || 'none'} onValueChange={(v) => props.set(props.name, v === 'none' ? '' : v)}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">Not set</SelectItem>
          {options.map((o) => (
            <SelectItem key={o} value={o}>
              {o.charAt(0).toUpperCase() + o.slice(1).toLowerCase()}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function LongField(props: { name: keyof PersonFields; label: string; fields: PersonFields; set: Set }) {
  const id = `person-${props.name}`
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{props.label}</Label>
      <Textarea id={id} rows={2} value={props.fields[props.name]} onChange={(e) => props.set(props.name, e.target.value)} />
    </div>
  )
}
