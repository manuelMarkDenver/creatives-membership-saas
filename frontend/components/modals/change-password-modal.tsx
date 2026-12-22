'use client'

import { useState } from 'react'
import { toast } from 'react-toastify'
import { NewPasswordFields, PasswordField, useNewPassword } from '@/components/auth/password-fields'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useChangePassword } from '@/lib/hooks/use-gym-users'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export default function ChangePasswordModal({ open, onOpenChange }: Props) {
  return open ? <ChangePassword onClose={() => onOpenChange(false)} /> : null
}

function ChangePassword({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [problem, setProblem] = useState('')
  const { rules, ready } = useNewPassword(password, again)
  const change = useChangePassword()

  const save = () => {
    if (current === password) return setProblem('Pick a password that is not the one you use now.')
    setProblem('')
    change.mutateAsync({ currentPassword: current, newPassword: password }).then(
      () => {
        toast.success('Password changed')
        onClose()
      },
      (error: Error) =>
        setProblem(
          /current ?password/i.test(error.message)
            ? 'That is not the password you use now.'
            : error.message || 'Could not change the password',
        ),
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready && current) save()
          }}
        >
          <DialogHeader>
            <DialogTitle>Change password</DialogTitle>
            <DialogDescription>You stay signed in here.</DialogDescription>
          </DialogHeader>
          <PasswordField
            id="current-password"
            label="Password you use now"
            autoComplete="current-password"
            value={current}
            onChange={setCurrent}
          />
          <NewPasswordFields password={password} again={again} rules={rules} onPassword={setPassword} onAgain={setAgain} />
          {problem && (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || !current || change.isPending}>
              Change password
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
