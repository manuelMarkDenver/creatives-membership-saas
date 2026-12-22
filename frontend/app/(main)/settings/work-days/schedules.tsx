'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Pencil, Plus, Trash2, X } from 'lucide-react'
import { DEFAULT_GRACE, dayText, OFFICE_WEEK, scheduleName, weekLines } from '@/components/work-days/format'
import { PickScheduleDialog } from '@/components/work-days/pick-schedule-dialog'
import { ScheduleDialog } from '@/components/work-days/schedule-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { workDaysApi, type SchedulesOverview, type WorkSchedule } from '@/lib/api/work-days'
import { apiError } from '@/lib/hooks/use-staff'
import { useWorkDaysAction, workDaysKey } from '@/lib/hooks/use-work-days'

type Open = { kind: 'new' | 'usual' } | { kind: 'change'; schedule: WorkSchedule } | null

export function Schedules({ tenantId, readOnly }: { tenantId: string; readOnly: boolean }) {
  const { data, error } = useQuery({ queryKey: workDaysKey(tenantId, 'schedules'), queryFn: workDaysApi.schedules })
  const [open, setOpen] = useState<Open>(null)
  const close = () => setOpen(null)
  const archive = useWorkDaysAction(({ id, archived }: { id: string; archived: boolean }) => workDaysApi.changeSchedule(id, { archived }))
  const unplan = useWorkDaysAction((run: () => Promise<unknown>) => run(), 'Taken back')

  if (error) return <p className="text-destructive">{apiError(error, 'Could not load the schedules. Refresh the page to try again.')}</p>
  if (!data) return <p className="text-muted-foreground">Loading...</p>
  const active = data.schedules.filter((s) => !s.archived)
  const removed = data.schedules.filter((s) => s.archived)
  const mayShare = data.wholePlace && !readOnly
  const planned = data.usual.filter((u) => u.startsOn > data.today)

  return (
    <section aria-label="Schedules" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Work schedules</h2>
        {!readOnly && active.length > 0 && (
          <Button variant="outline" onClick={() => setOpen({ kind: 'new' })}>
            <Plus />
            Add a schedule
          </Button>
        )}
      </div>

      {active.length === 0 ? (
        mayShare ? (
          <FirstSchedule overview={data} onChange={() => setOpen({ kind: 'new' })} />
        ) : (
          <div className="space-y-3">
            <p className="text-muted-foreground">No schedules yet, so nothing is marked on Hours.</p>
            {!readOnly && <Button onClick={() => setOpen({ kind: 'new' })}>Add a schedule</Button>}
          </div>
        )
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
            <div className="min-w-0">
              <p className="text-sm text-muted-foreground">Usual schedule, for everyone without their own</p>
              <p className="break-words font-semibold">{scheduleName(data.schedules, data.usualId)}</p>
              {planned.map((u) => (
                <p key={u.id} className="flex items-center text-sm">
                  From {dayText(u.startsOn)}: {scheduleName(data.schedules, u.scheduleId)}
                  {mayShare && <TakeBack disabled={unplan.isPending} onClick={() => unplan.mutate(() => workDaysApi.removeUse(u.id))} />}
                </p>
              ))}
            </div>
            {mayShare && (
              <Button variant="outline" aria-label="Change the usual schedule" onClick={() => setOpen({ kind: 'usual' })}>
                Change
              </Button>
            )}
          </div>
          <ul className="divide-y rounded-xl border bg-card">
            {active.map((s) => (
              <li key={s.id} className="flex items-start justify-between gap-2 px-4 py-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="break-words font-semibold">{s.name}</span>
                    {s.id === data.usualId && <Badge variant="secondary">Usual</Badge>}
                    <span className="text-sm text-muted-foreground">
                      {s.people} {s.people === 1 ? 'person' : 'people'}
                    </span>
                  </p>
                  {s.now && (
                    <>
                      {weekLines(s.now.days).map((line) => (
                        <p key={line} className="text-sm text-muted-foreground">{line}</p>
                      ))}
                      <p className="text-sm text-muted-foreground">Late after {s.now.graceMinutes} min</p>
                    </>
                  )}
                  {s.versions
                    .filter((v) => v.from && v.from > data.today)
                    .map((v) => (
                      <div key={v.id} className="mt-1 flex items-center text-sm">
                        <span>
                          From {dayText(v.from!)}: {weekLines(v.days).join('. ')}
                        </span>
                        {s.canChange && !readOnly && (
                          <TakeBack disabled={unplan.isPending} onClick={() => unplan.mutate(() => workDaysApi.removeVersion(s.id, v.id))} />
                        )}
                      </div>
                    ))}
                  <Earlier schedule={s} today={data.today} />
                </div>
                {s.canChange && !readOnly && (
                  <span className="flex shrink-0">
                    <Button size="icon" variant="ghost" aria-label={`Change ${s.name}`} title={`Change ${s.name}`} onClick={() => setOpen({ kind: 'change', schedule: s })}>
                      <Pencil />
                    </Button>
                    <Button
                      size="icon" variant="ghost" aria-label={`Remove ${s.name}`} title={`Remove ${s.name}`} disabled={archive.isPending}
                      onClick={() => archive.mutate({ id: s.id, archived: true })}
                    >
                      <Trash2 />
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">Give someone another one on their own page. People with flexible hours have none.</p>
        </>
      )}

      {removed.length > 0 && !readOnly && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-muted-foreground">
            Removed schedules ({removed.length})
          </summary>
          <ul className="divide-y rounded-xl border bg-card">
            {removed.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 px-4 py-2">
                <span className="min-w-0 break-words">{s.name}</span>
                {s.canChange && (
                  <Button variant="outline" disabled={archive.isPending} aria-label={`Bring back ${s.name}`} onClick={() => archive.mutate({ id: s.id, archived: false })}>
                    Bring back
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}

      {(open?.kind === 'new' || open?.kind === 'change') && (
        <ScheduleDialog
          schedule={open.kind === 'change' ? open.schedule : undefined}
          today={data.today}
          canBeUsual={mayShare}
          hasUsual={!!data.usualId}
          onClose={close}
        />
      )}
      {open?.kind === 'usual' && (
        <PickScheduleDialog
          title="Usual schedule"
          schedules={data.schedules}
          value={data.usualId}
          today={data.today}
          save={({ scheduleId, startsOn }) => workDaysApi.setUsual({ scheduleId, startsOn })}
          onClose={close}
        />
      )}
    </section>
  )
}

/** The most common week, ready to accept. */
function FirstSchedule({ overview, onChange }: { overview: SchedulesOverview; onChange: () => void }) {
  const [from, setFrom] = useState(overview.today)
  const use = useWorkDaysAction(
    () => workDaysApi.addSchedule({ name: 'Office hours', days: OFFICE_WEEK, graceMinutes: DEFAULT_GRACE, usualFrom: from }),
    'Saved. It is the usual schedule here.',
  )
  return (
    <div className="space-y-4 rounded-xl border bg-card p-4">
      <div>
        <p className="font-semibold">Monday to Friday, 8 to 5, 1 hour break</p>
        <p className="text-sm text-muted-foreground">
          Saturday and Sunday are rest days. Late after {DEFAULT_GRACE} minutes. Is this your usual week?
        </p>
      </div>
      <div className="max-w-48 space-y-1.5">
        <Label htmlFor="first-from">From</Label>
        <Input id="first-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button disabled={!from || use.isPending} onClick={() => use.mutate()}>
          {use.isPending ? 'Saving...' : 'Use this'}
        </Button>
        <Button variant="outline" onClick={onChange}>
          Make another
        </Button>
      </div>
    </div>
  )
}

/** What it was before, for looking back at pay. */
function Earlier({ schedule, today }: { schedule: WorkSchedule; today: string }) {
  const past = schedule.versions.filter((v) => v !== schedule.now && v.id !== schedule.now?.id && (!v.from || v.from <= today))
  if (!past.length) return null
  return (
    <details>
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-muted-foreground">Earlier ({past.length})</summary>
      <ul className="space-y-1 text-sm text-muted-foreground">
        {past.map((v) => {
          const next = schedule.versions[schedule.versions.findIndex((x) => x.id === v.id) + 1]
          return (
            <li key={v.id}>
              {v.from ? `From ${dayText(v.from)}, ` : ''}until {next?.from && dayText(next.from)}: {weekLines(v.days).join('. ')}
            </li>
          )
        })}
      </ul>
    </details>
  )
}

export function TakeBack({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return (
    <Button size="icon" variant="ghost" disabled={disabled} aria-label="Take back this planned change" title="Take back this planned change" onClick={onClick}>
      <X />
    </Button>
  )
}
