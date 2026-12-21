'use client'

import { useState } from 'react'
import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { apiClient } from '@/lib/api/client'

function errorMessage(e: unknown, fallback: string): string {
  const err = e as { response?: { data?: { message?: string } }; message?: string }
  return err?.response?.data?.message || err?.message || fallback
}

type Props = {
  user: { id: string; firstName?: string; lastName?: string; name?: string }
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Sets the PIN a staff member types to open admin mode on the Tap1k tablet app.
 * The server stores only a hash; tablets receive it on their next sync.
 */
export function KioskPinDialog({ user, open, onOpenChange }: Props) {
  const [pin, setPin] = useState('')
  const [confirm, setConfirm] = useState('')
  const [saving, setSaving] = useState(false)
  const name = user.name || `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim()
  const pinOk = /^\d{4,8}$/.test(pin)
  const pinError = pin.length > 0 && !pinOk
  const confirmError = confirm.length > 0 && confirm !== pin

  const close = () => {
    setPin('')
    setConfirm('')
    onOpenChange(false)
  }

  const save = async () => {
    setSaving(true)
    try {
      await apiClient.put(`/admin/staff/${user.id}/kiosk-pin`, { pin })
      toast.success(`PIN saved for ${name}. The tablet gets it at its next sync.`)
      close()
    } catch (e) {
      toast.error(errorMessage(e, 'Could not save the PIN. Try again.'))
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    setSaving(true)
    try {
      await apiClient.delete(`/admin/staff/${user.id}/kiosk-pin`)
      toast.success(`PIN removed for ${name}`)
      close()
    } catch (e) {
      toast.error(errorMessage(e, 'Could not remove the PIN. Try again.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Tablet PIN for {name}</DialogTitle>
          <DialogDescription>
            They type it to open admin mode on the tablet. A new PIN replaces the old one.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="kiosk-pin">New PIN (4 to 8 digits)</Label>
            <Input
              id="kiosk-pin"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              maxLength={8}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
              className={pinError ? 'border-destructive' : undefined}
            />
            {pinError && <p className="text-sm text-destructive">PIN must be 4 to 8 digits.</p>}
          </div>
          <div className="space-y-1">
            <Label htmlFor="kiosk-pin-confirm">Same PIN again</Label>
            <Input
              id="kiosk-pin-confirm"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              maxLength={8}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value.replace(/\D/g, ''))}
              className={confirmError ? 'border-destructive' : undefined}
            />
            {confirmError && <p className="text-sm text-destructive">PINs don&apos;t match.</p>}
          </div>
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="ghost" className="text-destructive" onClick={remove} disabled={saving}>
            Remove PIN
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={close} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={save} disabled={saving || !pinOk || confirm !== pin}>
              {saving ? 'Saving...' : 'Save PIN'}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
