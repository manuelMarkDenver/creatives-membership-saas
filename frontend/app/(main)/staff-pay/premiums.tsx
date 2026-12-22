'use client'

import { useId } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { PayLine, PayPeriodView, PossibleOvertime, PremiumItem, staffPayApi } from '@/lib/api/staff-pay'
import { apiError } from '@/lib/hooks/use-staff'
import { usePlaceConfig } from '@/lib/place-types'
import { manilaDate } from '@/lib/utils/manila-day'
import { cn } from '@/lib/utils'
import { AmountEditor, Amounts, HOW, Row, stamp } from './amount-editor'
import { count, daysText, duration, money, shortDay } from './format'

const LOOK = 'text-amber-700 dark:text-amber-400'
const hours = (minutes: number) => duration(minutes * 60)

/** Rest days and holidays go by the clock: hours after midnight are on the day they are really in. */
const daysOf = (i: PremiumItem) =>
  ['REST_DAY', 'SPECIAL_DAY', 'REGULAR_HOLIDAY'].includes(i.kind) && i.parts.length
    ? [...new Set(i.parts.map((p) => p.clockDate))].sort()
    : i.days

/** "Nov 17 to 19 · 6h 00m x 25%": what a line is about, here and on paper. */
export const aboutPremium = (i: PremiumItem) =>
  [daysText(daysOf(i)), [i.minutes > 0 && hours(i.minutes), i.percent !== null && `${i.percent}%`].filter(Boolean).join(' x ')]
    .filter(Boolean)
    .join(' · ')

/** As it goes into the pay: below zero when it is taken off. */
export const signed = (i: PremiumItem) => (i.direction === 'TAKE' ? -(i.centavos ?? 0) || 0 : (i.centavos ?? 0))

/** One line of overtime, holidays, leave or lateness. Typed and put back like a benefit. */
export function Premium(props: { view: PayPeriodView; person: PayLine; item: PremiumItem; onSaved?: () => void }) {
  const { view, person, item, onSaved } = props
  const { typed, calculatedCentavos: calculated } = item
  const now: Amounts = { employee: item.centavos, employer: null, typed: typed && { employee: true, employer: false, ...typed } }
  const about = aboutPremium(item)
  // Two lines can have the same name, with other percentages or days
  const fullName = `${item.name}${item.percent === null ? '' : ` ${item.percent}%`}, ${daysText(item.days)}`
  return (
    <Row name={item.name} amount={item.missing ? 'Type it' : money(signed(item))}>
      {about && <p className={HOW}>{about}</p>}
      {item.missing && (
        <p className={cn('mt-0.5 text-sm', LOOK)}>
          <span className="font-semibold">To type.</span> {item.note}
        </p>
      )}
      {typed && calculated !== null && <p className={HOW}>Calculated: {money(calculated)}</p>}
      {!item.missing && item.how.length > 0 && (
        <details>
          <summary className="flex min-h-9 w-fit cursor-pointer items-center text-sm font-semibold text-muted-foreground" aria-label={`How: ${fullName}`}>
            How
          </summary>
          <ul className="space-y-1 pb-1 text-sm text-muted-foreground">
            {item.parts.length > 0
              ? item.parts.map((p, i) => (
                  <li key={i}>
                    <span className="font-medium text-foreground">
                      {shortDay(p.date)}
                      {p.centavos !== null && `: ${money(p.centavos)}`}
                    </span>
                    <span className="block">{p.how}</span>
                  </li>
                ))
              : item.how.map((h) => <li key={h}>{h}</li>)}
          </ul>
        </details>
      )}
      {onSaved && item.canType && (
        <div className="mt-1">
          <AmountEditor
            key={stamp(now)}
            view={view}
            person={person}
            what={item.key}
            name={fullName}
            now={now}
            withEmployer={false}
            mustType={item.missing}
            resetText={calculated === null ? 'Remove the typed amount' : 'Go back to the calculated amount'}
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

/** Time past the schedule. It counts when it is ticked, or by itself where the place wants that. */
export function OvertimeList({ person, onSaved }: { person: PayLine; onSaved?: () => unknown }) {
  const { overtime = [], memberId, name } = person
  const tick = useMutation({
    mutationFn: ({ date, ticked }: { date: string; ticked: boolean }) => staffPayApi.tickOvertime({ memberId, date, ticked }),
    onError: (e) => toast.error(apiError(e, 'Could not save')),
    // Waits for the new amounts, so the box doesn't jump back in between
    onSettled: () => onSaved?.(),
  })
  const { tenantId } = usePlaceConfig()
  const { data: settings } = useQuery({
    queryKey: ['staff-pay', tenantId, 'premiums'],
    queryFn: staffPayApi.premiums,
    enabled: !!onSaved && overtime.length > 0,
    staleTime: 0,
  })
  if (!overtime.length) return null
  // Old ticks stay when a place lets overtime count by itself. A locked period goes by what it has
  const byItself = (!!onSaved && !!settings?.overtimeByItself) || overtime.some((o) => o.counts && !o.ticked)
  return (
    <section aria-label={`Possible overtime of ${name}`} className="mb-1 mt-2 rounded-lg border bg-card p-3 text-sm">
      <h3 className="font-semibold">{byItself ? 'Overtime' : 'Possible overtime'}</h3>
      <p className="text-muted-foreground">
        {byItself ? 'It counts by itself here.' : onSaved ? 'Tick what counts. The rest is not paid as overtime.' : 'Only what was ticked counts.'}
      </p>
      <ul className="mt-1 divide-y">
        {overtime.map((o) => (
          <Overtime
            key={o.date}
            overtime={o}
            isChecked={tick.isPending && tick.variables.date === o.date ? tick.variables.ticked : o.counts}
            isBusy={tick.isPending}
            onTick={onSaved && !byItself ? (ticked) => tick.mutate({ date: o.date, ticked }) : undefined}
          />
        ))}
      </ul>
    </section>
  )
}

function Overtime(props: { overtime: PossibleOvertime; isChecked: boolean; isBusy: boolean; onTick?: (ticked: boolean) => void }) {
  const { overtime: o, onTick } = props
  const id = useId()
  const text = (
    <span className="min-w-0 flex-1">
      <span className="flex justify-between gap-3">
        <span>
          {shortDay(o.date)}, <span className="font-medium">{hours(o.minutes)}</span>
        </span>
        <span className="shrink-0 tabular-nums">
          {o.addsCentavos === null ? <span className={LOOK}>Amount not known</span> : `Adds ${money(o.addsCentavos)}`}
        </span>
      </span>
      {o.before && (
        <span className={cn('block', LOOK)}>
          The hours changed. It was {hours(o.before.minutes)} when {o.before.by} ticked it{onTick ? ': tick it again if it counts' : ''}.
        </span>
      )}
      {o.ticked && (
        <span className="block text-muted-foreground">
          Ticked by {o.ticked.by}, {manilaDate(o.ticked.at)}
        </span>
      )}
    </span>
  )
  return (
    <li>
      {onTick ? (
        <Label htmlFor={id} className="flex min-h-11 cursor-pointer items-center gap-3 py-1.5 font-normal leading-normal">
          <Checkbox id={id} checked={props.isChecked} disabled={props.isBusy} onCheckedChange={(on) => onTick(on === true)} />
          {text}
        </Label>
      ) : (
        <div className="flex items-start gap-3 py-2">
          {text}
          <Badge variant={o.counts ? 'secondary' : 'outline'}>{o.counts ? 'Counts' : 'Not counted'}</Badge>
        </div>
      )}
    </li>
  )
}

/** On the person's own row, so nobody has to be opened to know. */
export function OvertimeHint({ person }: { person: PayLine }) {
  const open = (person.overtime ?? []).filter((o) => !o.counts)
  if (!open.length) return null
  return (
    <span className={cn('block text-xs font-medium', open.some((o) => o.before) ? LOOK : 'text-muted-foreground')}>
      {count(open.length, 'day')} of possible overtime
    </span>
  )
}
