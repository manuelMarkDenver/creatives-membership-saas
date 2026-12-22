'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { ExternalLink, Plus, Trash2 } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { PayBenefit, PayTakes, staffPayApi } from '@/lib/api/staff-pay'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { apiError } from '@/lib/hooks/use-staff'
import { usePlaceConfig } from '@/lib/place-types'
import { canUsePay } from '@/lib/pay-access'
import { ScheduleDialog, SCHEDULES } from '../dialogs'
import { count, fullDay, monthText } from '../format'
import { BenefitDialog, RemoveDialog, RuleDialog, TAKES } from './benefit-dialogs'
import { Premiums } from './premiums'
import { Tax, TaxKind } from './tax'

export default function StaffPaySettingsPage() {
  const { data: profile } = useProfile()
  const { tenantId, config, isLoaded } = usePlaceConfig()
  if (!profile) return <p className="text-muted-foreground">Loading...</p>
  if (!canUsePay(profile))
    return <p className="text-muted-foreground">Your login can&apos;t open staff pay. The owner can let you in.</p>
  if (!tenantId) return <p className="text-muted-foreground">Pick a place first.</p>
  if (!isLoaded || !config.features.staffPay) return <p className="text-muted-foreground">Loading...</p>
  return <Settings key={tenantId} tenantId={tenantId} readOnly={(profile.role as string) === 'SUPER_ADMIN'} />
}

function Settings({ tenantId, readOnly }: { tenantId: string; readOnly: boolean }) {
  const queryClient = useQueryClient()
  const key = ['staff-pay', tenantId, 'benefits']
  const overview = useQuery({ queryKey: ['staff-pay', tenantId, 'overview'], queryFn: staffPayApi.overview, staleTime: 0 })
  const benefits = useQuery({ queryKey: key, queryFn: staffPayApi.benefits, staleTime: 0 })
  const [open, setOpen] = useState<'schedule' | 'benefit' | null>(null)
  const saved = (list: PayBenefit[]) => {
    queryClient.setQueryData(key, list)
    queryClient.invalidateQueries({ queryKey: ['staff-pay', tenantId, 'period'] })
  }
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['staff-pay', tenantId] })
  const error = overview.error ?? benefits.error
  if (error)
    return <p className="text-destructive">{apiError(error, 'Could not load the settings. Refresh the page to try again.')}</p>
  return (
    <div className="max-w-3xl space-y-8">
      <PageHeader title="Staff pay settings" back={{ name: 'Staff pay', href: '/staff-pay' }} />
      <section aria-label="Pay period" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
        <div className="min-w-0">
          <h2 className="font-semibold">Pay period</h2>
          <p className="text-sm text-muted-foreground">{overview.data ? SCHEDULES[overview.data.schedule] : 'Loading...'}</p>
        </div>
        <Button variant="outline" disabled={!overview.data} aria-label="Change the pay period" onClick={() => setOpen('schedule')}>
          Change
        </Button>
      </section>
      {readOnly && (
        <p className="text-sm text-muted-foreground">
          The place decides what it uses, so you can only look at the rest. View it as its owner to help.
        </p>
      )}
      <Premiums tenantId={tenantId} readOnly={readOnly} />
      {overview.data && <ThirteenthSwitch isOn={overview.data.thirteenthMonth} readOnly={readOnly} onSaved={refresh} />}
      {overview.data && <Tax tenantId={tenantId} isOn={overview.data.withholdingTax} readOnly={readOnly} onSaved={refresh} />}
      <section id="benefits" aria-label="Benefits and deductions" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">Benefits and deductions</h2>
            <p className="text-sm text-muted-foreground">
              Turn on what your place uses, or add your own. Any amount can still be changed for one person before you lock
              a period.
            </p>
          </div>
          {!readOnly && (
            <Button onClick={() => setOpen('benefit')}>
              <Plus />
              Add your own
            </Button>
          )}
        </div>
        {!benefits.data ? (
          <p className="text-muted-foreground">Loading...</p>
        ) : (
          <ul className="space-y-3">
            {benefits.data.map((b) => (
              <BenefitCard
                key={b.official ?? b.id}
                tenantId={tenantId}
                benefit={b}
                readOnly={readOnly}
                hasThirteenth={!!overview.data?.thirteenthMonth}
                hasTax={!!overview.data?.withholdingTax}
                onSaved={saved}
                onPeople={refresh}
              />
            ))}
          </ul>
        )}
      </section>
      {open === 'schedule' && overview.data && (
        <ScheduleDialog overview={overview.data} onSaved={refresh} onClose={() => setOpen(null)} />
      )}
      {open === 'benefit' && <BenefitDialog onSaved={saved} onClose={() => setOpen(null)} />}
    </div>
  )
}

function ThirteenthSwitch({ isOn, readOnly, onSaved }: { isOn: boolean; readOnly: boolean; onSaved: () => void }) {
  const save = useMutation({
    mutationFn: staffPayApi.switchThirteenth,
    onError: (e) => toast.error(apiError(e, 'Could not save')),
    onSettled: onSaved,
  })
  return (
    <section aria-label="13th month" className="rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <Label htmlFor="thirteenth" className="block min-w-0 font-normal">
          <span className="block font-semibold">13th month</span>
          <span className="text-sm text-muted-foreground">
            A page with what everyone has earned of it this year. You decide when to pay it, whole or in parts.
          </span>
        </Label>
        <Switch id="thirteenth" checked={isOn} disabled={readOnly || save.isPending} onCheckedChange={(on) => save.mutate(on)} />
      </div>
      {isOn && (
        <Button variant="outline" size="sm" className="mt-3" asChild>
          <Link href="/staff-pay/13th-month">Open the 13th month</Link>
        </Button>
      )}
    </section>
  )
}

function BenefitCard(props: {
  tenantId: string
  benefit: PayBenefit
  readOnly: boolean
  hasThirteenth: boolean
  hasTax: boolean
  onSaved: (list: PayBenefit[]) => void
  onPeople: () => void
}) {
  const { benefit: b, readOnly, onSaved } = props
  const [open, setOpen] = useState<'rule' | 'remove' | null>(null)
  const change = useMutation({
    mutationFn: (save: () => Promise<PayBenefit[]>) => save(),
    onSuccess: onSaved,
    onError: (e) => toast.error(apiError(e, 'Could not save')),
  })
  const last = b.rules.at(-1)
  const id = b.official ?? b.id
  const disabled = readOnly || change.isPending
  return (
    <li className="rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex flex-wrap items-center gap-2 font-semibold">
            <span className="min-w-0 break-words">{b.name}</span>
            <Badge variant="outline">{b.direction === 'ADD' ? 'Adds to pay' : 'Taken from pay'}</Badge>
          </h3>
          {b.official && (
            <p className="mt-1 text-sm text-muted-foreground">
              {last
                ? `Official rates from ${monthText(last.from)}, confirmed until ${last.through ? monthText(last.through) : 'further notice'}. After that you type the amounts until new ones are confirmed.`
                : 'No confirmed rates yet. You type the amounts.'}{' '}
              {last?.checkedOn && `Checked ${fullDay(last.checkedOn)}. `}
              {last?.source && (
                <a
                  href={last.source}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-accent-foreground underline"
                >
                  {last.issuance ?? 'Official page'}
                  <ExternalLink className="h-3 w-3" aria-hidden />
                </a>
              )}
            </p>
          )}
        </div>
        {b.official ? (
          <Switch
            checked={b.isOn}
            disabled={disabled}
            aria-label={`Use ${b.name}`}
            onCheckedChange={(on) => change.mutate(() => staffPayApi.switchOfficial(b.official!, on))}
          />
        ) : (
          !readOnly && (
            <Button
              variant="ghost"
              size="icon"
              className="-mr-2 -mt-2 text-muted-foreground"
              aria-label={`Delete ${b.name}`}
              onClick={() => setOpen('remove')}
            >
              <Trash2 />
            </Button>
          )
        )}
      </div>
      {b.isOn && (
        <div className="mt-3 space-y-3 border-t pt-3">
          {!b.official && (
            <div className="space-y-1 text-sm">
              {!b.rules.length && <p className="text-muted-foreground">You type the amount on payday.</p>}
              {b.rules.map((r) => (
                <div key={r.from} className="flex items-center justify-between gap-2">
                  <span>
                    <span className="font-medium">{r.text}</span>{' '}
                    <span className="text-muted-foreground">
                      from {monthText(r.from)}
                      {r.through && ` to ${monthText(r.through)}`}
                    </span>
                  </span>
                  {!readOnly && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="-mr-2 text-muted-foreground"
                      aria-label={`Remove the amount from ${monthText(r.from)} of ${b.name}`}
                      disabled={disabled}
                      onClick={() => change.mutate(() => staffPayApi.removeRule(b.id, r.from))}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </div>
              ))}
              {!readOnly && (
                <Button variant="outline" size="sm" onClick={() => setOpen('rule')}>
                  {b.rules.length ? 'New amount from a month' : 'Work it out automatically'}
                </Button>
              )}
            </div>
          )}
          {(b.official || b.rules.length > 0) && (
            <div className="grid gap-1.5 sm:grid-cols-[8rem_1fr] sm:items-center">
              <Label htmlFor={`takes-${id}`}>When</Label>
              <Select
                value={b.takes}
                disabled={disabled}
                onValueChange={(v) => change.mutate(() => staffPayApi.changeBenefit(b.id, { takes: v as PayTakes }))}
              >
                <SelectTrigger id={`takes-${id}`} className="w-full" aria-label={`When, ${b.name}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(TAKES)
                    .filter(([key]) => !b.official || key !== 'EVERY')
                    .map(([key, name]) => (
                      <SelectItem key={key} value={key}>
                        {name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {b.direction === 'ADD' && (
            <Toggle
              id={`counts-${id}`}
              label="Counts as pay for SSS and Pag-IBIG"
              on={b.countsAsPay}
              disabled={disabled}
              onChange={(on) => change.mutate(() => staffPayApi.changeBenefit(b.id, { countsAsPay: on }))}
            />
          )}
          {b.direction === 'ADD' && props.hasTax && (
            <TaxKind benefit={b} disabled={disabled} onPick={(tax) => change.mutate(() => staffPayApi.changeBenefit(b.id, { tax }))} />
          )}
          {b.direction === 'ADD' && props.hasThirteenth && (
            <Toggle
              id={`basic-${id}`}
              label="Counts as basic pay for the 13th month"
              on={b.partOfBasic}
              disabled={disabled}
              onChange={(on) => change.mutate(() => staffPayApi.changeBenefit(b.id, { partOfBasic: on }))}
            />
          )}
          <Toggle
            id={`everyone-${id}`}
            label="For everyone"
            on={b.forEveryone}
            disabled={disabled}
            onChange={(on) => change.mutate(() => staffPayApi.changeBenefit(b.id, { forEveryone: on }))}
          />
          <People tenantId={props.tenantId} benefit={b} readOnly={readOnly} onSaved={props.onPeople} />
        </div>
      )}
      {open === 'rule' && <RuleDialog benefit={b} onSaved={onSaved} onClose={() => setOpen(null)} />}
      {open === 'remove' && <RemoveDialog benefit={b} onSaved={onSaved} onClose={() => setOpen(null)} />}
    </li>
  )
}

const Toggle = (props: { id: string; label: string; on: boolean; disabled: boolean; onChange: (on: boolean) => void }) => (
  <div className="flex min-h-9 items-center justify-between gap-3">
    <Label htmlFor={props.id} className="min-w-0 break-words">
      {props.label}
    </Label>
    <Switch id={props.id} checked={props.on} disabled={props.disabled} onCheckedChange={props.onChange} />
  </div>
)

/** On or off for one person, whatever "For everyone" says. */
function People(props: { tenantId: string; benefit: PayBenefit; readOnly: boolean; onSaved: () => void }) {
  const { benefit: b } = props
  const [open, setOpen] = useState(false)
  const people = useQuery({
    queryKey: ['staff-pay', props.tenantId, 'people'],
    queryFn: staffPayApi.people,
    enabled: open,
  })
  const save = useMutation({
    mutationFn: ({ memberId, on }: { memberId: string; on: boolean }) => staffPayApi.setBenefitPerson(b.id, memberId, on),
    onError: (e) => toast.error(apiError(e, 'Could not save')),
    onSettled: props.onSaved,
  })
  const others = count(b.people.filter((p) => p.on !== b.forEveryone).length, 'person', 'people')
  const differs = !others.startsWith('0 ')
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="flex min-h-9 cursor-pointer items-center text-sm font-semibold text-muted-foreground">
        {b.forEveryone && (differs ? `Switched off for ${others}` : 'Switch off for someone')}
        {!b.forEveryone && (differs ? `On for ${others}` : 'Pick who it is for')}
      </summary>
      {open && !people.data && (
        <p className="text-sm text-muted-foreground">{people.error ? 'Could not load the people.' : 'Loading...'}</p>
      )}
      <div className="divide-y">
        {people.data?.map((p) => (
          <Toggle
            key={p.memberId}
            id={`${b.id}-${p.memberId}`}
            label={p.employeeCode ? `${p.name} (${p.employeeCode})` : p.name}
            on={b.people.find((x) => x.memberId === p.memberId)?.on ?? b.forEveryone}
            disabled={props.readOnly || save.isPending}
            onChange={(on) => save.mutate({ memberId: p.memberId, on })}
          />
        ))}
      </div>
    </details>
  )
}
