'use client'

import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { PayBenefit, PayDirection, PayRule, PayTakes, staffPayApi } from '@/lib/api/staff-pay'
import { apiError } from '@/lib/hooks/use-staff'
import { manilaDay } from '@/lib/utils/manila-day'
import { cn } from '@/lib/utils'
import { toCentavos } from '../format'

export const TAKES: Record<PayTakes, string> = {
  LAST: 'With the last pay of the month',
  SPLIT: 'Spread over the pays of the month',
  EVERY: 'Every payday, by itself',
}

type Kind = 'TYPED' | PayRule['kind']
const KINDS: Record<Kind, string> = {
  FIXED: 'A fixed amount',
  PERCENT: 'A percentage of pay',
  BRACKETS: 'A table by pay',
  TYPED: 'I type it on payday',
}

interface Draft {
  kind: Kind
  employee: string
  employer: string
  floor: string
  cap: string
  rows: { payFrom: string; employee: string; employer: string }[]
}
const EMPTY: Draft = {
  kind: 'FIXED', employee: '', employer: '', floor: '', cap: '',
  rows: [{ payFrom: '0', employee: '', employer: '' }],
}

/** "2.5" → 250 hundredths of a percent. null = not a percentage. */
function toRate(text: string): number | null {
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text.trim())) return null
  const rate = Math.round(Number(text) * 100)
  return rate <= 10_000 ? rate : null
}

/** The rule in the form. null = typed on payday, undefined = something is missing or wrong. */
function ruleOf(d: Draft): PayRule | null | undefined {
  const orZero = (text: string, read: (t: string) => number | null) => (text.trim() ? read(text) : 0)
  if (d.kind === 'TYPED') return null
  if (d.kind === 'FIXED') {
    const employeeCentavos = toCentavos(d.employee)
    const employerCentavos = orZero(d.employer, toCentavos)
    if (employeeCentavos === null || employerCentavos === null) return undefined
    return { kind: 'FIXED', employeeCentavos, employerCentavos }
  }
  if (d.kind === 'PERCENT') {
    const employeeRate = toRate(d.employee)
    const employerRate = orZero(d.employer, toRate)
    const floorCentavos = toCentavos(d.floor)
    const capCentavos = toCentavos(d.cap)
    if (employeeRate === null || employerRate === null) return undefined
    if ((d.floor.trim() && floorCentavos === null) || (d.cap.trim() && capCentavos === null)) return undefined
    return { kind: 'PERCENT', employeeRate, employerRate, floorCentavos, capCentavos }
  }
  const brackets = []
  for (const r of d.rows) {
    const payFrom = toCentavos(r.payFrom)
    const employeeCentavos = toCentavos(r.employee)
    const employerCentavos = orZero(r.employer, toCentavos)
    if (payFrom === null || employeeCentavos === null || employerCentavos === null) return undefined
    brackets.push({ payFrom, employeeCentavos, employerCentavos })
  }
  return { kind: 'BRACKETS', brackets }
}

function Pick<T extends string>(props: { id: string; label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={props.id}>{props.label}</Label>
      <Select value={props.value} onValueChange={(v) => props.onChange(v as T)}>
        <SelectTrigger id={props.id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {props.options.map(([key, name]) => (
            <SelectItem key={key} value={key}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function RuleFields(props: { draft: Draft; direction: PayDirection; kinds: Kind[]; onChange: (d: Draft) => void }) {
  const { draft: d, onChange } = props
  const set = (part: Partial<Draft>) => onChange({ ...d, ...part })
  const employer = props.direction === 'TAKE'
  const unit = d.kind === 'FIXED' ? 'pesos' : '%'
  const field = (key: 'employee' | 'employer' | 'floor' | 'cap', label: string, placeholder = '') => (
    <div className="space-y-2">
      <Label htmlFor={`benefit-${key}`}>{label}</Label>
      <Input
        id={`benefit-${key}`}
        inputMode="decimal"
        autoComplete="off"
        placeholder={placeholder}
        value={d[key]}
        onChange={(e) => set({ [key]: e.target.value })}
      />
    </div>
  )
  const row = (i: number, part: Partial<Draft['rows'][number]>) =>
    set({ rows: d.rows.map((r, n) => (n === i ? { ...r, ...part } : r)) })
  const columns = cn('grid gap-2', employer ? 'grid-cols-[1fr_1fr_1fr_2.5rem]' : 'grid-cols-[1fr_1fr_2.5rem]')
  return (
    <>
      <Pick id="benefit-kind" label="Amount" value={d.kind} options={props.kinds.map((k) => [k, KINDS[k]])} onChange={(kind) => set({ kind })} />
      {(d.kind === 'FIXED' || d.kind === 'PERCENT') && (
        <div className="grid grid-cols-2 gap-4">
          {field('employee', d.kind === 'FIXED' ? 'Pesos' : 'Percent')}
          {employer && field('employer', `Employer adds (${unit})`, '0')}
          {d.kind === 'PERCENT' && field('floor', 'Lowest pay that counts', 'None')}
          {d.kind === 'PERCENT' && field('cap', 'Highest pay that counts', 'None')}
        </div>
      )}
      {d.kind === 'BRACKETS' && (
        <div className="space-y-2">
          <div className={cn(columns, 'text-xs font-medium')}>
            <span>Pay from</span>
            <span>Amount</span>
            {employer && <span>Employer adds</span>}
          </div>
          {d.rows.map((r, i) => (
            <div key={i} className={columns}>
              <Input aria-label={`Row ${i + 1}, pay from`} inputMode="decimal" value={r.payFrom} disabled={i === 0} onChange={(e) => row(i, { payFrom: e.target.value })} />
              <Input aria-label={`Row ${i + 1}, amount`} inputMode="decimal" value={r.employee} onChange={(e) => row(i, { employee: e.target.value })} />
              {employer && (
                <Input aria-label={`Row ${i + 1}, employer adds`} inputMode="decimal" placeholder="0" value={r.employer} onChange={(e) => row(i, { employer: e.target.value })} />
              )}
              {i > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="w-10 text-muted-foreground"
                  aria-label={`Remove row ${i + 1}`}
                  onClick={() => set({ rows: d.rows.filter((_, n) => n !== i) })}
                >
                  <Trash2 />
                </Button>
              )}
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => set({ rows: [...d.rows, { payFrom: '', employee: '', employer: '' }] })}
          >
            <Plus />
            Add a row
          </Button>
        </div>
      )}
    </>
  )
}

const StartsIn = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <div className="space-y-2">
    <Label htmlFor="benefit-starts">First month</Label>
    <Input id="benefit-starts" type="month" placeholder="2026-12" value={value} onChange={(e) => onChange(e.target.value)} required />
  </div>
)
const isMonth = (text: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(text)

function FormDialog(props: {
  title: string
  about: string
  label: string
  ready: boolean
  busy: boolean
  onSave: () => void
  onClose: () => void
  children: React.ReactNode
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>{props.about}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (props.ready) props.onSave()
          }}
        >
          {props.children}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={props.onClose}>
              Close
            </Button>
            <Button type="submit" disabled={!props.ready || props.busy}>
              {props.busy ? 'Saving...' : props.label}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

interface Done {
  onSaved: (list: PayBenefit[]) => void
  onClose: () => void
}

function useSave(save: () => Promise<PayBenefit[]>, said: string, { onSaved, onClose }: Done) {
  return useMutation({
    mutationFn: save,
    onSuccess: (list) => {
      toast.success(said)
      onSaved(list)
      onClose()
    },
    onError: (e) => toast.error(apiError(e, 'Could not save')),
  })
}

/** Something the place adds under its own name. */
export function BenefitDialog(props: Done) {
  const [name, setName] = useState('')
  const [direction, setDirection] = useState<PayDirection>('TAKE')
  const [takes, setTakes] = useState<PayTakes>('LAST')
  const [forEveryone, setForEveryone] = useState(true)
  const [draft, setDraft] = useState(EMPTY)
  const [startsIn, setStartsIn] = useState(manilaDay().slice(0, 7))
  const rule = ruleOf(draft)
  const body = { name: name.trim(), direction, takes, forEveryone, countsAsPay: direction === 'ADD', ...(rule && { rule, startsIn }) }
  const save = useSave(() => staffPayApi.addBenefit(body), `${body.name} added`, props)
  return (
    <FormDialog
      title="Add your own"
      about="For example a uniform, a cash advance or a transport allowance."
      label="Add"
      ready={!!body.name && rule !== undefined && (rule === null || isMonth(startsIn))}
      busy={save.isPending}
      onSave={() => save.mutate()}
      onClose={props.onClose}
    >
      <div className="space-y-2">
        <Label htmlFor="benefit-name">Name</Label>
        <Input id="benefit-name" value={name} maxLength={40} autoFocus onChange={(e) => setName(e.target.value)} />
      </div>
      <Pick
        id="benefit-direction"
        label="What it does"
        value={direction}
        options={[['TAKE', 'Takes from pay'], ['ADD', 'Adds to pay']]}
        onChange={setDirection}
      />
      <RuleFields draft={draft} direction={direction} kinds={['FIXED', 'PERCENT', 'BRACKETS', 'TYPED']} onChange={setDraft} />
      {draft.kind !== 'TYPED' && (
        <>
          <div className="space-y-2">
            <Pick id="benefit-takes" label="When" value={takes} options={Object.entries(TAKES) as [PayTakes, string][]} onChange={setTakes} />
            <p className="text-sm text-muted-foreground">
              {takes === 'EVERY' ? 'The amount is for one payday.' : 'The amount is for the whole month.'}
            </p>
          </div>
          <StartsIn value={startsIn} onChange={setStartsIn} />
        </>
      )}
      <div className="flex min-h-9 items-center justify-between gap-3">
        <Label htmlFor="benefit-everyone">For everyone</Label>
        <Switch id="benefit-everyone" checked={forEveryone} onCheckedChange={setForEveryone} />
      </div>
    </FormDialog>
  )
}

/** Another amount from a month on. The months before keep the old one. */
export function RuleDialog({ benefit, ...done }: Done & { benefit: PayBenefit }) {
  const [draft, setDraft] = useState(EMPTY)
  const [startsIn, setStartsIn] = useState(manilaDay().slice(0, 7))
  const rule = ruleOf(draft)
  const save = useSave(() => staffPayApi.setRule(benefit.id, startsIn, rule!), 'Amount saved', done)
  return (
    <FormDialog
      title={`Amount of ${benefit.name}`}
      about="It counts from its first month. Months before keep what they had."
      label="Save"
      ready={!!rule && isMonth(startsIn)}
      busy={save.isPending}
      onSave={() => save.mutate()}
      onClose={done.onClose}
    >
      <RuleFields draft={draft} direction={benefit.direction} kinds={['FIXED', 'PERCENT', 'BRACKETS']} onChange={setDraft} />
      <StartsIn value={startsIn} onChange={setStartsIn} />
    </FormDialog>
  )
}

export function RemoveDialog({ benefit, ...done }: Done & { benefit: PayBenefit }) {
  const save = useSave(() => staffPayApi.removeBenefit(benefit.id), `${benefit.name} deleted`, done)
  return (
    <FormDialog
      title={`Delete ${benefit.name}?`}
      about="Periods that are still open no longer have it. Locked periods keep it."
      label="Delete"
      ready
      busy={save.isPending}
      onSave={() => save.mutate()}
      onClose={done.onClose}
    >
      {null}
    </FormDialog>
  )
}
