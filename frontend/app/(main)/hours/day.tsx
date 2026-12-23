'use client'

import { ChevronDown, Pencil, Plus, RotateCcw, Timer, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { HoursRow } from '@/lib/api/hours'
import { activityColor } from '@/lib/activity-looks'
import { cn } from '@/lib/utils'
import { EditSpec } from './corrections'
import { MarkBadges } from './marks'
import {
  activitySeconds,
  dateIn,
  formatDuration,
  formatTime,
  MARK_WORDS,
  NEEDS_A_LOOK,
  paidSeconds,
} from './format'

export interface DayRowProps {
  row: HoursRow
  /** The person's name, or the date where the rows are one person's. */
  title: string
  open: boolean
  onToggle: () => void
  /** Activities to show the time of. */
  activities: { id: string; name: string }[]
  /** The activity's color, null when none was picked. */
  colorOf: (activityId: string) => string | null
  timeZone: string
  tapLabel: (direction: 'IN' | 'OUT') => string
  branchLabel: (branchId: string) => string
  /** What to call something they can add to the day. null = there is nothing. */
  canAdd: 'activity' | 'break' | null
  onEdit: (spec: EditSpec) => void
  onHistory: () => void
  /** The holiday is in the heading already. */
  hideHolidays?: boolean
  /** Hours for a day without taps. null = not possible. */
  onAddTime: (() => void) | null
}

/** Nothing for an activity without a color of its own. */
function ColorDot({ color }: { color: string | null }) {
  return color && <span aria-hidden className={cn('h-2.5 w-2.5 shrink-0 rounded-full', activityColor(color))} />
}

/** One person's day. Open, it shows the taps and what can be fixed. */
export function DayRow({ row, title, open, onToggle, activities, colorOf, hideHolidays, onAddTime, ...details }: DayRowProps) {
  const { timeZone, tapLabel } = details
  const done = activities
    .map((a) => ({ ...a, seconds: activitySeconds(row, a.id) }))
    .filter((a) => a.seconds > 0)
  const marksOf = (activityId: string) =>
    [...new Set((row.activityPeriods ?? []).filter((p) => p.activityId === activityId).flatMap((p) => p.mark ?? []))]
  const doing = row.atWork && row.activityPeriods?.find((p) => p.end === null)
  if (row.noTaps)
    return (
      <li className="flex min-h-14 items-center justify-between gap-3 px-4 py-1.5">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="break-words font-semibold">{title}</span>
          <MarkBadges row={row} hideHolidays={hideHolidays} />
        </span>
        {onAddTime && (
          <Button size="sm" variant="ghost" aria-label={`Add time: ${title}`} onClick={onAddTime}>
            <Plus />
            Add time
          </Button>
        )}
      </li>
    )
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left hover:bg-accent/50"
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="break-words font-semibold">{title}</span>
            {row.atWork ? (
              <Badge variant="outline">In now</Badge>
            ) : (
              row.missingTapOut && <Badge className={NEEDS_A_LOOK}>Missing tap out</Badge>
            )}
            {doing && (
              <Badge variant="outline">
                {doing.name} since {formatTime(doing.start, timeZone)}
              </Badge>
            )}
            <MarkBadges row={row} hideHolidays={hideHolidays} />
            {row.openActivity && !row.atWork && <Badge variant="outline">Activity not ended</Badge>}
            {row.edited && <Badge variant="secondary">Edited</Badge>}
          </span>
          <span className="block text-sm text-muted-foreground">
            {tapLabel('IN')} {formatTime(row.firstIn, timeZone)}
            {row.atWork ? (
              // They came back: their last OUT would read as if they had left.
              row.taps.length > 1 && ` · in again since ${formatTime(row.taps[row.taps.length - 1].at, timeZone)}`
            ) : (
              <>
                {' '}
                · {tapLabel('OUT')} {formatTime(row.lastOut, timeZone)}
                {row.lastOut && dateIn(timeZone, new Date(row.lastOut)) !== row.date && ' (next day)'}
              </>
            )}
          </span>
          {done.length > 0 && (
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
              {done.map((a) => (
                <span key={a.id} className="inline-flex flex-wrap items-center gap-x-1.5">
                  <ColorDot color={colorOf(a.id)} />
                  {a.name} {formatDuration(a.seconds)}
                  {marksOf(a.id).map((m) => (
                    <Badge key={m} className={NEEDS_A_LOOK}>
                      {MARK_WORDS[m]}
                    </Badge>
                  ))}
                </span>
              ))}
            </span>
          )}
        </span>
        <span className="shrink-0 text-right tabular-nums">
          <span className="block font-semibold">{formatDuration(paidSeconds(row))}</span>
          {!!row.unpaidSeconds && (
            <span className="block text-xs text-muted-foreground">paid of {formatDuration(row.totalSeconds)}</span>
          )}
        </span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>
      {open && <DayDetails row={row} {...details} />}
    </li>
  )
}

/** One tap or activity of the open day, with its buttons on the right. */
function Line(props: { children: React.ReactNode; note?: string; actions?: React.ReactNode }) {
  return (
    <li className="flex min-h-11 items-center justify-between gap-2">
      <span className="min-w-0 text-sm">
        {props.children}
        {props.note && <span className="text-muted-foreground"> · {props.note}</span>}
      </span>
      <span className="flex shrink-0">{props.actions}</span>
    </li>
  )
}

function EditButton(props: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="text-muted-foreground"
      title={props.title}
      aria-label={props.title}
      onClick={props.onClick}
    >
      {props.children}
    </Button>
  )
}

/** The open day: taps and activities with their corrections, cancelled ones, and what can be added. */
function DayDetails({
  row,
  timeZone,
  tapLabel,
  branchLabel,
  canAdd,
  onEdit,
  onHistory,
}: Omit<DayRowProps, 'title' | 'open' | 'onToggle' | 'activities' | 'colorOf' | 'hideHolidays' | 'onAddTime'>) {
  const time = (iso: string) => formatTime(iso, timeZone)
  const periods = row.activityPeriods ?? []
  const openPeriod = periods.find((p) => p.end === null)
  const cancelled = row.cancelled ?? []
  const missingOut = row.missingTapOut && !row.atWork
  const changes = row.corrections?.length ?? 0
  return (
    <div className="space-y-3 px-4 pb-4">
      <ul className="divide-y border-y">
        {row.taps.map((tap, i) => {
          const label = `${tapLabel(tap.direction)} ${time(tap.at)}`
          const edited = tap.edited && (tap.originalAt ? `edited, was ${time(tap.originalAt)}` : 'added on the web')
          return (
            <Line
              key={`${tap.at}-${i}`}
              note={[branchLabel(tap.branchId), edited].filter(Boolean).join(' · ')}
              actions={
                tap.ref && (
                  <>
                    <EditButton
                      title={`Change the time of ${label}`}
                      onClick={() => onEdit({ type: 'change', title: `Change ${label}`, target: tap.ref!, at: tap.at })}
                    >
                      <Pencil />
                    </EditButton>
                    <EditButton
                      title={`Cancel ${label}`}
                      onClick={() => onEdit({ type: 'cancel', title: `Cancel ${label}`, targets: [tap.ref!], what: label })}
                    >
                      <X />
                    </EditButton>
                  </>
                )
              }
            >
              <span className="font-medium">{tapLabel(tap.direction)}</span> {time(tap.at)}
            </Line>
          )
        })}
        {periods.map((p, i) => {
          const label = `${p.name} ${time(p.start)} to ${p.end ? time(p.end) : 'not ended'}`
          return (
            <Line
              key={`${p.start}-${i}`}
              note={[p.end && formatDuration(p.seconds), p.paid === false && 'not paid', p.edited && 'edited'].filter(Boolean).join(' · ')}
              actions={
                <>
                  {p.startRef && (
                    <EditButton
                      title={`Change when ${p.name} started`}
                      onClick={() =>
                        onEdit({ type: 'change', title: `Change ${p.name} start`, target: p.startRef!, at: p.start })
                      }
                    >
                      <Pencil />
                    </EditButton>
                  )}
                  {p.endRef && p.end && (
                    <EditButton
                      title={`Change when ${p.name} ended`}
                      onClick={() => onEdit({ type: 'change', title: `Change ${p.name} end`, target: p.endRef!, at: p.end! })}
                    >
                      <Timer />
                    </EditButton>
                  )}
                  {p.startRef && (
                    <EditButton
                      title={`Cancel ${label}`}
                      onClick={() =>
                        onEdit({
                          type: 'cancel',
                          title: `Cancel ${p.name}`,
                          targets: [p.startRef!, ...(p.endRef ? [p.endRef] : [])],
                          what: label,
                        })
                      }
                    >
                      <X />
                    </EditButton>
                  )}
                </>
              }
            >
              <span className="font-medium">{p.name}</span> {time(p.start)} to {p.end ? time(p.end) : row.atWork ? 'now' : 'not ended'}{' '}
              {p.mark && <Badge className={NEEDS_A_LOOK}>{MARK_WORDS[p.mark]}</Badge>}
            </Line>
          )
        })}
        {cancelled.map((c) => {
          const what =
            c.kind === 'TAP'
              ? `Tap ${time(c.at)}`
              : `${c.activityName ?? 'Activity'} ${c.kind === 'ACTIVITY_START' ? 'start' : 'end'} ${time(c.at)}`
          return (
            <Line
              key={c.ref}
              note="cancelled"
              actions={
                <EditButton
                  title={`Bring back ${what}`}
                  onClick={() => onEdit({ type: 'restore', title: `Bring back ${what}`, target: c.ref, at: c.at })}
                >
                  <RotateCcw />
                </EditButton>
              }
            >
              <span className="text-muted-foreground line-through">{what}</span>
            </Line>
          )
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant={missingOut ? 'default' : 'outline'}
          onClick={() => onEdit({ type: 'add-tap', title: missingOut ? 'Add the missing tap out' : row.atWork ? 'Add a tap out' : 'Add a tap' })}
        >
          <Plus />
          {row.taps.at(-1)?.direction === 'IN' ? 'Add tap out' : 'Add tap'}
        </Button>
        {openPeriod && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              onEdit({ type: 'add-activity-end', title: `End ${openPeriod.name}`, activityId: openPeriod.activityId })
            }
          >
            <Plus />
            End {openPeriod.name}
          </Button>
        )}
        {canAdd && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onEdit({ type: 'add-activity', title: canAdd === 'break' ? 'Add a break' : 'Add an activity' })}
          >
            <Plus />
            Add {canAdd}
          </Button>
        )}
        {row.edited && (
          <Button type="button" size="sm" variant="ghost" onClick={onHistory}>
            See {changes} {changes === 1 ? 'change' : 'changes'}
          </Button>
        )}
      </div>
    </div>
  )
}
