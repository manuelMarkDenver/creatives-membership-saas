'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { dayText, KIND_WORDS } from '@/components/work-days/format'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { workDaysApi, type HolidayKind } from '@/lib/api/work-days'
import { apiError } from '@/lib/hooks/use-staff'
import { useWorkDaysAction, workDaysKey } from '@/lib/hooks/use-work-days'
import { manilaDay } from '@/lib/utils/manila-day'
import { cn } from '@/lib/utils'

/** The Philippine list as this place uses it. */
export function PlaceHolidayList({ tenantId, readOnly }: { tenantId: string; readOnly: boolean }) {
  const thisYear = Number(manilaDay().slice(0, 4))
  const [year, setYear] = useState(thisYear)
  const [adding, setAdding] = useState(false)
  const { data, error } = useQuery({ queryKey: workDaysKey(tenantId, 'holidays', year), queryFn: () => workDaysApi.holidays(year) })
  const change = useWorkDaysAction((run: () => Promise<unknown>) => run(), 'Saved')
  const mayChange = !!data?.canChange && !readOnly
  return (
    <section aria-label="Holidays" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Holidays</h2>
        <div className="flex flex-wrap gap-2">
          <div className="flex gap-2" role="group" aria-label="Year">
            {[thisYear - 1, thisYear, thisYear + 1].map((y) => (
              <Button key={y} variant={y === year ? 'secondary' : 'outline'} aria-pressed={y === year} onClick={() => setYear(y)}>
                {y}
              </Button>
            ))}
          </div>
          {mayChange && (
            <Button variant="outline" onClick={() => setAdding(true)}>
              <Plus />
              Add a day
            </Button>
          )}
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        Tap1k keeps the Philippine list. {mayChange && 'Leave out a day your place works as usual, or add one, such as a city fiesta.'}
      </p>
      {error ? (
        <p className="text-destructive">{apiError(error, 'Could not load the holidays. Refresh the page to try again.')}</p>
      ) : !data ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : (
        <>
          {!data.isConfirmed && (
            <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
              Tap1k has not confirmed the holidays of {year} yet, so none count until then{data.days.length > 0 && ', except your own'}.
            </p>
          )}
          {data.days.length > 0 && (
            <ul className="divide-y rounded-xl border bg-card">
              {data.days.map((h) => (
                <li key={`${h.date}${h.name}`} className="flex items-center justify-between gap-3 px-4 py-2">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className={cn('break-words font-semibold', h.leftOut && 'text-muted-foreground line-through')}>{h.name}</span>
                      {h.own && <Badge variant="secondary">Your own</Badge>}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {dayText(h.date)} · {h.leftOut ? 'An ordinary day here' : KIND_WORDS[h.kind]}
                    </p>
                  </div>
                  {mayChange && (
                    <Button
                      size="sm" variant="outline" disabled={change.isPending}
                      aria-label={`${h.own ? 'Remove' : h.leftOut ? 'Use again' : 'Leave out'}: ${h.name}`}
                      onClick={() => change.mutate(() => (h.id ? workDaysApi.removeHoliday(h.id) : workDaysApi.addHoliday({ date: h.date, name: h.name })))}
                    >
                      {h.own ? 'Remove' : h.leftOut ? 'Use again' : 'Leave out'}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {adding && <AddHolidayDialog year={year} onClose={() => setAdding(false)} />}
    </section>
  )
}

function AddHolidayDialog({ year, onClose }: { year: number; onClose: () => void }) {
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [kind, setKind] = useState<HolidayKind>('SPECIAL')
  const save = useWorkDaysAction(() => workDaysApi.addHoliday({ date, name: name.trim(), kind }), 'Saved', onClose)
  const ready = !!name.trim() && !!date
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready && !save.isPending) save.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>Add a holiday</DialogTitle>
            <DialogDescription>Only for your place, and only for that year.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="holiday-name">Name</Label>
            <Input id="holiday-name" value={name} maxLength={100} placeholder="City fiesta" onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="holiday-date">Day</Label>
            <Input id="holiday-date" type="date" min={`${year - 1}-01-01`} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <KindSelect id="holiday-kind" value={kind} onChange={setKind} />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || save.isPending}>
              {save.isPending ? 'Saving...' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function KindSelect(props: { id: string; value: HolidayKind; onChange: (kind: HolidayKind) => void }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={props.id}>Kind</Label>
      <Select value={props.value} onValueChange={(v) => props.onChange(v as HolidayKind)}>
        <SelectTrigger id={props.id} className="w-full">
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
    </div>
  )
}
