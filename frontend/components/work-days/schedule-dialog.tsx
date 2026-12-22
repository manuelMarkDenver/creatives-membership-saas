'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { workDaysApi, type Week, type WorkHours, type WorkSchedule } from '@/lib/api/work-days'
import { useWorkDaysAction } from '@/lib/hooks/use-work-days'
import { cn } from '@/lib/utils'
import { DEFAULT_GRACE, OFFICE_HOURS, OFFICE_WEEK, WEEKDAYS } from './format'

interface Typed {
  start: string
  end: string
  breakMinutes: string
}
const typed = (h: WorkHours): Typed => ({ ...h, breakMinutes: String(h.breakMinutes) })
const isNumber = (text: string) => /^\d{1,3}$/.test(text)
const isReady = (t: Typed) => !!t.start && !!t.end && t.start !== t.end && isNumber(t.breakMinutes)

/** A new schedule, or other days and times for one from a day on. */
export function ScheduleDialog(props: {
  schedule?: WorkSchedule
  today: string
  /** New: offer to make it the usual one. */
  canBeUsual: boolean
  hasUsual: boolean
  onClose: () => void
}) {
  const { schedule, today, onClose } = props
  const start = schedule?.now?.days ?? OFFICE_WEEK
  const first = start.find((d) => d) ?? OFFICE_HOURS
  const [name, setName] = useState(schedule?.name ?? '')
  const [on, setOn] = useState(() => start.map((d) => !!d))
  const [each, setEach] = useState<Typed[]>(() => start.map((d) => typed(d ?? first)))
  const [varies, setVaries] = useState(() => start.some((d) => d && JSON.stringify(typed(d)) !== JSON.stringify(typed(first))))
  const [grace, setGrace] = useState(String(schedule?.now?.graceMinutes ?? DEFAULT_GRACE))
  const [from, setFrom] = useState(today)
  const [usual, setUsual] = useState(props.canBeUsual && !props.hasUsual)

  const set = (i: number | 'all', patch: Partial<Typed>) => setEach((days) => days.map((d, n) => (i === 'all' || n === i ? { ...d, ...patch } : d)))
  const days: Week = each.map((d, i) => (on[i] ? { start: d.start, end: d.end, breakMinutes: Number(d.breakMinutes) } : null))
  const graceMinutes = Number(grace)
  const sameTimes = !!schedule?.now && JSON.stringify(days.map(order)) === JSON.stringify(schedule.now.days.map(order)) && graceMinutes === schedule.now.graceMinutes
  const rename = !!schedule && name.trim() !== schedule.name
  const ready =
    !!name.trim() && on.some(Boolean) && each.every((d, i) => !on[i] || isReady(d)) && isNumber(grace) && graceMinutes <= 120 && !!from &&
    (!schedule || rename || !sameTimes)

  const save = useWorkDaysAction(
    async () => {
      if (!schedule) return workDaysApi.addSchedule({ name: name.trim(), days, graceMinutes, ...(usual && { usualFrom: from }) })
      if (!sameTimes) await workDaysApi.addVersion(schedule.id, { days, graceMinutes, startsOn: from })
      if (rename) await workDaysApi.changeSchedule(schedule.id, { name: name.trim() })
    },
    'Saved',
    onClose,
  )

  const times = (i: number | 'all', label: string) => {
    const d = each[i === 'all' ? 0 : i]
    const field = (key: keyof Typed, text: string, type: string) => (
      <div className="min-w-0 space-y-1.5">
        <Label htmlFor={`${key}-${i}`} className={i === 'all' ? undefined : 'sr-only'}>
          {i === 'all' ? text : `${label}: ${text}`}
        </Label>
        <Input
          id={`${key}-${i}`} type={type} value={d[key]}
          // Seven rows on a phone: without its icon the whole time fits
          className={i === 'all' ? 'px-2' : 'px-2 max-sm:px-1.5 max-sm:text-sm max-sm:[&::-webkit-calendar-picker-indicator]:hidden'}
          {...(type === 'text' && { inputMode: 'numeric' as const, maxLength: 3 })}
          onChange={(e) => set(i, { [key]: e.target.value })}
        />
      </div>
    )
    return (
      <div className={cn('grid gap-2', i === 'all' ? 'grid-cols-[1fr_1fr_4.5rem]' : 'grid-cols-[1fr_1fr_3rem] sm:grid-cols-[1fr_1fr_4.5rem]')}>
        {field('start', 'Start', 'time')}
        {field('end', 'End', 'time')}
        {field('breakMinutes', 'Break (min)', 'text')}
      </div>
    )
  }
  const overnight = each.some((d, i) => on[i] && d.start && d.end && d.end < d.start)

  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready && !save.isPending) save.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>{schedule ? `Change ${schedule.name}` : 'New schedule'}</DialogTitle>
            <DialogDescription>Days that aren&apos;t picked are rest days. The break is not paid.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="schedule-name">Name</Label>
            <Input id="schedule-name" value={name} maxLength={60} placeholder="Day shift" onChange={(e) => setName(e.target.value)} />
          </div>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">Working days</legend>
            <div className="grid grid-cols-7 gap-1">
              {WEEKDAYS.map(([i, short, long]) => (
                <Button
                  key={i}
                  type="button"
                  variant={on[i] ? 'default' : 'outline'}
                  className="px-0"
                  aria-pressed={on[i]}
                  aria-label={long}
                  onClick={() => setOn((days) => days.map((d, n) => (n === i ? !d : d)))}
                >
                  {short}
                </Button>
              ))}
            </div>
          </fieldset>
          {varies ? (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">Start, end and break in minutes</p>
              {WEEKDAYS.filter(([i]) => on[i]).map(([i, short, long]) => (
                <div key={i} className="grid grid-cols-[2.5rem_1fr] items-center gap-2">
                  <span className="text-sm font-semibold">{short}</span>
                  {times(i, long)}
                </div>
              ))}
            </div>
          ) : (
            times('all', 'Every day')
          )}
          <Button
            type="button" variant="outline" size="sm"
            onClick={() => {
              if (varies) set('all', each[WEEKDAYS.find(([i]) => on[i])?.[0] ?? 1])
              setVaries(!varies)
            }}
          >
            {varies ? 'Same times every day' : 'Different times on some days'}
          </Button>
          {overnight && <p className="text-sm text-muted-foreground">An end before the start is on the next day.</p>}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="grace">Late after (minutes)</Label>
              <Input id="grace" inputMode="numeric" maxLength={3} value={grace} onChange={(e) => setGrace(e.target.value)} />
            </div>
            {(schedule ? !sameTimes : usual) && (
              <div className="space-y-1.5">
                <Label htmlFor="schedule-from">From</Label>
                <Input id="schedule-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </div>
            )}
          </div>
          {schedule && !sameTimes && (
            <p className="text-sm text-muted-foreground">
              {from && from < today ? 'Days from then on that have been change too.' : 'Days before it stay as they are.'}
            </p>
          )}
          {!schedule && props.canBeUsual && (
            <Label htmlFor="usual" className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 font-normal leading-snug">
              <Checkbox id="usual" checked={usual} onCheckedChange={(v) => setUsual(v === true)} />
              <span>The usual schedule here, for everyone without their own</span>
            </Label>
          )}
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

/** The database keeps the keys in its own order. */
const order = (d: WorkHours | null) => d && [d.start, d.end, d.breakMinutes]
