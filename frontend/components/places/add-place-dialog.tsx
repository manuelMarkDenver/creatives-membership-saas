'use client'

import { useState } from 'react'
import { toast } from 'react-toastify'
import { KindSelect } from '@/components/places/kind-select'
import { OwnerPasswordDialog, type OwnerPassword } from '@/components/places/owner-password'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PhoneInput } from '@/components/ui/phone-input'
import { apiError } from '@/lib/hooks/use-staff'
import { useCreateTenant } from '@/lib/hooks/use-tenants'
import { useTenantContext } from '@/lib/providers/tenant-context'
import { BusinessCategory } from '@/types'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Super admin: a new place with its owner. The server also makes the first branch and starts the free trial. */
export function AddPlaceDialog({ onClose }: { onClose: () => void }) {
  const { setCurrentTenant } = useTenantContext()
  const create = useCreateTenant()
  const [kind, setKind] = useState('')
  const [form, setForm] = useState({ name: '', address: '', firstName: '', lastName: '', email: '', phone: '' })
  const [login, setLogin] = useState<OwnerPassword | null>(null)
  const ready =
    !!kind && !!form.name.trim() && !!form.firstName.trim() && !!form.lastName.trim() && EMAIL.test(form.email.trim())

  if (login) return <OwnerPasswordDialog login={login} onClose={onClose} />

  const field = (key: keyof typeof form, label: string, type = 'text') => (
    <div className="space-y-1.5">
      <Label htmlFor={`place-${key}`}>{label}</Label>
      <Input
        id={`place-${key}`}
        type={type}
        autoComplete="off"
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      />
    </div>
  )

  const add = async () => {
    try {
      const place = await create.mutateAsync({
        name: form.name.trim(),
        // Every kind of place uses this; placeType says what it really is.
        category: BusinessCategory.GYM,
        placeType: kind,
        address: form.address.trim() || undefined,
        ownerFirstName: form.firstName.trim(),
        ownerLastName: form.lastName.trim(),
        ownerEmail: form.email.trim().toLowerCase(),
        ownerPhoneNumber: form.phone.trim() || undefined,
      })
      setCurrentTenant(place)
      toast.success(`Added ${place.name}`)
      const { tempPassword } = place as typeof place & { tempPassword?: string }
      if (tempPassword) {
        setLogin({ ownerEmail: form.email.trim().toLowerCase(), tempPassword, tenantName: place.name })
      } else onClose()
    } catch (error) {
      toast.error(apiError(error, 'Could not add the place'))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready) add()
          }}
        >
          <DialogHeader>
            <DialogTitle>Add place</DialogTitle>
            <DialogDescription>It starts with one branch and a free trial.</DialogDescription>
          </DialogHeader>
          {field('name', 'Name of the place')}
          <div className="space-y-1.5">
            <Label htmlFor="place-kind">Kind of place</Label>
            <KindSelect id="place-kind" value={kind} onChange={setKind} />
          </div>
          {field('address', 'Address (optional)')}
          <h3 className="border-t pt-4 font-semibold">Owner</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {field('firstName', 'First name')}
            {field('lastName', 'Last name')}
          </div>
          {field('email', 'Email', 'email')}
          <div className="space-y-1.5">
            <Label htmlFor="place-phone">Phone (optional)</Label>
            <PhoneInput
              id="place-phone"
              autoComplete="off"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || create.isPending}>
              Add place
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
