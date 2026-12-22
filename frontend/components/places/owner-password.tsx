'use client'

import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export interface OwnerPassword {
  ownerEmail: string
  tempPassword: string
  tenantName: string
}

/** Shown once, after a place is added or its owner's password is reset. */
export function OwnerPasswordDialog({ login, onClose }: { login: OwnerPassword; onClose: () => void }) {
  const copy = (text: string, name: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast.success(`${name} copied`),
      () => toast.error('Could not copy. Select it and copy it yourself.'),
    )
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Sign-in for the owner of {login.tenantName}</DialogTitle>
          <DialogDescription>
            Copy the password now: it isn&apos;t shown again. Give it to the owner privately, and ask them to change it.
          </DialogDescription>
        </DialogHeader>
        <dl className="divide-y rounded-xl border">
          {[
            { name: 'Email', text: login.ownerEmail },
            { name: 'Password', text: login.tempPassword },
          ].map((row) => (
            <div key={row.name} className="flex items-center justify-between gap-3 py-2 pl-4 pr-2">
              <div className="min-w-0">
                <dt className="text-sm text-muted-foreground">{row.name}</dt>
                <dd className="break-all font-mono">{row.text}</dd>
              </div>
              <Button variant="outline" onClick={() => copy(row.text, row.name)} aria-label={`Copy ${row.name.toLowerCase()}`}>
                Copy
              </Button>
            </div>
          ))}
        </dl>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
