'use client'

import { Suspense, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { PlaceTypeFields } from '@/components/admin/place-type-fields'
import { SuperOnly } from '@/components/admin/super-only'
import { PageHeader } from '@/components/layout/page-header'
import { Section } from '@/components/members/section'
import { OwnerPasswordDialog, type OwnerPassword } from '@/components/places/owner-password'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { tenantsApi, type UpdateTenantDto } from '@/lib/api/tenants'
import { apiError } from '@/lib/hooks/use-staff'
import {
  tenantKeys,
  useDeleteTenant,
  useResetTenantOwnerPassword,
  useTenantOwner,
  useTenants,
  useUpdateTenant,
  useUpdateTenantOwner,
} from '@/lib/hooks/use-tenants'
import { useViewAsOwner } from '@/lib/hooks/use-view-as'
import { useTenantContext } from '@/lib/providers/tenant-context'
import type { PlaceFeatures } from '@/lib/place-types'
import type { Tenant } from '@/types'

type Place = Tenant & {
  description?: string | null
  websiteUrl?: string | null
  emailNotificationsEnabled?: boolean
  welcomeEmailEnabled?: boolean
  tenantNotificationEmailEnabled?: boolean
  adminEmailRecipients?: string[]
}

export default function PlacePage() {
  return (
    <SuperOnly>
      <Suspense>
        <PlaceDetails />
      </Suspense>
    </SuperOnly>
  )
}

function PlaceDetails() {
  const { id } = useParams<{ id: string }>()
  const viewingEnded = useSearchParams()?.get('viewing') === 'ended'
  const viewAs = useViewAsOwner()
  const router = useRouter()
  const { setCurrentTenant } = useTenantContext()
  const { data, isLoading, isError } = useTenants()
  const place = ((data ?? []) as Place[]).find((p) => p.id === id)
  const back = { name: 'Places', href: '/tenants' }

  if (isLoading) return <p className="text-muted-foreground">Loading...</p>
  if (isError || !place) {
    return (
      <div className="max-w-2xl space-y-6">
        <PageHeader title="Place" back={back} />
        <p className={isError ? 'text-destructive' : 'text-muted-foreground'}>
          {isError ? 'Could not load the place. Refresh the page to try again.' : 'This place no longer exists.'}
        </p>
      </div>
    )
  }

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader
        title={place.name}
        about={[place.placeConfig?.label, place.isDemo && 'Demo'].filter(Boolean).join(' · ')}
        back={back}
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild>
              <Link href={`/billing?tenantId=${place.id}`}>Billing</Link>
            </Button>
            <Button variant="outline" disabled={viewAs.isPending} onClick={() => viewAs.mutate(place)}>
              {viewAs.isPending ? 'Opening...' : 'View as owner'}
            </Button>
            <Button
              onClick={() => {
                setCurrentTenant(place)
                router.push('/members')
              }}
            >
              Open {place.placeConfig?.words.people.toLowerCase() ?? 'people'}
            </Button>
          </div>
        }
      />
      {viewingEnded && (
        <p role="status" className="rounded-xl border bg-card px-4 py-3 text-sm">
          Viewing as owner ended. It stops after 15 minutes without activity.
        </p>
      )}
      <Details place={place} />
      <Kind place={place} />
      <Owner place={place} />
      <Emails place={place} />
      <CrossBranch place={place} />
      <Look place={place} />
      <DeletePlace place={place} />
    </div>
  )
}

function useSavePlace(place: Place) {
  const update = useUpdateTenant()
  const { currentTenant, setCurrentTenant } = useTenantContext()
  return {
    saving: update.isPending,
    save: (data: UpdateTenantDto) =>
      update.mutateAsync({ id: place.id, data }).then(
        (saved) => {
          toast.success('Saved')
          // The menu shows the picked place's name and kind
          if (currentTenant?.id === place.id) setCurrentTenant({ ...place, ...saved })
        },
        (error) => {
          toast.error(apiError(error, 'Could not save. Try again.'))
        },
      ),
  }
}

/** A box with its own Save, which works once something changed. */
function Form(props: { title: string; changed: boolean; ready?: boolean; saving: boolean; onSave: () => void; children: React.ReactNode }) {
  return (
    <Section title={props.title}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          props.onSave()
        }}
      >
        {props.children}
        <Button type="submit" variant="outline" disabled={!props.changed || props.ready === false || props.saving}>
          {props.saving ? 'Saving...' : 'Save'}
        </Button>
      </form>
    </Section>
  )
}

function Field(props: { id: string; label: string; value: string; onChange: (value: string) => void; type?: string; placeholder?: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={props.id}>{props.label}</Label>
      <Input
        id={props.id}
        type={props.type ?? 'text'}
        value={props.value}
        placeholder={props.placeholder}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </div>
  )
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function Details({ place }: { place: Place }) {
  const saved = {
    name: place.name,
    description: place.description ?? '',
    address: place.address ?? '',
    phoneNumber: place.phoneNumber ?? '',
    email: place.email ?? '',
    websiteUrl: place.websiteUrl ?? '',
  }
  const [form, setForm] = useState(saved)
  const { save, saving } = useSavePlace(place)
  const set = (key: keyof typeof form) => (value: string) => setForm({ ...form, [key]: value })
  return (
    <Form
      title="Details"
      changed={!same(form, saved)}
      ready={!!form.name.trim()}
      saving={saving}
      onSave={() =>
        save({
          name: form.name.trim(),
          description: form.description.trim() || null,
          address: form.address.trim() || null,
          phoneNumber: form.phoneNumber.trim() || null,
          email: form.email.trim() || null,
          websiteUrl: form.websiteUrl.trim() || null,
        })
      }
    >
      <Field id="name" label="Name" value={form.name} onChange={set('name')} />
      <div className="space-y-1.5">
        <Label htmlFor="description">About (optional)</Label>
        <Textarea id="description" rows={2} value={form.description} onChange={(e) => set('description')(e.target.value)} />
      </div>
      <Field id="address" label="Address (optional)" value={form.address} onChange={set('address')} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="phone" type="tel" label="Phone (optional)" value={form.phoneNumber} onChange={set('phoneNumber')} />
        <Field id="email" type="email" label="Email (optional)" value={form.email} onChange={set('email')} />
      </div>
      <Field id="website" label="Website (optional)" placeholder="https://" value={form.websiteUrl} onChange={set('websiteUrl')} />
    </Form>
  )
}

function Kind({ place }: { place: Place }) {
  const saved = {
    placeType: place.placeType || 'general',
    overrides: (place.placeConfig?.overrides ?? place.featureOverrides ?? {}) as Partial<PlaceFeatures>,
  }
  const [form, setForm] = useState(saved)
  const { save, saving } = useSavePlace(place)
  return (
    <Form
      title="Kind and features"
      changed={!same(form, saved)}
      saving={saving}
      onSave={() => save({ placeType: form.placeType, featureOverrides: form.overrides })}
    >
      <PlaceTypeFields placeType={form.placeType} overrides={form.overrides} onChange={setForm} />
      {form.placeType !== saved.placeType && (
        <p className="text-sm text-muted-foreground">
          This changes its words and pages. Its price follows too, if it has never had an invoice.
        </p>
      )}
    </Form>
  )
}

interface OwnerInfo {
  firstName: string
  lastName: string
  email: string
  phoneNumber: string | null
}

function Owner({ place }: { place: Place }) {
  const { data, isLoading, isError } = useTenantOwner(place.id)
  if (isLoading || isError || !data) {
    return (
      <Section title="Owner">
        <p className={isError ? 'text-destructive' : 'text-muted-foreground'}>
          {isError
            ? 'Could not load the owner. Refresh the page to try again.'
            : isLoading
              ? 'Loading...'
              : 'This place has no owner login.'}
        </p>
      </Section>
    )
  }
  return <OwnerForm place={place} owner={data} />
}

function OwnerForm({ place, owner }: { place: Place; owner: OwnerInfo }) {
  const saved = {
    firstName: owner.firstName ?? '',
    lastName: owner.lastName ?? '',
    email: owner.email ?? '',
    phoneNumber: owner.phoneNumber ?? '',
  }
  const [form, setForm] = useState(saved)
  const [asking, setAsking] = useState(false)
  const [login, setLogin] = useState<OwnerPassword | null>(null)
  const update = useUpdateTenantOwner()
  const reset = useResetTenantOwnerPassword()
  const set = (key: keyof typeof form) => (value: string) => setForm({ ...form, [key]: value })

  return (
    <>
      <Form
        title="Owner"
        changed={!same(form, saved)}
        ready={!!form.firstName.trim() && !!form.lastName.trim() && !!form.email.trim()}
        saving={update.isPending}
        onSave={() =>
          update
            .mutateAsync({
              tenantId: place.id,
              data: {
                firstName: form.firstName.trim(),
                lastName: form.lastName.trim(),
                email: form.email.trim(),
                phoneNumber: form.phoneNumber.trim() || undefined,
              },
            })
            .then(
              () => toast.success('Saved'),
              (error) => toast.error(apiError(error, 'Could not save. Try again.')),
            )
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="owner-first" label="First name" value={form.firstName} onChange={set('firstName')} />
          <Field id="owner-last" label="Last name" value={form.lastName} onChange={set('lastName')} />
          <Field id="owner-email" type="email" label="Email (used to sign in)" value={form.email} onChange={set('email')} />
          <Field id="owner-phone" type="tel" label="Phone (optional)" value={form.phoneNumber} onChange={set('phoneNumber')} />
        </div>
        <button
          type="button"
          className="block min-h-9 text-sm font-semibold text-accent-foreground underline"
          onClick={() => setAsking(true)}
        >
          Make a new password for the owner
        </button>
      </Form>

      {asking && (
        <Dialog open onOpenChange={(open) => !open && setAsking(false)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Make a new password?</DialogTitle>
              <DialogDescription>
                The password {saved.firstName} uses now stops working. You get a new one to give them.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setAsking(false)}>
                Cancel
              </Button>
              <Button
                disabled={reset.isPending}
                onClick={() =>
                  reset.mutateAsync(place.id).then(
                    (result) => {
                      setAsking(false)
                      setLogin(result)
                    },
                    (error) => toast.error(apiError(error, 'Could not make a new password')),
                  )
                }
              >
                Make new password
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {login && <OwnerPasswordDialog login={login} onClose={() => setLogin(null)} />}
    </>
  )
}

function Choice(props: { id: string; name: string; about: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <Label htmlFor={props.id} className="flex min-h-14 cursor-pointer items-center justify-between gap-4 font-normal">
      <span>
        <span className="block text-base font-semibold">{props.name}</span>
        <span className="block text-sm text-muted-foreground">{props.about}</span>
      </span>
      <Switch id={props.id} checked={props.checked} disabled={props.disabled} onCheckedChange={props.onChange} />
    </Label>
  )
}

function Emails({ place }: { place: Place }) {
  const saved = {
    all: place.emailNotificationsEnabled ?? true,
    welcome: place.welcomeEmailEnabled ?? true,
    updates: place.tenantNotificationEmailEnabled ?? false,
    to: (place.adminEmailRecipients ?? []).join(', '),
  }
  const [form, setForm] = useState(saved)
  const { save, saving } = useSavePlace(place)
  const person = place.placeConfig?.words.person.toLowerCase() ?? 'person'
  return (
    <Form
      title="Emails"
      changed={!same(form, saved)}
      saving={saving}
      onSave={() =>
        save({
          emailNotificationsEnabled: form.all,
          welcomeEmailEnabled: form.welcome,
          tenantNotificationEmailEnabled: form.updates,
          adminEmailRecipients: form.to.split(',').map((e) => e.trim()).filter(Boolean),
        })
      }
    >
      <Choice
        id="emails-all"
        name="Send emails for this place"
        about="Off: none of the emails below go out."
        checked={form.all}
        onChange={(all) => setForm({ ...form, all })}
      />
      <Choice
        id="emails-welcome"
        name={`Welcome to a new ${person}`}
        about="Goes to them, if their email was typed."
        checked={form.welcome}
        disabled={!form.all}
        onChange={(welcome) => setForm({ ...form, welcome })}
      />
      <Choice
        id="emails-updates"
        name="Notices for the place"
        about="Goes to the emails below."
        checked={form.updates}
        disabled={!form.all}
        onChange={(updates) => setForm({ ...form, updates })}
      />
      <div className="space-y-1.5">
        <Label htmlFor="emails-to">Who gets the notices</Label>
        <Textarea
          id="emails-to"
          rows={2}
          value={form.to}
          disabled={!form.all}
          onChange={(e) => setForm({ ...form, to: e.target.value })}
        />
        <p className="text-sm text-muted-foreground">Put a comma between emails.</p>
      </div>
    </Form>
  )
}

/** Paid add-on. Saved as soon as it is switched. */
function CrossBranch({ place }: { place: Place }) {
  const queryClient = useQueryClient()
  const change = useMutation({
    mutationFn: (on: boolean) => tenantsApi.setCrossBranch(place.id, on),
    onSuccess: () => toast.success('Saved'),
    onError: (error) => toast.error(apiError(error, 'Could not save. Try again.')),
    onSettled: () => queryClient.invalidateQueries({ queryKey: tenantKeys.lists() }),
  })
  return (
    <Section title="Add-on">
      <Choice
        id="cross-branch"
        name="One card for more than one branch"
        about="The place can then let people into its other branches."
        checked={!!place.crossBranchAccessEnabled}
        disabled={change.isPending}
        onChange={(on) => change.mutate(on)}
      />
    </Section>
  )
}

function Look({ place }: { place: Place }) {
  const saved = {
    logoUrl: place.logoUrl ?? '',
    primaryColor: place.primaryColor ?? '',
    secondaryColor: place.secondaryColor ?? '',
  }
  const [form, setForm] = useState(saved)
  const { save, saving } = useSavePlace(place)
  const set = (key: keyof typeof form) => (value: string) => setForm({ ...form, [key]: value })
  return (
    <Form
      title="Logo and colours"
      changed={!same(form, saved)}
      saving={saving}
      onSave={() =>
        save({
          logoUrl: form.logoUrl.trim() || null,
          primaryColor: form.primaryColor.trim() || null,
          secondaryColor: form.secondaryColor.trim() || null,
        })
      }
    >
      <Field id="logo" label="Address of the logo picture" placeholder="https://" value={form.logoUrl} onChange={set('logoUrl')} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="colour-1" label="Main colour" placeholder="#0E9F63" value={form.primaryColor} onChange={set('primaryColor')} />
        <Field id="colour-2" label="Second colour" placeholder="#0D9488" value={form.secondaryColor} onChange={set('secondaryColor')} />
      </div>
    </Form>
  )
}

/** There is no way back from this, so the name has to be typed. */
function DeletePlace({ place }: { place: Place }) {
  const router = useRouter()
  const { currentTenant, setCurrentTenant } = useTenantContext()
  const remove = useDeleteTenant()
  const [asking, setAsking] = useState(false)
  const [typed, setTyped] = useState('')

  const confirm = () =>
    remove.mutateAsync(place.id).then(
      () => {
        if (currentTenant?.id === place.id) setCurrentTenant(null)
        toast.success(`Deleted ${place.name}`)
        router.push('/tenants')
      },
      (error) => toast.error(apiError(error, 'Could not delete the place')),
    )

  return (
    <>
      <Button variant="ghost" className="text-destructive" onClick={() => setAsking(true)}>
        Delete this place
      </Button>
      {asking && (
        <Dialog open onOpenChange={(open) => !open && setAsking(false)}>
          <DialogContent>
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault()
                if (typed.trim() === place.name) confirm()
              }}
            >
              <DialogHeader>
                <DialogTitle>Delete {place.name}?</DialogTitle>
                <DialogDescription>
                  Its people, staff logins, cards, payments and history are deleted too. This can&apos;t be undone.
                </DialogDescription>
              </DialogHeader>
              <Field id="delete-name" label={`Type ${place.name} to delete it`} value={typed} onChange={setTyped} />
              <DialogFooter>
                <Button type="button" variant="ghost" onClick={() => setAsking(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="destructive" disabled={typed.trim() !== place.name || remove.isPending}>
                  Delete
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
