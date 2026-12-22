'use client'

import { useState } from 'react'
import { Check, Eye, EyeOff } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { usePasswordSecurityLevel } from '@/lib/hooks/use-system-settings'
import { cn } from '@/lib/utils'
import { getPasswordRequirements } from '@/lib/utils/password-validator'

export function PasswordField(props: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete: 'current-password' | 'new-password'
}) {
  const [shown, setShown] = useState(false)
  return (
    <div className="space-y-1.5">
      <Label htmlFor={props.id}>{props.label}</Label>
      <div className="relative">
        <Input
          id={props.id}
          type={shown ? 'text' : 'password'}
          value={props.value}
          autoComplete={props.autoComplete}
          className="pr-12"
          onChange={(e) => props.onChange(e.target.value)}
        />
        <button
          type="button"
          onClick={() => setShown(!shown)}
          aria-label={shown ? 'Hide password' : 'Show password'}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-muted-foreground hover:text-foreground"
        >
          {shown ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
        </button>
      </div>
    </div>
  )
}

/** What a new password needs (set in System settings), and whether this one has it. */
export function useNewPassword(password: string, again: string) {
  const { data: level } = usePasswordSecurityLevel()
  const rules = getPasswordRequirements(level ?? 'MEDIUM').map((rule) => ({ name: rule.label, met: rule.test(password) }))
  return { rules, ready: rules.every((r) => r.met) && password === again }
}

export function NewPasswordFields(props: {
  password: string
  again: string
  rules: { name: string; met: boolean }[]
  onPassword: (value: string) => void
  onAgain: (value: string) => void
}) {
  return (
    <>
      <PasswordField
        id="new-password"
        label="New password"
        autoComplete="new-password"
        value={props.password}
        onChange={props.onPassword}
      />
      <ul className="space-y-1 text-sm">
        {props.rules.map((rule) => (
          <li
            key={rule.name}
            className={cn('flex items-center gap-2', rule.met ? 'text-accent-foreground' : 'text-muted-foreground')}
          >
            <Check className={cn('h-4 w-4', !rule.met && 'opacity-25')} />
            {rule.name}
            {rule.met && <span className="sr-only">done</span>}
          </li>
        ))}
      </ul>
      <PasswordField
        id="new-password-again"
        label="Type it again"
        autoComplete="new-password"
        value={props.again}
        onChange={props.onAgain}
      />
      {props.again && props.again !== props.password && (
        <p className="text-sm text-destructive">The two passwords are different.</p>
      )}
    </>
  )
}
