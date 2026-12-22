'use client'

import { useId, useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient, type UseMutationResult } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { Pencil, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  staffPayApi,
  type PercentageKey,
  type PremiumChange,
  type PremiumRules,
  type PremiumSettings,
  type SalaryCovers,
} from '@/lib/api/staff-pay'
import { workDaysApi } from '@/lib/api/work-days'
import { apiError } from '@/lib/hooks/use-staff'
import { workDaysKey } from '@/lib/hooks/use-work-days'
import { manilaDate, manilaDay } from '@/lib/utils/manila-day'
import { toCentavos } from '../format'

type Rule = keyof PremiumRules
type Need = 'schedule' | 'holidays' | 'paidLeave' | 'workingDays'
type Save = UseMutationResult<PremiumSettings, unknown, PremiumChange>

const LOOK = 'text-sm text-amber-700 dark:text-amber-400'
const LINK = 'font-semibold underline'
/** 1250 = 12.5% */
const percent = (hundredths: number) => `${hundredths / 100}%`

/** `pct` gives the place's percentage as it is now: what is added, or with `whole` what is paid in all. */
const RULES: { rule: Rule; name: string; about: (pct: (key: PercentageKey, whole?: boolean) => string) => string; needs: Need[] }[] = [
  { rule: 'overtime', name: 'Overtime', about: () => 'Time past the schedule. You tick what counts on the Staff pay page.', needs: ['schedule', 'workingDays'] },
  { rule: 'night', name: 'Night pay', about: (pct) => `Adds ${pct('night')} for work from 10 PM to 6 AM.`, needs: ['workingDays'] },
  { rule: 'restDay', name: 'Work on a rest day', about: (pct) => `Paid at ${pct('restDay', true)}. Rest days are in the schedule.`, needs: ['schedule', 'workingDays'] },
  { rule: 'specialDay', name: 'Work on a special day', about: (pct) => `Paid at ${pct('specialDay', true)} on special non-working days.`, needs: ['holidays', 'workingDays'] },
  { rule: 'regularHoliday', name: 'Work on a regular holiday', about: (pct) => `Paid at ${pct('regularHoliday', true)}.`, needs: ['holidays', 'workingDays'] },
  { rule: 'holidayNotWorked', name: 'Regular holidays without work', about: (pct) => `Pays ${pct('holidayNotWorked')} of a day for staying home.`, needs: ['holidays', 'schedule', 'workingDays'] },
  { rule: 'paidLeave', name: 'Paid leave', about: () => 'Pays days of paid leave to people on hourly or daily pay. A salary has them already.', needs: ['schedule', 'paidLeave'] },
  { rule: 'late', name: 'Late and left early', about: () => 'Takes the missed time off daily and monthly pay. Hourly pay only has tapped time.', needs: ['schedule', 'workingDays'] },
  { rule: 'absent', name: 'Absent', about: () => 'Takes absent days and leave without pay off monthly pay.', needs: ['schedule', 'workingDays'] },
]

/** What overtime, holidays, leave and lateness do to pay. All off until the place switches it on. */
export function Premiums({ tenantId, readOnly }: { tenantId: string; readOnly: boolean }) {
  const queryClient = useQueryClient()
  const key = ['staff-pay', tenantId, 'premiums']
  const year = Number(manilaDay().slice(0, 4))
  const { data, error } = useQuery({ queryKey: key, queryFn: staffPayApi.premiums, staleTime: 0 })
  const schedules = useQuery({ queryKey: workDaysKey(tenantId, 'schedules'), queryFn: workDaysApi.schedules })
  const holidays = useQuery({ queryKey: workDaysKey(tenantId, 'holidays', year), queryFn: () => workDaysApi.holidays(year) })
  const leaveKinds = useQuery({ queryKey: workDaysKey(tenantId, 'leave-kinds'), queryFn: workDaysApi.leaveKinds })
  const save: Save = useMutation({
    mutationFn: staffPayApi.savePremiums,
    onSuccess: (now) => {
      queryClient.setQueryData(key, now)
      queryClient.invalidateQueries({ queryKey: ['staff-pay', tenantId, 'period'] })
    },
  })
  const change = (body: PremiumChange) => save.mutate(body, { onError: (e) => toast.error(apiError(e, 'Could not save')) })

  if (error) return <p className="text-destructive">{apiError(error, 'Could not load overtime, holidays and leave. Refresh the page to try again.')}</p>
  if (!data) return <p className="text-muted-foreground">Loading...</p>

  const pct = (k: PercentageKey, whole = false) => {
    const value = data.percentages[k] ?? data.official?.[k]
    return value === undefined ? 'the legal percentage' : percent(value + (whole ? 100_00 : 0))
  }
  const plan = (text: string, link: string) => (
    <>
      {text}{' '}
      <Link href="/settings/work-days" className={LINK}>
        {link}
      </Link>
    </>
  )
  // Only what is known to be missing: nothing while it loads
  const missing: Record<Need, React.ReactNode> = {
    schedule: schedules.data && !schedules.data.usualId && !schedules.data.schedules.some((s) => s.people > 0) &&
      plan('Nobody has a work schedule yet.', 'Set one'),
    holidays: holidays.data && !holidays.data.isConfirmed &&
      plan(`Tap1k has not confirmed the holidays of ${year} yet. Until then only days you added count.`, 'See holidays'),
    paidLeave: leaveKinds.data && !leaveKinds.data.kinds.some((k) => k.paid && !k.archived) &&
      plan('There is no kind of paid leave yet.', 'Add one'),
    workingDays: data.daysPerYear === null && (
      <>
        Monthly pay needs the working days per year.{' '}
        <a href="#working-days" className={LINK}>
          Pick them
        </a>
      </>
    ),
  }
  const disabled = readOnly || save.isPending
  return (
    <section aria-label="Overtime, holidays and leave" className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">Overtime, holidays and leave</h2>
        <p className="text-sm text-muted-foreground">
          Switch on what your place uses. It counts for every period that isn&apos;t locked. The law leaves out some small shops
          and some jobs, so ask someone who knows payroll.
        </p>
      </div>
      <ul className="divide-y rounded-xl border bg-card">
        {RULES.map(({ rule, name, about, needs }) => {
          const on = data.rules[rule]
          return (
            <li key={rule} className="px-4 py-3">
              <Toggle id={`rule-${rule}`} name={name} about={about(pct)} on={on} disabled={disabled} onChange={(v) => change({ rules: { [rule]: v } })} />
              {on && needs.map((n) => missing[n] && <p key={n} className={`mt-1 ${LOOK}`}>{missing[n]}</p>)}
              {on && rule === 'overtime' && (
                <div className="mt-2 border-l-2 pl-3">
                  <Toggle
                    id="by-itself" name="Overtime counts by itself" about="No ticking. Staying longer by accident is then paid too."
                    on={data.overtimeByItself} disabled={disabled} onChange={(v) => change({ overtimeByItself: v })}
                  />
                </div>
              )}
              {on && rule === 'holidayNotWorked' && (
                <div className="mt-2 border-l-2 pl-3">
                  <Toggle
                    id="day-before" name="Not after an absence" about="No holiday pay for anyone absent on the last working day before it."
                    on={data.needsDayBefore} disabled={disabled} onChange={(v) => change({ needsDayBefore: v })}
                  />
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <WorkingDays key={`${data.daysPerYear}${JSON.stringify(data.covers)}`} settings={data} readOnly={readOnly} save={save} />
      <Percentages settings={data} readOnly={readOnly} save={save} />
      {data.changed && (
        <p className="text-sm text-muted-foreground">
          Last changed by {data.changed.by}, {manilaDate(data.changed.at)}
        </p>
      )}
    </section>
  )
}

function Toggle(props: { id: string; name: string; about: string; on: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-4">
      <Label htmlFor={props.id} className="block min-w-0 flex-1 leading-normal">
        {props.name}
        <span id={`${props.id}-about`} className="block text-sm font-normal text-muted-foreground">
          {props.about}
        </span>
      </Label>
      <Switch id={props.id} aria-describedby={`${props.id}-about`} checked={props.on} disabled={props.disabled} onCheckedChange={props.onChange} />
    </div>
  )
}

const NONE = 'none'
const OWN = 'own'
const COVERS: [keyof SalaryCovers, string][] = [
  ['restDays', 'Rest days'],
  ['specialDays', 'Special days without work'],
  ['regularHolidays', 'Regular holidays without work'],
]
const NOT_SAID: SalaryCovers = { restDays: null, specialDays: null, regularHolidays: null }

/** Gets a day's pay from a monthly salary. Nothing is picked for the place. */
function WorkingDays({ settings, readOnly, save }: { settings: PremiumSettings; readOnly: boolean; save: Save }) {
  const { daysPerYear, workingDays } = settings
  const listed = workingDays.find((w) => w.days === daysPerYear)
  const [pick, setPick] = useState(daysPerYear === null ? NONE : listed ? String(daysPerYear) : OWN)
  const [number, setNumber] = useState(listed || daysPerYear === null ? '' : String(daysPerYear))
  const [covers, setCovers] = useState<SalaryCovers>(settings.covers ?? NOT_SAID)
  const [error, setError] = useState('')
  const send = (body: PremiumChange) => {
    setError('')
    save.mutate(body, { onSuccess: () => toast.success('Saved'), onError: (e) => setError(apiError(e, 'Could not save')) })
  }
  const isSaid = COVERS.every(([k]) => covers[k] !== null)
  const isNumber = /^\d{3}(\.\d{1,2})?$/.test(number.trim())
  const isSame = Number(number) === daysPerYear && JSON.stringify(covers) === JSON.stringify(settings.covers)
  const disabled = readOnly || save.isPending
  const about = workingDays.find((w) => String(w.days) === pick)?.meaning
  return (
    <div id="working-days" className="scroll-mt-24 space-y-3 rounded-xl border bg-card p-4">
      <div>
        <Label htmlFor="days-per-year" className="font-semibold">
          Working days per year
        </Label>
        <p className="text-sm text-muted-foreground">Only for monthly pay. A day is the salary x 12 / these days.</p>
      </div>
      <Select
        value={pick}
        disabled={disabled}
        onValueChange={(v) => {
          setPick(v)
          if (v !== OWN) send({ daysPerYear: v === NONE ? null : Number(v) })
        }}
      >
        <SelectTrigger id="days-per-year" className="w-full sm:w-64">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>Not picked yet</SelectItem>
          {workingDays.map((w) => (
            <SelectItem key={w.days} value={String(w.days)}>
              {w.days} days
            </SelectItem>
          ))}
          <SelectItem value={OWN}>Our own number</SelectItem>
        </SelectContent>
      </Select>
      {about && <p className="text-sm text-muted-foreground">{about}.</p>}
      {pick === OWN && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (isNumber && isSaid && !isSame) send({ daysPerYear: Number(number), covers })
          }}
        >
          <div className="max-w-40 space-y-1.5">
            <Label htmlFor="own-days">Days per year</Label>
            <Input id="own-days" inputMode="decimal" autoComplete="off" value={number} disabled={readOnly} onChange={(e) => setNumber(e.target.value)} />
          </div>
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">Does the salary pay for these days?</legend>
            {COVERS.map(([k, name]) => (
              <div key={k} role="group" aria-label={name} className="flex flex-wrap items-center justify-between gap-2 sm:max-w-md">
                <span className="text-sm">{name}</span>
                <span className="flex gap-2">
                  {[true, false].map((v) => (
                    <Button
                      key={String(v)} type="button" size="sm" className="w-14" disabled={readOnly}
                      variant={covers[k] === v ? 'default' : 'outline'} aria-pressed={covers[k] === v}
                      onClick={() => setCovers((c) => ({ ...c, [k]: v }))}
                    >
                      {v ? 'Yes' : 'No'}
                    </Button>
                  ))}
                </span>
              </div>
            ))}
          </fieldset>
          {!isSaid && <p className={LOOK}>Answer all three. They decide what working on such a day adds.</p>}
          {!readOnly && (
            <Button type="submit" disabled={!isNumber || !isSaid || isSame || save.isPending}>
              Confirm
            </Button>
          )}
        </form>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  )
}

const PERCENTAGES: [PercentageKey, string][] = [
  ['overtime', 'Overtime on an ordinary day'],
  ['overtimeOnRestOrHoliday', 'Overtime on a rest day, special day or holiday, on top of that day’s rate'],
  ['night', 'Night, 10 PM to 6 AM'],
  ['restDay', 'Rest day'],
  ['specialDay', 'Special day'],
  ['specialRestDay', 'Special day on a rest day'],
  ['twoSpecialDays', 'Two special days on one day'],
  ['twoSpecialRestDay', 'Two special days on a rest day'],
  ['regularHoliday', 'Regular holiday'],
  ['twoRegularHolidays', 'Two regular holidays on one day'],
  ['regularHolidayRestDay', 'Regular holiday on a rest day, on top of the holiday rate'],
  ['holidayNotWorked', 'Regular holiday without work, of a day’s pay'],
]

function Percentages({ settings, readOnly, save }: { settings: PremiumSettings; readOnly: boolean; save: Save }) {
  const { official, percentages } = settings
  const own = Object.keys(percentages).length
  return (
    <details className="rounded-xl border bg-card px-4 py-1">
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">
        {readOnly ? 'Percentages' : 'Change percentages'}
        {own > 0 && <span className="ml-1 font-normal text-muted-foreground">({own} of your own)</span>}
      </summary>
      {official ? (
        <>
          <p className="pb-2 text-sm text-muted-foreground">
            What is added to normal pay: 25% means 125% in all. These are the ones by law. Yours can be higher, never lower.
          </p>
          <ul className="divide-y">
            {PERCENTAGES.map(([k, name]) => (
              <Percentage key={`${k}${percentages[k]}`} name={name} value={percentages[k]} official={official[k]} id={k} readOnly={readOnly} save={save} />
            ))}
          </ul>
        </>
      ) : (
        <p className={`pb-3 ${LOOK}`}>The percentages by law are not checked for this year yet, so you type the amounts.</p>
      )}
    </details>
  )
}

/** Typed like an amount: Confirm saves it, the round arrow goes back to the one by law. */
function Percentage(props: { id: PercentageKey; name: string; value: number | undefined; official: number; readOnly: boolean; save: Save }) {
  const { id: key, name, value, official, save } = props
  const id = useId()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(String((value ?? official) / 100))
  const [error, setError] = useState('')
  const typed = toCentavos(text) // both have two decimals
  const send = (next: number | null) => {
    setError('')
    save.mutate({ percentages: { [key]: next } }, { onSuccess: () => toast.success('Saved'), onError: (e) => setError(apiError(e, 'Could not save')) })
  }
  return (
    <li className="py-2">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 text-sm">
          {name}
          <span className="block text-muted-foreground">By law {percent(official)}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1">
          <span className="font-semibold tabular-nums">{percent(value ?? official)}</span>
          {!props.readOnly && value !== undefined && (
            <Button
              type="button" variant="ghost" size="icon" disabled={save.isPending} title="Go back to the one by law"
              aria-label={`Go back to the one by law: ${name}`} onClick={() => send(null)}
            >
              <RotateCcw />
            </Button>
          )}
          {!props.readOnly && !open && (
            <Button type="button" variant="ghost" size="icon" title="Change" aria-label={`Change ${name}`} onClick={() => setOpen(true)}>
              <Pencil />
            </Button>
          )}
        </span>
      </div>
      {open && (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (typed !== null) send(typed === official ? null : typed)
          }}
        >
          <div className="w-28">
            <Label htmlFor={id} className="mb-1 text-xs">
              Percent
            </Label>
            <Input id={id} inputMode="decimal" autoComplete="off" value={text} aria-invalid={typed === null || !!error} onChange={(e) => setText(e.target.value)} />
          </div>
          <Button type="submit" disabled={typed === null || typed === (value ?? official) || save.isPending} aria-label={`Confirm ${name}`}>
            Confirm
          </Button>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          {error && <p role="alert" className="w-full text-sm text-destructive">{error}</p>}
        </form>
      )}
    </li>
  )
}
