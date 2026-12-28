'use client'

import { useEffect, useRef, useState } from 'react'
import { Input } from '@/components/ui/input'
import { goodPhone, PHONE_PROBLEM } from '@/lib/utils/ph-phone'

/**
 * A phone number. Its form can't be sent while the number is wrong; the reason shows below it. What was
 * `saved` before stays fine, so an old wrong number never blocks other changes.
 */
export function PhoneInput({
  saved,
  country,
  ...props
}: Omit<React.ComponentProps<'input'>, 'type' | 'value'> & {
  id: string
  value: string
  saved?: string | null
  /** Of the place. Only Philippine numbers are checked; left out means the Philippines. */
  country?: string
}) {
  const box = useRef<HTMLInputElement>(null)
  // Not while they are still typing it for the first time
  const [checked, setChecked] = useState(false)
  const problem = goodPhone(props.value, saved, country) ? '' : PHONE_PROBLEM
  useEffect(() => box.current?.setCustomValidity(problem), [problem])
  const show = checked && !!problem

  return (
    <>
      <Input
        {...props}
        ref={box}
        type="tel"
        aria-invalid={show || undefined}
        aria-describedby={show ? `${props.id}-problem` : undefined}
        onBlur={() => setChecked(true)}
        onInvalid={(e) => {
          // Said below the box instead of in the browser's own bubble
          e.preventDefault()
          setChecked(true)
          const input = e.currentTarget
          input.closest('details')?.setAttribute('open', '')
          if (input.form?.querySelector('input:invalid') === input) input.focus()
        }}
      />
      {show && (
        <p id={`${props.id}-problem`} role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
    </>
  )
}
