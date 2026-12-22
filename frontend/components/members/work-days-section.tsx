'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus, X } from 'lucide-react'
import { LeaveAccessSection } from '@/components/members/leave-access-section'
import { Section } from '@/components/members/section'
import { Button } from '@/components/ui/button'
import { daysText, dayText, scheduleName, weekLines } from '@/components/work-days/format'
import { LeaveDialog } from '@/components/work-days/leave-dialog'
import { PickScheduleDialog, USUAL } from '@/components/work-days/pick-schedule-dialog'
import { workDaysApi, type Leave } from '@/lib/api/work-days'
import { nameOf, type Person } from '@/lib/hooks/use-people'
import { apiError } from '@/lib/hooks/use-staff'
import { useWorkDaysAction, workDaysKey } from '@/lib/hooks/use-work-days'
import { usePlaceConfig } from '@/lib/place-types'
import { manilaDate, manilaDay } from '@/lib/utils/manila-day'

/** Someone's work schedule and leave. Hidden for logins that may not see it: the server decides. */
export function WorkDaysSection({ person, canChange }: { person: Person; canChange: boolean }) {
  const { tenantId } = usePlaceConfig()
  return (
    <>
      <PersonSchedule tenantId={tenantId} person={person} canChange={canChange} />
      <PersonLeave key={person.id} tenantId={tenantId} person={person} canChange={canChange} />
      <LeaveAccessSection key={`access-${person.id}`} tenantId={tenantId} person={person} canChange={canChange} />
    </>
  )
}

interface Props {
  tenantId: string | null
  person: Person
  canChange: boolean
}

function PersonSchedule({ tenantId, person, canChange }: Props) {
  const { data, error } = useQuery({
    queryKey: workDaysKey(tenantId, 'person', person.id, 'schedule', person.gymMemberProfile?.flexibleHours),
    queryFn: () => workDaysApi.person(person.id),
    retry: false,
  })
  const [open, setOpen] = useState(false)
  const unplan = useWorkDaysAction((id: string) => workDaysApi.removeUse(id), 'Taken back')
  if (error) return <Section title="Schedule"><p className="text-muted-foreground">{apiError(error, 'Could not load the schedule.')}</p></Section>
  if (!data) return null
  const now = data.schedules.find((s) => s.id === data.scheduleId)
  const name = (u: { scheduleId: string | null; followsUsual: boolean }) =>
    u.followsUsual ? 'the usual one' : scheduleName(data.schedules, u.scheduleId)
  const past = data.uses.filter((u) => u.startsOn <= data.today)
  return (
    <Section title="Schedule">
      {data.flexible ? (
        <p className="text-muted-foreground">Flexible hours, so there is no schedule and nothing is marked.</p>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="break-words font-semibold">
              {scheduleName(data.schedules, data.scheduleId)}
              {data.isUsual && data.scheduleId && <span className="font-normal text-muted-foreground"> (the usual one here)</span>}
            </p>
            {now?.now && weekLines(now.now.days).map((line) => <p key={line} className="text-sm text-muted-foreground">{line}</p>)}
            {data.uses
              .filter((u) => u.startsOn > data.today)
              .map((u) => (
                <p key={u.id} className="flex items-center text-sm">
                  From {dayText(u.startsOn)}: {name(u)}
                  {canChange && (
                    <Button size="icon" variant="ghost" disabled={unplan.isPending} aria-label="Take back this planned change" title="Take back this planned change" onClick={() => unplan.mutate(u.id)}>
                      <X />
                    </Button>
                  )}
                </p>
              ))}
          </div>
          {canChange && data.schedules.some((s) => !s.archived) && (
            <Button variant="outline" aria-label="Change the schedule" onClick={() => setOpen(true)}>
              Change
            </Button>
          )}
        </div>
      )}
      {past.length > 1 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-muted-foreground">Schedules so far</summary>
          <ul className="text-sm text-muted-foreground">
            {past.map((u) => (
              <li key={u.id}>
                From {dayText(u.startsOn)}: {name(u)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {open && (
        <PickScheduleDialog
          title={`Schedule of ${nameOf(person)}`}
          schedules={data.schedules}
          value={data.isUsual ? USUAL : data.scheduleId}
          usualId={data.usualId}
          today={data.today}
          save={(pick) => workDaysApi.setPerson(person.id, pick)}
          onClose={() => setOpen(false)}
        />
      )}
    </Section>
  )
}

function PersonLeave({ tenantId, person, canChange }: Props) {
  const thisYear = Number(manilaDay().slice(0, 4))
  const [year, setYear] = useState(thisYear)
  const [open, setOpen] = useState(false)
  const { data } = useQuery({
    queryKey: workDaysKey(tenantId, 'person', person.id, 'leave', year),
    queryFn: () => workDaysApi.personLeave(person.id, year),
    retry: false,
  })
  if (!data || person.gymMemberProfile?.flexibleHours) return null
  const { balances, leaves } = data
  // A place that doesn't use leave has nothing to show here
  if (!balances.length && !leaves.length && year === thisYear) return null
  const removed = leaves.filter((l) => l.removed)
  return (
    <Section title="Leave">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-2" role="group" aria-label="Year">
          {[thisYear - 1, thisYear, thisYear + 1].map((y) => (
            <Button key={y} size="sm" variant={y === year ? 'secondary' : 'outline'} aria-pressed={y === year} onClick={() => setYear(y)}>
              {y}
            </Button>
          ))}
        </div>
        {canChange && (
          <Button variant="outline" onClick={() => setOpen(true)}>
            <Plus />
            Add leave
          </Button>
        )}
      </div>
      <dl className="space-y-1">
        {balances.map((b) => (
          <div key={b.id} className="flex flex-wrap justify-between gap-x-3">
            <dt className="min-w-0 break-words">{b.name}</dt>
            <dd className="text-sm">
              {daysText(b.used)} used
              {b.left !== null && (
                <span className={b.left < 0 ? 'font-semibold text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}>
                  {b.left < 0 ? `, ${daysText(-b.left)} over` : `, ${b.left} left`}
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      <LeaveList leaves={leaves.filter((l) => !l.removed)} canChange={canChange} />
      {removed.length > 0 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-muted-foreground">Removed ({removed.length})</summary>
          <LeaveList leaves={removed} canChange={false} />
        </details>
      )}
      {open && tenantId && (
        <LeaveDialog
          tenantId={tenantId}
          people={[{ id: person.id, name: nameOf(person) }]}
          start={{ memberId: person.id, date: '' }}
          onClose={() => setOpen(false)}
        />
      )}
    </Section>
  )
}

function LeaveList({ leaves, canChange }: { leaves: Leave[]; canChange: boolean }) {
  const [asking, setAsking] = useState<string | null>(null)
  const remove = useWorkDaysAction((id: string) => workDaysApi.removeLeave(id), 'Leave removed', () => setAsking(null))
  if (!leaves.length) return null
  return (
    <ul className="divide-y border-t">
      {leaves.map((l) => (
        <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <div className="min-w-0">
            <p>
              {dayText(l.from, false)}
              {l.to !== l.from && ` to ${dayText(l.to, false)}`}
              <span className="text-muted-foreground"> · {daysText(l.days)}</span>
            </p>
            <p className="break-words text-sm text-muted-foreground">
              {[`${l.name}, ${l.paid ? 'paid' : 'not paid'}`, l.note, `added by ${l.by} ${manilaDate(l.at)}`].filter(Boolean).join(' · ')}
              {l.removed && ` · removed by ${l.removed.by} ${manilaDate(l.removed.at)}`}
            </p>
          </div>
          {canChange &&
            (asking === l.id ? (
              <span className="flex gap-2">
                <Button size="sm" variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate(l.id)}>
                  Remove it
                </Button>
                <Button size="sm" variant="outline" onClick={() => setAsking(null)}>
                  Keep
                </Button>
              </span>
            ) : (
              <Button size="icon" variant="ghost" aria-label={`Remove leave of ${dayText(l.from)}`} title="Remove" onClick={() => setAsking(l.id)}>
                <X />
              </Button>
            ))}
        </li>
      ))}
    </ul>
  )
}
