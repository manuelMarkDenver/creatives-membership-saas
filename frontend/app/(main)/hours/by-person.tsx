'use client'

import { useState } from 'react'
import { ChevronDown, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { HoursRow } from '@/lib/api/hours'
import { cn } from '@/lib/utils'
import { DayRow, DayRowProps } from './day'
import { MarkCounts } from './marks'
import { displayName, formatDate, formatDuration, NEEDS_A_LOOK, paidSeconds } from './format'

const NUMBER = 'px-4 py-3 text-right tabular-nums'

function sumOf(rows: HoursRow[]) {
  return {
    days: rows.filter((r) => r.tapCount > 0).length,
    seconds: rows.reduce((sum, r) => sum + paidSeconds(r), 0),
    unpaid: rows.reduce((sum, r) => sum + (r.unpaidSeconds ?? 0), 0),
    missing: rows.filter((r) => r.missingTapOut && !r.atWork).length,
  }
}

/** One row per person with a total for everyone. On a phone each row is a card. A click shows their days. */
export function ByPerson({
  rows,
  dayProps,
  onAddDay,
}: {
  rows: HoursRow[]
  dayProps: (row: HoursRow) => Omit<DayRowProps, 'title'>
  /** Hours for a day this person didn't tap. */
  onAddDay: (memberId: string) => void
}) {
  const [open, setOpen] = useState<Set<string>>(new Set())
  const byId = new Map<string, HoursRow[]>()
  for (const row of rows) byId.set(row.memberId, [...(byId.get(row.memberId) ?? []), row])
  const people = [...byId].sort(([, a], [, b]) => displayName(a[0]).localeCompare(displayName(b[0])))
  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })

  const showUnpaid = rows.some((r) => r.unpaidSeconds)

  const cells = ({ days, seconds, unpaid, missing }: ReturnType<typeof sumOf>) => (
    <>
      <td className={cn(NUMBER, 'max-sm:row-start-2 max-sm:p-0 max-sm:text-sm max-sm:text-muted-foreground')}>
        {days}
        <span className="sm:hidden"> {days === 1 ? 'day' : 'days'}{unpaid > 0 && ` · ${formatDuration(unpaid)} unpaid`}</span>
      </td>
      <td className={cn(NUMBER, 'whitespace-nowrap font-semibold max-sm:col-start-3 max-sm:row-start-1 max-sm:p-0')}>
        {formatDuration(seconds)}
      </td>
      {showUnpaid && (
        <td className={cn(NUMBER, 'whitespace-nowrap text-muted-foreground max-sm:hidden')}>{formatDuration(unpaid)}</td>
      )}
      <td className={cn(NUMBER, 'max-sm:row-start-2 max-sm:p-0 max-sm:text-left')}>
        {missing > 0 ? (
          <Badge className={NEEDS_A_LOOK}>
            {missing}
            <span className="sm:hidden">missing tap {missing === 1 ? 'out' : 'outs'}</span>
          </Badge>
        ) : (
          <span className="text-muted-foreground max-sm:hidden">0</span>
        )}
      </td>
    </>
  )
  const card = 'max-sm:mb-2 max-sm:block max-sm:rounded-xl max-sm:border max-sm:bg-card'
  const line = 'max-sm:grid max-sm:grid-cols-[auto_1fr_auto] max-sm:items-center max-sm:gap-x-3 max-sm:gap-y-1 max-sm:px-4 max-sm:py-3'
  const nameCell = 'px-4 py-3 text-left max-sm:col-span-2 max-sm:row-start-1 max-sm:min-w-0 max-sm:p-0'

  return (
    <div className="sm:overflow-hidden sm:rounded-xl sm:border sm:bg-card">
      <table className="w-full max-sm:block">
        <thead className="border-b text-sm text-muted-foreground max-sm:hidden">
          <tr>
            <th className="px-4 py-2 text-left font-medium">Name</th>
            <th className="px-4 py-2 text-right font-medium">Days</th>
            <th className="px-4 py-2 text-right font-medium">{showUnpaid ? 'Paid hours' : 'Hours'}</th>
            {showUnpaid && <th className="px-4 py-2 text-right font-medium">Unpaid breaks</th>}
            <th className="px-4 py-2 text-right font-medium">Missing tap outs</th>
            <th className="w-10" />
          </tr>
        </thead>
        {people.map(([id, own]) => (
          <tbody key={id} className={cn(card, 'sm:border-b sm:last:border-b-0')}>
            <tr className={cn(line, 'cursor-pointer hover:bg-accent/50')} onClick={() => toggle(id)}>
              <td className={nameCell}>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {/* The click goes on to the row. */}
                  <button type="button" aria-expanded={open.has(id)} className="min-w-0 break-words text-left font-semibold">
                    {displayName(own[0])}
                  </button>
                  {own.some((r) => r.atWork) && <Badge variant="outline">In now</Badge>}
                  <MarkCounts rows={own} />
                </span>
              </td>
              {cells(sumOf(own))}
              <td className="pr-4 max-sm:col-start-3 max-sm:row-start-2 max-sm:justify-self-end max-sm:p-0">
                <ChevronDown
                  className={cn('h-4 w-4 text-muted-foreground transition-transform', open.has(id) && 'rotate-180')}
                />
              </td>
            </tr>
            {open.has(id) && (
              <tr className="max-sm:block">
                <td colSpan={showUnpaid ? 6 : 5} className="border-t bg-muted/30 p-0 max-sm:block">
                  <ul className="divide-y">
                    {own.map((row) => (
                      <DayRow key={row.date} title={formatDate(row.date)} {...dayProps(row)} />
                    ))}
                  </ul>
                  <div className="border-t px-2 py-1">
                    <Button size="sm" variant="ghost" onClick={() => onAddDay(id)}>
                      <Plus />
                      Add another day
                    </Button>
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        ))}
        {people.length > 1 && (
          <tfoot className={cn(card, 'sm:border-t sm:bg-muted/50')}>
            <tr className={line}>
              <td className={cn(nameCell, 'font-semibold')}>Everyone</td>
              {cells(sumOf(rows))}
              <td className="max-sm:hidden" />
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  )
}
