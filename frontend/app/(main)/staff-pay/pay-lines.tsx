'use client'

import { useId, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { ExternalLink, Pencil, RotateCcw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PayItem, PayLine, PayPeriodView, staffPayApi } from '@/lib/api/staff-pay'
import { apiError } from '@/lib/hooks/use-staff'
import { manilaDate, manilaTime } from '@/lib/utils/manila-day'
import { cn } from '@/lib/utils'
import { money, monthText, shortDay, toCentavos, toInput } from './format'

/** What an amount is now, and who typed it when somebody did. */
interface Amounts {
  employee: number | null
  employer: number | null
  typed: { employee: boolean; employer: boolean; by: string; at: string } | null
}

interface EditorProps {
  view: PayPeriodView
  person: PayLine
  /** A benefit's id, or 'missed'. */
  what: string
  name: string
  now: Amounts
  withEmployer: boolean
  /** The amount isn't known: the boxes are open from the start. */
  mustType: boolean
  /** What a reset goes back to, for the button's label. */
  resetText: string
  onSaved: () => void
}

/** Nothing is saved while typing: Confirm saves it, the round arrow takes it back. */
function AmountEditor(props: EditorProps) {
  const { view, person, what, name, now, onSaved } = props
  const id = useId()
  const [open, setOpen] = useState(props.mustType)
  const [employee, setEmployee] = useState(toInput(now.employee))
  const [employer, setEmployer] = useState(toInput(now.employer))
  const save = useMutation({
    mutationFn: (amounts: { employeeCentavos: number | null; employerCentavos: number | null }) =>
      staffPayApi.saveAmount({ memberId: person.memberId, from: view.from, to: view.to, what, ...amounts }),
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
    const centavos = toCentavos(text)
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
        aria-label={`${label}, ${name} of ${person.name}`}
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
              aria-label={`${props.resetText}: ${name} of ${person.name}`}
              disabled={save.isPending}
              onClick={() => save.mutate({ employeeCentavos: null, employerCentavos: null })}
            >
              <RotateCcw />
            </Button>
          </>
        )}
        {!open && (
          <Button type="button" variant="ghost" size="sm" aria-label={`Change ${name} of ${person.name}`} onClick={() => setOpen(true)}>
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
            {box(props.withEmployer ? 'Employee, this payday' : 'This payday', employee, setEmployee, own.ok, 'own')}
            {props.withEmployer && box('Employer', employer, setEmployer, other.ok, 'employer')}
            <div className="flex gap-2 max-sm:w-full max-sm:[&>*]:flex-1">
              <Button type="submit" disabled={!ready || save.isPending} aria-label={`Confirm ${name} of ${person.name}`}>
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
            <p className="text-sm text-destructive">Type an amount from 0 to 1,000,000, with at most 2 decimals.</p>
          )}
        </form>
      )}
    </div>
  )
}

/** The editor starts afresh when the saved amount changed. */
const stamp = (a: Amounts) => [a.employee, a.employer, a.typed?.at].join('|')

function Row(props: { name: string; amount: string; strong?: boolean; children?: React.ReactNode }) {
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

const HOW = 'mt-0.5 text-sm text-muted-foreground'

function Item(props: { view: PayPeriodView; person: PayLine; item: PayItem; onSaved?: () => void }) {
  const { view, person, item, onSaved } = props
  const { employeeCentavos: own, employerCentavos: employer, calculated, typed, rule } = item
  const isTaken = item.direction === 'TAKE'
  const canWork = item.short !== null || !!item.note
  const amount = own === null ? 'Type it' : money(isTaken ? -own || 0 : own)
  const now: Amounts = { employee: own, employer, typed }
  return (
    <Row name={item.name} amount={amount}>
      {item.missing.length > 0 && item.note && <p className="mt-0.5 text-sm text-amber-700 dark:text-amber-400">{item.note}</p>}
      {!item.missing.length && item.note && <p className={HOW}>{item.note}</p>}
      {item.short && (
        <p className={HOW}>
          {typed?.employee && calculated.employee !== null && `Calculated: ${money(calculated.employee)}. `}
          {item.short}.
          {item.official && rule && ` Rate from ${monthText(rule.from)}.`}
          {rule?.source && (
            <>
              {' '}
              <a
                href={rule.source}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-accent-foreground underline"
              >
                Official page
                <ExternalLink className="h-3 w-3" aria-hidden />
              </a>
            </>
          )}
        </p>
      )}
      {isTaken && !!employer && <p className={HOW}>Employer adds {money(employer)}, not taken from pay.</p>}
      {own !== null && own < 0 && <p className={HOW}>Given back: more was taken earlier this month.</p>}
      {onSaved && (
        <div className="mt-1">
          <AmountEditor
            key={stamp(now)}
            view={view}
            person={person}
            what={item.benefitId}
            name={item.name}
            now={now}
            withEmployer={isTaken && (!!item.official || !!employer || !!calculated.employer)}
            mustType={item.missing.length > 0}
            resetText={calculated.employee === null || !canWork ? 'Remove the typed amount' : 'Go back to the calculated amount'}
            onSaved={onSaved}
          />
        </div>
      )}
      {!onSaved && typed && (
        <p className={HOW}>
          Typed by hand by {typed.by}, {manilaDate(typed.at)}
        </p>
      )}
    </Row>
  )
}

/** From the rate to net pay, line by line. Without `onSaved` it only shows. */
export function PayLines(props: { view: PayPeriodView; person: PayLine; onSaved?: () => void }) {
  const { view, person, onSaved } = props
  const { missed } = person
  const added = person.items.filter((i) => i.direction === 'ADD')
  const taken = person.items.filter((i) => i.direction === 'TAKE')
  const item = (i: PayItem) => <Item key={i.benefitId} view={view} person={person} item={i} onSaved={onSaved} />
  const missedNow: Amounts = {
    employee: missed?.centavos ?? null,
    employer: null,
    typed: missed?.by && missed.at ? { employee: true, employer: false, by: missed.by, at: missed.at } : null,
  }
  if (person.netCentavos === null && !person.items.length)
    return <p className="py-2 text-sm text-muted-foreground">{person.flexible ? 'Flexible hours, and no monthly rate: not paid here.' : 'No rate yet.'}</p>
  return (
    <ul className="divide-y text-sm" aria-label={`Pay of ${person.name}`}>
      {person.notes.map((n) => (
        <li key={n} className="py-2 text-amber-700 dark:text-amber-400">
          {n}
        </li>
      ))}
      <Row name="Pay" amount={person.basicCentavos === null ? '—' : money(person.basicCentavos)}>
        {person.basicHow.map((h) => (
          <p key={h} className={HOW}>
            {h}
          </p>
        ))}
      </Row>
      {missed && (missed.days.length > 0 || missed.centavos !== null) && (
        <Row name={`Days without taps: ${missed.days.length}`} amount={money(-(missed.centavos ?? 0) || 0)}>
          <p className={HOW}>{missed.days.map(shortDay).join(', ')}</p>
          <p className={HOW}>Rest days are in this list too. Nothing is taken off unless you type it.</p>
          {onSaved && (
            <div className="mt-1">
              <AmountEditor
                key={stamp(missedNow)}
                view={view}
                person={person}
                what="missed"
                name="Taken off for days without taps"
                now={missedNow}
                withEmployer={false}
                mustType={false}
                resetText="Take nothing off"
                onSaved={onSaved}
              />
            </div>
          )}
          {!onSaved && missed.by && <p className={HOW}>Typed by hand by {missed.by}</p>}
        </Row>
      )}
      {(added.length > 0 || taken.length > 0 || !!missed?.centavos) && (
        <Row name="Gross pay" amount={person.grossCentavos === null ? '—' : money(person.grossCentavos)} strong />
      )}
      {added.map(item)}
      {taken.map(item)}
      <Row name="Net pay" amount={person.netCentavos === null ? '—' : money(person.netCentavos)} strong>
        <p className={HOW}>{view.notIncluded}</p>
        {person.employerCentavos > 0 && <p className={HOW}>On top of this the employer pays {money(person.employerCentavos)}.</p>}
      </Row>
    </ul>
  )
}
