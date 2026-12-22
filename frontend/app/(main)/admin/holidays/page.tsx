'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { SuperOnly } from '@/components/admin/super-only'
import { PageHeader } from '@/components/layout/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { dayText, daysText, KIND_WORDS } from '@/components/work-days/format'
import { holidaysApi, type HolidayDraft, type HolidayList, type HolidayYear } from '@/lib/api/work-days'
import { HOLIDAYS_KEY, useWorkDaysAction } from '@/lib/hooks/use-work-days'
import { manilaDate } from '@/lib/utils/manila-day'
import { CompareHolidaysDialog, HolidayDraftDialog } from './dialogs'

const WARN = 'rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100'

export default function HolidaysPage() {
  return (
    <SuperOnly>
      <Holidays />
    </SuperOnly>
  )
}

function Holidays() {
  const { data, isError } = useQuery({ queryKey: [...HOLIDAYS_KEY, 'overview'], queryFn: holidaysApi.overview, staleTime: 0 })
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Holidays" back={{ name: 'Official updates', href: '/admin/official-updates' }} about="The Philippine list, for every place. Only a list you confirm is used. A place can still change it for itself." />
      {isError && !data ? (
        <p className="text-destructive">Could not load the holidays. Refresh the page to try again.</p>
      ) : !data ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : (
        [...data.years].reverse().map((y) => <Year key={y.year} year={y} />)
      )}
    </div>
  )
}

function Year({ year: y }: { year: HolidayYear }) {
  const [editing, setEditing] = useState<{ draft: HolidayDraft; id?: string } | null>(null)
  const [comparing, setComparing] = useState<HolidayList | null>(null)
  const remove = useWorkDaysAction((id: string) => holidaysApi.removeDraft(id), 'Draft removed')
  const start = (): HolidayDraft => {
    const from = y.current ?? y.suggested
    return { year: y.year, days: from?.days ?? [], issuance: from?.issuance ?? '', source: from?.source ?? '' }
  }
  return (
    <section aria-label={`Holidays of ${y.year}`} className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">{y.year}</h2>
        <Button variant="outline" onClick={() => setEditing({ draft: start() })}>
          {y.current ? 'Change the list' : 'Make the list'}
        </Button>
      </div>
      {y.current ? <List list={y.current} /> : <p className={WARN}>The holidays of {y.year} are not confirmed, so no place has them yet.</p>}
      {y.drafts.map((d) => (
        <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed p-3">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 font-semibold">
              {daysText(d.days.length)} <Badge variant="secondary">Draft, not used</Badge>
            </p>
            <p className="break-words text-sm text-muted-foreground">{d.issuance}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setComparing(d)}>Compare and confirm</Button>
            <Button variant="outline" onClick={() => setEditing({ draft: d, id: d.id })}>
              Edit
            </Button>
            <Button variant="outline" disabled={remove.isPending} onClick={() => remove.mutate(d.id)}>
              Remove
            </Button>
          </div>
        </div>
      ))}
      {y.earlier.length > 0 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-muted-foreground">
            Earlier lists, no longer used ({y.earlier.length})
          </summary>
          <div className="space-y-3">
            {y.earlier.map((l) => (
              <div key={l.id} className="rounded-lg border p-3">
                <List list={l} />
              </div>
            ))}
          </div>
        </details>
      )}
      {editing && <HolidayDraftDialog {...editing} suggested={y.current ? null : y.suggested} onClose={() => setEditing(null)} />}
      {comparing && <CompareHolidaysDialog list={comparing} onClose={() => setComparing(null)} />}
    </section>
  )
}

function List({ list }: { list: HolidayList }) {
  return (
    <div className="space-y-3">
      <ul className="divide-y text-sm">
        {list.days.map((h) => (
          <li key={`${h.date}${h.name}`} className="grid gap-x-4 py-1.5 sm:grid-cols-[9.5rem_1fr_auto]">
            <span className="text-muted-foreground">{dayText(h.date)}</span>
            <span className="font-semibold">{h.name}</span>
            <span className="text-muted-foreground">{KIND_WORDS[h.kind]}</span>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">
        <a href={list.source} target="_blank" rel="noopener noreferrer" className="font-semibold text-accent-foreground underline">
          {list.issuance}
        </a>
        {list.confirmedAt && `, confirmed ${manilaDate(list.confirmedAt)} by ${list.confirmedBy}`}
      </p>
    </div>
  )
}
