'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { leavePageApi } from '@/lib/api/leave-page'

const digits = (text: string) => text.replace(/\D/g, '').slice(0, 6)

/** Dots like a password, but not one: browsers offer to keep passwords, and this phone can be somebody else's. */
function PinInput({ id, value, onChange, ...more }: { id: string; value: string; onChange: (pin: string) => void } & Pick<React.ComponentProps<'input'>, 'aria-invalid' | 'aria-describedby'>) {
  return (
    <Input
      id={id}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      maxLength={6}
      value={value}
      onChange={(e) => onChange(digits(e.target.value))}
      className="h-12 text-lg tracking-[0.4em] [-webkit-text-security:disc]"
      {...more}
    />
  )
}

/** Employee code and PIN, or a one-time code to pick a PIN with. */
export function SignIn(props: {
  link: string
  placeName: string
  notice: string | null
  onSignedIn: (session: { token: string; minutes: number }) => void
}) {
  const [isFirst, setIsFirst] = useState(false)
  const [code, setCode] = useState('')
  const [oneTimeCode, setOneTimeCode] = useState('')
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const differs = isFirst && again.length === 6 && again !== pin
  const ready = !!code.trim() && pin.length === 6 && (!isFirst || (!!oneTimeCode.trim() && again === pin))

  const swap = () => {
    setIsFirst(!isFirst)
    setPin('')
    setAgain('')
    setOneTimeCode('')
    setError(null)
  }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!ready || busy) return
    setBusy(true)
    setError(null)
    try {
      const { link } = props
      props.onSignedIn(await (isFirst ? leavePageApi.setPin(link, { code, oneTimeCode, pin }) : leavePageApi.signIn(link, { code, pin })))
    } catch (e) {
      setError((e as Error).message)
      if (!isFirst) setPin('')
      setBusy(false)
    }
  }

  return (
    <form className="space-y-4" autoComplete="off" onSubmit={submit}>
      <div className="space-y-1 text-center">
        <p className="break-words text-muted-foreground">{props.placeName}</p>
        <h1 className="text-xl font-bold">{isFirst ? 'Pick your PIN' : 'Ask for leave'}</h1>
        {isFirst && <p className="text-sm text-muted-foreground">Your manager gives you a one-time code. It works once.</p>}
      </div>
      {props.notice && !error && (
        <p role="status" className="rounded-lg bg-muted p-3 text-center text-sm">
          {props.notice}
        </p>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="employee-code">Employee code</Label>
        <Input
          id="employee-code" className="h-12 text-lg" value={code} maxLength={30} placeholder="Such as E-001"
          autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} onChange={(e) => setCode(e.target.value)}
        />
      </div>
      {isFirst && (
        <div className="space-y-1.5">
          <Label htmlFor="one-time-code">One-time code</Label>
          <Input
            id="one-time-code" className="h-12 text-lg uppercase" value={oneTimeCode} maxLength={20} placeholder="ABCD-2345"
            autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} onChange={(e) => setOneTimeCode(e.target.value)}
          />
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="pin">{isFirst ? 'New PIN, 6 digits' : 'PIN, 6 digits'}</Label>
        <PinInput id="pin" value={pin} onChange={setPin} />
      </div>
      {isFirst && (
        <div className="space-y-1.5">
          <Label htmlFor="pin-again">The same PIN again</Label>
          <PinInput id="pin-again" value={again} onChange={setAgain} aria-invalid={differs} aria-describedby={differs ? 'pin-differs' : undefined} />
          {differs && (
            <p id="pin-differs" className="text-sm text-destructive">
              The two PINs are not the same.
            </p>
          )}
          <p className="text-sm text-muted-foreground">Not an easy one, such as 123456. Do not share it.</p>
        </div>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" className="min-h-12 w-full text-base" disabled={!ready || busy}>
        {busy ? 'One moment...' : isFirst ? 'Save my PIN' : 'Sign in'}
      </Button>
      <Button type="button" variant="link" className="min-h-11 w-full whitespace-normal" disabled={busy} onClick={swap}>
        {isFirst ? 'I have a PIN already' : 'First time, or forgot your PIN? Use a one-time code'}
      </Button>
      {!isFirst && <p className="text-center text-sm text-muted-foreground">No one-time code? Ask your manager.</p>}
    </form>
  )
}
