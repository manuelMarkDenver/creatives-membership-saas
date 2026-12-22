'use client'

import { useId, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { Pencil, RotateCcw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PayLine, PayPeriodView, staffPayApi } from '@/lib/api/staff-pay'
import { apiError } from '@/lib/hooks/use-staff'
import { manilaDate, manilaTime } from '@/lib/utils/manila-day'
import { cn } from '@/lib/utils'
import { toCentavos, toInput } from './format'

/** What an amount is now, and who typed it when somebody did. */
export interface Amounts {
  employee: number | null
  employer: number | null
  typed: { employee: boolean; employer: boolean; by: string; at: string } | null
}

interface BoxProps {
  /** Whose amount, for screen readers. */
  personName: string
  save: (amounts: { employeeCentavos: number | null; employerCentavos: number | null }) => Promise<unknown>
  /** Above the box. "This payday" when left out. */
  label?: string
  /** The highest amount, in pesos. A million when left out. */
  max?: number
  /** A minus is fine: tax that is given back. */
  allowMinus?: boolean
  name: string
  now: Amounts
  withEmployer: boolean
  /** The amount isn't known: the boxes are open from the start. */
  mustType: boolean
  /** What a reset goes back to, for the button's label. */
  resetText: string
  onSaved: () => void
}

/** An amount of one person on one payday. */
export function AmountEditor(
  props: Omit<BoxProps, 'personName' | 'save'> & {
    view: PayPeriodView
    person: PayLine
    /** A benefit's id, a premium's key, or 'missed'. */
    what: string
  },
) {
  const { view, person, what, ...rest } = props
  return (
    <AmountBox
      {...rest}
      personName={person.name}
      save={(amounts) => staffPayApi.saveAmount({ memberId: person.memberId, from: view.from, to: view.to, what, ...amounts })}
    />
  )
}

/** Nothing is saved while typing: Confirm saves it, the round arrow takes it back. */
export function AmountBox(props: BoxProps) {
  const { personName, name, now, onSaved, max = 1_000_000 } = props
  const id = useId()
  const [open, setOpen] = useState(props.mustType)
  const [employee, setEmployee] = useState(toInput(now.employee))
  const [employer, setEmployer] = useState(toInput(now.employer))
  const save = useMutation({
    mutationFn: props.save,
    onSuccess: (_, amounts) => {
      toast.success(amounts.employeeCentavos === null && amounts.employerCentavos === null ? 'Reset' : 'Amount saved')
      onSaved()
    },
    onError: (e) => toast.error(apiError(e, 'Could not save the amount')),
  })
  /** A box left as it was keeps being calculated. */
  const boxOf = (text: string, was: number | null, isTyped: boolean | undefined) => {
    if (text === toInput(was)) return { ok: true, changed: false, centavos: isTyped ? was : null }
    if (!text.trim()) return { ok: true, changed: isTyped === true, centavos: null }
    const isMinus = !!props.allowMinus && text.trim().startsWith('-')
    const amount = toCentavos(isMinus ? text.trim().slice(1) : text, max)
    const centavos = amount !== null && isMinus ? -amount : amount
    return { ok: centavos !== null, changed: true, centavos }
  }
  const own = boxOf(employee, now.employee, now.typed?.employee)
  const other = boxOf(employer, now.employer, now.typed?.employer)
  const ready = own.ok && other.ok && (own.changed || other.changed)
  const box = (label: string, value: string, set: (v: string) => void, ok: boolean, key: string) => (
    <div className="min-w-0 flex-1 sm:max-w-40">
      <Label htmlFor={`${id}-${key}`} className="mb-1 text-xs">
        {label}
      </Label>
      <Input
        id={`${id}-${key}`}
        inputMode="decimal"
        autoComplete="off"
        placeholder="0.00"
        value={value}
        aria-invalid={!ok}
        aria-label={`${label}, ${name} of ${personName}`}
        onChange={(e) => set(e.target.value)}
      />
    </div>
  )
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {now.typed && (
          <>
            <Badge variant="secondary">Typed by hand</Badge>
            <span className="text-xs text-muted-foreground">
              {now.typed.by}, {manilaDate(now.typed.at)} {manilaTime(now.typed.at)}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              title={props.resetText}
              aria-label={`${props.resetText}: ${name} of ${personName}`}
              disabled={save.isPending}
              onClick={() => save.mutate({ employeeCentavos: null, employerCentavos: null })}
            >
              <RotateCcw />
            </Button>
          </>
        )}
        {!open && (
          <Button type="button" variant="ghost" size="sm" aria-label={`Change ${name} of ${personName}`} onClick={() => setOpen(true)}>
            <Pencil />
            Change
          </Button>
        )}
      </div>
      {open && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready) save.mutate({ employeeCentavos: own.centavos, employerCentavos: other.centavos })
          }}
        >
          <div className="flex flex-wrap items-end gap-2">
            {box(props.label ?? (props.withEmployer ? 'Employee, this payday' : 'This payday'), employee, setEmployee, own.ok, 'own')}
            {props.withEmployer && box('Employer', employer, setEmployer, other.ok, 'employer')}
            <div className="flex gap-2 max-sm:w-full max-sm:[&>*]:flex-1">
              <Button type="submit" disabled={!ready || save.isPending} aria-label={`Confirm ${name} of ${personName}`}>
                {save.isPending ? 'Saving...' : 'Confirm'}
              </Button>
              {!props.mustType && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setEmployee(toInput(now.employee))
                    setEmployer(toInput(now.employer))
                    setOpen(false)
                  }}
                >
                  Cancel
                </Button>
              )}
            </div>
          </div>
          {(!own.ok || !other.ok) && (
            <p className="text-sm text-destructive">Type an amount from 0 to {max.toLocaleString('en-US')}, with at most 2 decimals.{props.allowMinus && ' With a minus in front it is given back.'}</p>
          )}
        </form>
      )}
    </div>
  )
}

/** The editor starts afresh when the saved amount changed. */
export const stamp = (a: Amounts) => [a.employee, a.employer, a.typed?.at].join('|')

export function Row(props: { name: string; amount: string; strong?: boolean; children?: React.ReactNode }) {
  return (
    <li className="py-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className={cn('min-w-0 break-words', props.strong ? 'font-bold' : 'font-medium')}>{props.name}</span>
        <span className={cn('shrink-0 tabular-nums', props.strong ? 'font-bold' : 'font-medium')}>{props.amount}</span>
      </div>
      {props.children}
    </li>
  )
}

export const HOW = 'mt-0.5 text-sm text-muted-foreground'
