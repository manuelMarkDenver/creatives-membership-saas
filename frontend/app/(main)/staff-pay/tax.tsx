'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PayLine, PayPeriodView, staffPayApi, TaxAnswers, TaxPerson, YearSoFar } from '@/lib/api/staff-pay'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { apiError } from '@/lib/hooks/use-staff'
import { usePlaceConfig } from '@/lib/place-types'
import { fullDay, toCentavos, toInput } from './format'

const MOST = 20_000_000

/** Under the tax on the payday: what has to be answered before there is an amount. */
export function TaxQuestions({ view, person, onSaved }: { view: PayPeriodView; person: PayLine; onSaved: () => void }) {
  const { data: profile } = useProfile()
  const [open, setOpen] = useState(false)
  const { tax } = person
  if (!tax || (profile?.role as string) === 'SUPER_ADMIN') return null
  return (
    <div className="mt-1 flex flex-wrap gap-2">
      {tax.asks === 'ADDITIONS' ? (
        <Button variant="outline" size="sm" asChild>
          <Link href="/staff-pay/settings#benefits">Answer in the settings</Link>
        </Button>
      ) : (
        <Button variant={tax.asks ? 'default' : 'ghost'} size="sm" aria-label={`Tax questions about ${person.name}`} onClick={() => setOpen(true)}>
          {tax.asks ? 'Answer the questions' : 'Tax questions'}
        </Button>
      )}
      {open && (
        <TaxDialog
          memberId={person.memberId}
          name={person.name}
          year={Number((view.paidOn ?? view.to).slice(0, 4))}
          gap={tax.gap}
          onSaved={onSaved}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  )
}

/** The day a period is paid. The tax goes by it, so pay for December that is paid in January is for the new year. */
export function Payday({ view, canChange, onSaved }: { view: PayPeriodView; canChange: boolean; onSaved: () => void }) {
  const [paidOn, setPaidOn] = useState(view.paidOn!)
  const save = useMutation({
    mutationFn: () => staffPayApi.savePayday({ from: view.from, to: view.to, paidOn }),
    onSuccess: () => toast.success('Pay day saved'),
    onError: (e) => toast.error(apiError(e, 'Could not save the pay day')),
    onSettled: onSaved,
  })
  return (
    <form
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate()
      }}
    >
      <Label htmlFor="payday" className="block min-w-0 font-normal">
        <span className="block font-semibold">Pay day</span>
        <span className="text-sm text-muted-foreground">The tax goes by the day it is paid.</span>
      </Label>
      {canChange ? (
        <div className="flex gap-2">
          <Input id="payday" type="date" className="w-40" value={paidOn} min={view.from} onChange={(e) => setPaidOn(e.target.value)} required />
          {paidOn !== view.paidOn && (
            <Button type="submit" disabled={!paidOn || save.isPending}>
              Save
            </Button>
          )}
        </div>
      ) : (
        <span id="payday" className="font-medium">
          {fullDay(view.paidOn!)}
        </span>
      )}
    </form>
  )
}

interface DialogProps {
  memberId: string
  name: string
  year: number
  /** Time here this year before the first payday with tax. Undefined = not known here, so not asked. */
  gap?: { from: string; day: string } | null
  onSaved: () => void
  onClose: () => void
}

/** Everything the tax needs to know about one person in one year. */
export function TaxDialog(props: DialogProps) {
  const { tenantId } = usePlaceConfig()
  const { data, error } = useQuery({
    queryKey: ['staff-pay', tenantId, 'tax', props.year],
    queryFn: () => staffPayApi.tax(props.year),
    staleTime: 0,
  })
  const person = data?.people.find((p) => p.memberId === props.memberId)
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Tax of {props.name}</DialogTitle>
          <DialogDescription>For {props.year}. Locked periods keep what they were locked with.</DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="text-sm text-destructive">{apiError(error, 'Could not load the answers. Close this and try again.')}</p>
        ) : !data ? (
          <p className="text-sm text-muted-foreground">Loading...</p>
        ) : !person ? (
          <p className="text-sm text-muted-foreground">They are not on the list of {props.year}. Type the amount instead.</p>
        ) : (
          <Questions {...props} person={person} />
        )}
      </DialogContent>
    </Dialog>
  )
}

type Amounts = { taxable: string; withheld: string; benefits: string }
const textsOf = (y: YearSoFar | null): Amounts => ({
  taxable: toInput(y?.taxableCentavos ?? null), withheld: toInput(y?.withheldCentavos ?? null), benefits: toInput(y?.benefitsCentavos ?? null),
})
/** Null = something isn't an amount, or is empty: nothing counts as zero by itself. */
function parsed(a: Amounts): YearSoFar | null {
  const [taxableCentavos, withheldCentavos, benefitsCentavos] = [a.taxable, a.withheld, a.benefits].map((t) => toCentavos(t, MOST))
  return taxableCentavos === null || withheldCentavos === null || benefitsCentavos === null ? null : { taxableCentavos, withheldCentavos, benefitsCentavos }
}

function Questions({ person, year, gap, onSaved, onClose }: DialogProps & { person: TaxPerson }) {
  const last = person.wages.at(-1)
  const [wage, setWage] = useState<Answer>(answerOf(last?.minimumWage))
  const [startsOn, setStartsOn] = useState('')
  const [employer, setEmployer] = useState<Answer>(answerOf(person.earlierEmployer))
  const [other, setOther] = useState(textsOf(person.other))
  const [months, setMonths] = useState(person.other?.months?.toString() ?? '')
  // Typed for another first payday: it has other months in it
  const day = gap?.day ?? person.before?.day ?? null
  const old = person.before && gap && person.before.day !== gap.day ? person.before : null
  const [before, setBefore] = useState(textsOf(old ? null : person.before))
  const wageChanged = wage !== answerOf(last?.minimumWage)

  const otherNow = parsed(other)
  const monthsNow = months.trim() === '' ? null : Number(months)
  const isMonths = monthsNow === null || (Number.isInteger(monthsNow) && monthsNow >= 0 && monthsNow <= 12)
  const beforeNow = parsed(before)
  const isEmpty = (a: Amounts) => !a.taxable && !a.withheld && !a.benefits
  const problem =
    (employer === 'YES' && !isEmpty(other) && (!otherNow || !isMonths)) || (!!day && !isEmpty(before) && !beforeNow)
      ? 'Fill in every box, with 0 where there was nothing.'
      : null
  const save = useMutation({
    mutationFn: () => {
      const body: TaxAnswers = { memberId: person.memberId, year }
      if (wageChanged && wage !== '') Object.assign(body, { minimumWage: wage === 'YES', ...(startsOn && { startsOn }) })
      if (employer !== '') Object.assign(body, { earlierEmployer: employer === 'YES', other: employer === 'YES' && otherNow ? { ...otherNow, months: monthsNow } : null })
      if (day) body.before = beforeNow && { ...beforeNow, day }
      return staffPayApi.saveTaxPerson(body)
    },
    onSuccess: () => {
      toast.success('Saved')
      onSaved()
      onClose()
    },
    onError: (e) => toast.error(apiError(e, 'Could not save')),
  })
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault()
        if (!problem) save.mutate()
      }}
    >
      <div className="space-y-2">
        <YesNo id="wage" label="Paid the minimum wage?" about="Then there is no tax on the wage, overtime, holiday and night pay." value={wage} onChange={setWage} />
        {wageChanged && last && (
          <div className="space-y-1.5">
            <Label htmlFor="wage-from">From which day?</Label>
            <Input id="wage-from" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
            <p className="text-sm text-muted-foreground">Leave it empty if the answer was wrong from the start.</p>
          </div>
        )}
        {person.wages.length > 1 && (
          <p className="text-sm text-muted-foreground">
            So far: {person.wages.map((w) => `${w.minimumWage ? 'yes' : 'no'}${w.startsOn ? ` from ${fullDay(w.startsOn)}` : ''}`).join(', ')}
          </p>
        )}
      </div>
      <div className="space-y-2">
        <YesNo
          id="employer"
          label={`Another employer before this one, in ${year}?`}
          about="That pay counts for the tax of the whole year."
          value={employer}
          onChange={setEmployer}
        />
        {employer === 'YES' && (
          <Boxes id="other" about="From their BIR Form 2316." value={other} onChange={setOther}>
            <Box id="other-months" label="Months paid there" value={months} onChange={setMonths} />
          </Boxes>
        )}
      </div>
      {day && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">
            In {year}, before {fullDay(day)}, at this place
          </legend>
          {old && <p className="text-sm text-amber-700 dark:text-amber-400">This was typed for before {fullDay(old.day)}. The first payday with tax changed, so type it again.</p>}
          <Boxes id="before" about="From before Tap1k worked out the tax. Leave out 13th month payments that are locked here." value={before} onChange={setBefore} />
        </fieldset>
      )}
      {problem && <p className="text-sm text-destructive">{problem}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Close
        </Button>
        <Button type="submit" disabled={!!problem || save.isPending}>
          {save.isPending ? 'Saving...' : 'Save'}
        </Button>
      </DialogFooter>
    </form>
  )
}

type Answer = 'YES' | 'NO' | ''
const answerOf = (value: boolean | null | undefined): Answer => (value === true ? 'YES' : value === false ? 'NO' : '')

function YesNo(props: { id: string; label: string; about: string; value: Answer; onChange: (v: Answer) => void }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <Label htmlFor={props.id} className="block min-w-0 font-normal">
        <span className="block font-medium">{props.label}</span>
        <span className="text-sm text-muted-foreground">{props.about}</span>
      </Label>
      <Select value={props.value} onValueChange={(v) => props.onChange(v as Answer)}>
        <SelectTrigger id={props.id} className="w-28 shrink-0">
          <SelectValue placeholder="Pick" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="YES">Yes</SelectItem>
          <SelectItem value="NO">No</SelectItem>
        </SelectContent>
      </Select>
    </div>
  )
}

const Box = (props: { id: string; label: string; value: string; onChange: (v: string) => void }) => (
  <div className="flex flex-col justify-end">
    <Label htmlFor={props.id} className="mb-1 text-xs">
      {props.label}
    </Label>
    <Input id={props.id} inputMode="decimal" autoComplete="off" value={props.value} onChange={(e) => props.onChange(e.target.value)} />
  </div>
)

function Boxes(props: { id: string; about: string; value: Amounts; onChange: (v: Amounts) => void; children?: React.ReactNode }) {
  const { id, value, onChange } = props
  return (
    <div className="space-y-2 border-l-2 pl-3">
      <p className="text-sm text-muted-foreground">{props.about}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Box id={`${id}-taxable`} label="Taxed pay, without bonuses" value={value.taxable} onChange={(taxable) => onChange({ ...value, taxable })} />
        <Box id={`${id}-withheld`} label="Tax taken" value={value.withheld} onChange={(withheld) => onChange({ ...value, withheld })} />
        <Box id={`${id}-benefits`} label="13th month and bonuses" value={value.benefits} onChange={(benefits) => onChange({ ...value, benefits })} />
        {props.children}
      </div>
    </div>
  )
}
