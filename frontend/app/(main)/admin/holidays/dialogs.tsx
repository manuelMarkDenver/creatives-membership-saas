'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { dayText, KIND_WORDS } from '@/components/work-days/format'
import { holidaysApi, type Holiday, type HolidayDraft, type HolidayKind, type HolidayList, type HolidayYear } from '@/lib/api/work-days'
import { HOLIDAYS_KEY, useWorkDaysAction } from '@/lib/hooks/use-work-days'
import { cn } from '@/lib/utils'

const WARN = 'rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100'

/** A year's list as a draft. No place uses it until it is compared and confirmed. */
export function HolidayDraftDialog(props: { draft: HolidayDraft; id?: string; suggested: HolidayYear['suggested']; onClose: () => void }) {
  const { draft, id, suggested, onClose } = props
  const [days, setDays] = useState<(Holiday & { key: number })[]>(() => draft.days.map((d, key) => ({ ...d, key })))
  const [issuance, setIssuance] = useState(draft.issuance)
  const [source, setSource] = useState(draft.source)
  const set = (key: number, patch: Partial<Holiday>) => setDays((all) => all.map((d) => (d.key === key ? { ...d, ...patch } : d)))
  const ready =
    days.length > 0 && days.every((d) => d.name.trim() && d.date.startsWith(`${draft.year}-`)) && issuance.trim().length > 2 && source.trim().startsWith('https://')
  const save = useWorkDaysAction(
    () =>
      holidaysApi.saveDraft(
        { year: draft.year, issuance: issuance.trim(), source: source.trim(), days: days.map(({ date, name, kind }) => ({ date, name: name.trim(), kind })) },
        id,
      ),
    'Saved as a draft',
    onClose,
  )
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready && !save.isPending) save.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>Holidays of {draft.year}</DialogTitle>
            <DialogDescription>Saved as a draft. No place uses it until you compare and confirm it.</DialogDescription>
          </DialogHeader>
          {!id && suggested && !suggested.isWhole && (
            <p className={WARN}>
              This starts with the days that are the same every year. Add the others from the proclamation, such as Holy Week,
              National Heroes Day and Eid.
            </p>
          )}
          {!id && !!suggested?.toCome.length && <p className={WARN}>Not announced yet: {suggested.toCome.join(', ')}. Add them when they are.</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="issuance">Proclamation</Label>
              <Input id="issuance" value={issuance} maxLength={200} placeholder="Proclamation No. 000" onChange={(e) => setIssuance(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="source">Link to it</Label>
              <Input id="source" type="url" value={source} placeholder="https://" onChange={(e) => setSource(e.target.value)} />
            </div>
          </div>
          <ul className="space-y-3 sm:space-y-2">
            {days.map((d) => (
              <li key={d.key} className="grid grid-cols-[1fr_auto] gap-2 max-sm:border-b max-sm:pb-3 sm:grid-cols-[9.5rem_1fr_12.5rem_auto]">
                <Input
                  type="date" aria-label="Day" min={`${draft.year}-01-01`} max={`${draft.year}-12-31`} value={d.date}
                  className="max-sm:col-span-2" onChange={(e) => set(d.key, { date: e.target.value })}
                />
                <Input aria-label="Name" value={d.name} maxLength={100} className="max-sm:col-span-2" onChange={(e) => set(d.key, { name: e.target.value })} />
                <Select value={d.kind} onValueChange={(kind) => set(d.key, { kind: kind as HolidayKind })}>
                  <SelectTrigger className="w-full" aria-label={`Kind of ${d.name || 'this day'}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(KIND_WORDS).map(([kind, words]) => (
                      <SelectItem key={kind} value={kind}>
                        {words}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button" size="icon" variant="ghost" aria-label={`Remove ${d.name || 'this day'}`}
                  onClick={() => setDays((all) => all.filter((x) => x.key !== d.key))}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
          <Button
            type="button" variant="outline"
            onClick={() => setDays((all) => [...all, { key: Math.max(-1, ...all.map((d) => d.key)) + 1, date: '', name: '', kind: 'SPECIAL' }])}
          >
            <Plus />
            Add a day
          </Button>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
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

/** What is confirmed is exactly what was on the screen. */
export function CompareHolidaysDialog({ list, onClose }: { list: HolidayList; onClose: () => void }) {
  const { data, isError } = useQuery({
    queryKey: [...HOLIDAYS_KEY, 'compare', list.id], queryFn: () => holidaysApi.compare(list.id), staleTime: 0, gcTime: 0,
  })
  const [compared, setCompared] = useState(false)
  const confirm = useWorkDaysAction((seen: string) => holidaysApi.confirm(list.id, seen), 'Confirmed. Every place uses it now.', onClose)
  const change = (r: { before: HolidayKind | null; after: HolidayKind | null }) =>
    !r.after ? 'Taken off' : !r.before ? 'New' : `Was: ${KIND_WORDS[r.before]}`
  return (
    <Dialog open onOpenChange={(open) => !open && !confirm.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Holidays of {list.year}</DialogTitle>
          <DialogDescription>
            Compare them with{' '}
            <a href={list.source} target="_blank" rel="noopener noreferrer" className="font-semibold text-accent-foreground underline">
              {list.issuance}
            </a>
            .
          </DialogDescription>
        </DialogHeader>
        {isError ? (
          <p className="text-destructive">Could not load this. Close it and try again.</p>
        ) : !data ? (
          <p className="text-muted-foreground">Loading...</p>
        ) : (
          <>
            <ul className="space-y-1 text-sm">
              {data.rows.map((r) => (
                <li key={`${r.date}${r.name}`} className={cn('rounded-md px-2 py-1.5', data.current && r.changed && 'bg-accent text-accent-foreground')}>
                  <span className={cn('font-semibold', !r.after && 'line-through')}>
                    {dayText(r.date)}, {r.name}
                  </span>
                  <span className="block">
                    {r.after && KIND_WORDS[r.after]}
                    {data.current && r.changed && <span className="font-semibold">{r.after && ' · '}{change(r)}</span>}
                  </span>
                </li>
              ))}
            </ul>
            {data.warnings.map((w) => (
              <p key={w} className={WARN}>{w}</p>
            ))}
            {data.blocked ? (
              <p className="text-sm text-destructive">{data.blocked}</p>
            ) : (
              <Label htmlFor="same-days" className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 font-normal leading-snug">
                <Checkbox id="same-days" checked={compared} onCheckedChange={(on) => setCompared(on === true)} />
                <span>I compared every day with the proclamation, and looked for days it is missing.</span>
              </Label>
            )}
          </>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={confirm.isPending} onClick={onClose}>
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
