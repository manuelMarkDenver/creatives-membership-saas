'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { officialRatesApi, type BenefitRates, type Rate, type RateNumbers } from '@/lib/api/official-rates'
import { useComparison, useRateAction } from '@/lib/hooks/use-official-rates'
import { cn } from '@/lib/utils'
import { FIELDS, money, monthName, monthsOf, readNumber, writeNumber } from './format'

const LINK = 'font-semibold text-accent-foreground underline'

function MonthPick(props: { id: string; label: string; value: string; months: string[]; onChange: (m: string) => void }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={props.id}>{props.label}</Label>
      <Select value={props.value} onValueChange={props.onChange}>
        <SelectTrigger id={props.id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="max-h-72">
          {props.months.map((m) => (
            <SelectItem key={m} value={m}>
              {monthName(m)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function Tick(props: { id: string; checked: boolean; onChange: (on: boolean) => void; children: React.ReactNode }) {
  return (
    <Label htmlFor={props.id} className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 font-normal leading-snug">
      <Checkbox id={props.id} checked={props.checked} onCheckedChange={(on) => props.onChange(on === true)} />
      <span>{props.children}</span>
    </Label>
  )
}

/** Nothing changed: the same rates count for longer. */
export function StillValidDialog({ benefit, rate, today, onClose }: { benefit: BenefitRates; rate: Rate; today: string; onClose: () => void }) {
  const year = Number(today.slice(0, 4))
  const months = monthsOf(year, year + 1).filter((m) => m >= rate.through)
  const [through, setThrough] = useState(months.at(-1) ?? rate.through)
  const [compared, setCompared] = useState(false)
  const save = useRateAction(() => officialRatesApi.stillValid(benefit.key, rate.id, through), 'Saved', onClose)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{benefit.name}: nothing changed</DialogTitle>
          <DialogDescription>The rates of {rate.issuance} go on for every place.</DialogDescription>
        </DialogHeader>
        <dl className="text-sm">
          {rate.lines.map((l) => (
            <div key={l.name} className="flex justify-between gap-4 border-b py-1.5 last:border-0">
              <dt className="text-muted-foreground">{l.name}</dt>
              <dd className="text-right font-semibold">{l.value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm">
          <a href={benefit.page.link} target="_blank" rel="noopener noreferrer" className={LINK}>
            Open the official page
          </a>{' '}
          and look for a newer circular.
        </p>
        <MonthPick id="through" label="Still valid through" value={through} months={months} onChange={setThrough} />
        <Tick id="compared" checked={compared} onChange={setCompared}>
          I looked, and these are still the official rates through {monthName(through)}.
        </Tick>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!compared || save.isPending} onClick={() => save.mutate(undefined)}>
            {save.isPending ? 'Saving...' : 'Confirm'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** New rates, or a draft again. It starts from the rates that count now, so only what changed has to be typed. */
export function DraftDialog({ benefit, draft, today, onClose }: { benefit: BenefitRates; draft?: Rate; today: string; onClose: () => void }) {
  const year = Number(today.slice(0, 4))
  const base = draft ?? benefit.upcoming.at(-1) ?? benefit.current ?? benefit.past.at(-1)
  const fields = FIELDS[benefit.key]
  const [from, setFrom] = useState(draft?.from ?? `${year + 1}-01`)
  const [through, setThrough] = useState(draft?.through ?? `${year + 1}-12`)
  const [issuance, setIssuance] = useState(draft?.issuance ?? '')
  const [source, setSource] = useState(draft?.source ?? '')
  const [typed, setTyped] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, writeNumber(base?.numbers[f.key])])),
  )
  const read = Object.fromEntries(fields.map((f) => [f.key, readNumber(typed[f.key])]))
  const isWrong = (key: string, optional?: boolean) => read[key] === undefined || (read[key] === null && !optional)
  const ready = fields.every((f) => !isWrong(f.key, f.optional)) && issuance.trim().length > 2 && source.trim().startsWith('https://') && from <= through
  const save = useRateAction(
    () => officialRatesApi.saveDraft({ benefit: benefit.key, from, through, issuance, source, numbers: read as RateNumbers }, draft?.id),
    'Saved as a draft',
    onClose,
  )
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready) save.mutate(undefined)
          }}
        >
          <DialogHeader>
            <DialogTitle>{draft ? `${benefit.name} draft` : `New ${benefit.name} rates`}</DialogTitle>
            <DialogDescription>Saved as a draft. No place uses it until you compare and confirm it.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <MonthPick id="from" label="First month" value={from} months={monthsOf(year - 1, year + 1)} onChange={setFrom} />
            <MonthPick id="last" label="Checked through" value={through} months={monthsOf(year - 1, year + 1)} onChange={setThrough} />
          </div>
          {from > through && <p className="text-sm text-destructive">The last month must not be before the first.</p>}
          <div className="space-y-1.5">
            <Label htmlFor="issuance">Circular</Label>
            <Input id="issuance" value={issuance} maxLength={200} onChange={(e) => setIssuance(e.target.value)} placeholder={`${benefit.name} Circular ${year}-000`} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="source">Link to it</Label>
            <Input id="source" type="url" value={source} onChange={(e) => setSource(e.target.value)} placeholder="https://" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            {fields.map((f) => (
              <div key={f.key} className="flex flex-col justify-end gap-1.5">
                <Label htmlFor={f.key} className="leading-snug">
                  {f.label} {f.unit === 'percent' ? '(%)' : '(₱)'}
                </Label>
                <Input
                  id={f.key}
                  inputMode="decimal"
                  autoComplete="off"
                  value={typed[f.key]}
                  placeholder={f.optional ? 'None' : undefined}
                  aria-invalid={isWrong(f.key, f.optional)}
                  onChange={(e) => setTyped((t) => ({ ...t, [f.key]: e.target.value }))}
                />
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || save.isPending}>
              {save.isPending ? 'Saving...' : 'Save draft'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Old and new side by side. What is confirmed is exactly what was on the screen. */
export function CompareDialog({ benefit, draft, onClose }: { benefit: BenefitRates; draft: Rate; onClose: () => void }) {
  const { data, isError } = useComparison(draft.id)
  const [compared, setCompared] = useState(false)
  const confirm = useRateAction((seen: string) => officialRatesApi.confirm(draft.id, seen), 'Confirmed. Every place uses it now.', onClose)
  const cell = 'px-1 py-1.5 sm:px-2 text-right tabular-nums'
  return (
    <Dialog open onOpenChange={(open) => !open && !confirm.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {benefit.name} from {monthName(draft.from)}
          </DialogTitle>
          <DialogDescription>
            Compare it with{' '}
            <a href={draft.source} target="_blank" rel="noopener noreferrer" className={LINK}>
              {draft.issuance}
            </a>
            . Checked through {monthName(draft.through)}.
          </DialogDescription>
        </DialogHeader>
        {isError ? (
          <p className="text-destructive">Could not load this. Close it and try again.</p>
        ) : !data ? (
          <p className="text-muted-foreground">Loading...</p>
        ) : (
          <>
            <div className="space-y-1 text-sm">
              <div className="grid grid-cols-[1fr_1fr_1fr] gap-2 px-2 font-semibold text-muted-foreground">
                <span className="sr-only">What</span>
                <span className="col-start-2">Now</span>
                <span>New</span>
              </div>
              {data.lines.map((l) => (
                <div key={l.name} className={cn('grid grid-cols-[1fr_1fr_1fr] gap-2 rounded-md px-2 py-1.5', l.changed && 'bg-accent text-accent-foreground')}>
                  <span>{l.name}</span>
                  <span className="break-words">{l.before ?? 'None'}</span>
                  <span className={cn('break-words', l.changed && 'font-bold')}>{l.after}</span>
                </div>
              ))}
            </div>
            <section className="min-w-0 overflow-x-auto">
              <h3 className="mb-1 font-semibold">For one month of this pay</h3>
              <table className="w-full text-xs sm:text-sm">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="px-1 py-1 sm:px-2 text-left font-semibold">Pay</th>
                    <th colSpan={2} className="px-1 py-1 sm:px-2 text-right font-semibold">Employee</th>
                    <th colSpan={2} className="px-1 py-1 sm:px-2 text-right font-semibold">Employer</th>
                  </tr>
                  <tr className="border-b text-xs">
                    <th />
                    {['Now', 'New', 'Now', 'New'].map((t, i) => (
                      <th key={i} className="px-1 pb-1 sm:px-2 text-right font-normal">{t}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.examples.map((e) => (
                    <tr key={e.payCentavos} className={cn('border-b last:border-0', e.big && 'bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100')}>
                      <th scope="row" className="px-1 py-1.5 sm:px-2 text-left font-semibold tabular-nums">
                        {money(e.payCentavos)}
                        {e.big && <span className="block text-xs font-normal">Big change</span>}
                      </th>
                      <td className={cell}>{e.before ? money(e.before.employeeCentavos) : '–'}</td>
                      <td className={cn(cell, 'font-bold')}>{money(e.after.employeeCentavos)}</td>
                      <td className={cell}>{e.before ? money(e.before.employerCentavos) : '–'}</td>
                      <td className={cn(cell, 'font-bold')}>{money(e.after.employerCentavos)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            {data.warnings.length > 0 && (
              <ul className="list-disc space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-3 pl-8 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
                {data.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
            {data.blocked ? (
              <p className="text-sm text-destructive">{data.blocked}</p>
            ) : (
              <Tick id="same-as-paper" checked={compared} onChange={setCompared}>
                I compared every number with the official paper. Once confirmed it can&apos;t be changed, only replaced by a new one.
              </Tick>
            )}
          </>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={confirm.isPending}>
            Not yet
          </Button>
          <Button disabled={!data || !!data.blocked || !compared || confirm.isPending} onClick={() => data && confirm.mutate(data.seen)}>
            {confirm.isPending ? 'Saving...' : 'Confirm for every place'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function AddressDialog({ benefit, onClose }: { benefit: BenefitRates; onClose: () => void }) {
  const [url, setUrl] = useState(benefit.page.url)
  const save = useRateAction(() => officialRatesApi.setPage(benefit.key, url.trim()), 'Saved', onClose)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            save.mutate(undefined)
          }}
        >
          <DialogHeader>
            <DialogTitle>{benefit.name} page to check</DialogTitle>
            <DialogDescription>
              The official list of circulars. Where the address has a year in it, type {'{year}'} instead.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="page-url">Address</Label>
            <Input id="page-url" value={url} maxLength={1000} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!url.trim().startsWith('https://') || url.trim() === benefit.page.url || save.isPending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
