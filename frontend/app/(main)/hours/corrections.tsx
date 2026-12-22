'use client'

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { hoursApi, HoursCorrection, HoursCorrectionItem, HoursRow } from '@/lib/api/hours'

/**
 * Hours corrections (web only, owners and managers). Every save needs a reason; the original tap is
 * never changed, a correction is saved on top of it and the day shows "edited" with its history.
 */
export type EditSpec =
  | { type: 'add-tap'; title: string }
  | { type: 'change'; title: string; target: string; at: string }
  | { type: 'restore'; title: string; target: string; at: string }
  | { type: 'cancel'; title: string; targets: string[]; what: string }
  | { type: 'add-activity-end'; title: string; activityId: string }
  | { type: 'add-activity'; title: string }

/** HH:MM (24h) of an instant in a timezone, for <input type="time">. */
export function timeInputValue(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso))
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00'
  return `${get('hour')}:${get('minute')}`
}

function apiError(error: unknown, fallback: string): string {
  const message = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message
  return Array.isArray(message) ? message.join(', ') : message || fallback
}

export function CorrectionDialog({
  row,
  spec,
  timeZone,
  utcOffset,
  branchId,
  activities,
  onClose,
}: {
  row: HoursRow
  spec: EditSpec
  timeZone: string
  utcOffset: string
  /** Branch an added tap / activity event goes to (the day's last tap's). */
  branchId: string
  /** Activities that can be added (not removed). */
  activities: { id: string; name: string }[]
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [time, setTime] = useState(() =>
    spec.type === 'change' || spec.type === 'restore' ? timeInputValue(spec.at, timeZone) : '',
  )
  const [endTime, setEndTime] = useState('')
  const [activityId, setActivityId] = useState(activities[0]?.id ?? '')
  const [reason, setReason] = useState('')

  // A shift can end the next morning: before noon and earlier than the shift began means the day after.
  const started = row.firstIn ? timeInputValue(row.firstIn, timeZone) : null
  const editsStart = spec.type === 'change' && spec.target === row.taps[0]?.ref
  const nextDay = (hhmm: string) => !!row.worksShifts && !editsStart && !!started && hhmm < started && hhmm < '12:00'
  const at = (hhmm: string) => {
    const when = new Date(`${row.date}T${hhmm}:00${utcOffset}`)
    if (nextDay(hhmm)) when.setTime(when.getTime() + 24 * 60 * 60 * 1000)
    return when.toISOString()
  }
  const needsTime = spec.type !== 'cancel'

  const save = useMutation({
    mutationFn: (items: HoursCorrectionItem[]) =>
      hoursApi.correct({ memberId: row.memberId, date: row.date, reason: reason.trim(), items }),
    onSuccess: () => {
      toast.success('Saved. The day is marked edited.')
      queryClient.invalidateQueries({ queryKey: ['hours'] })
      onClose()
    },
    onError: (e) => toast.error(apiError(e, 'Could not save the correction')),
  })

  const items = (): HoursCorrectionItem[] => {
    switch (spec.type) {
      case 'add-tap':
        return [{ action: 'ADD', kind: 'TAP', branchId, at: at(time) }]
      case 'change':
      case 'restore':
        return [{ action: 'CHANGE', target: spec.target, at: at(time) }]
      case 'cancel':
        return spec.targets.map((target) => ({ action: 'CANCEL' as const, target }))
      case 'add-activity-end':
        return [{ action: 'ADD', kind: 'ACTIVITY_END', activityId: spec.activityId, branchId, at: at(time) }]
      case 'add-activity':
        return [
          { action: 'ADD', kind: 'ACTIVITY_START', activityId, branchId, at: at(time) },
          ...(endTime
            ? [{ action: 'ADD' as const, kind: 'ACTIVITY_END' as const, activityId, branchId, at: at(endTime) }]
            : []),
        ]
    }
  }

  const ready =
    reason.trim().length > 0 &&
    (!needsTime || /^\d{2}:\d{2}$/.test(time)) &&
    (spec.type !== 'add-activity' || (!!activityId && (!endTime || at(endTime) > at(time))))

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{spec.title}</DialogTitle>
          <DialogDescription>
            {row.nickname ? `${row.name} (${row.nickname})` : row.name} · {row.date}. The real tap is kept. Your name and
            reason are saved with the change.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready && !save.isPending) save.mutate(items())
          }}
        >
          {spec.type === 'cancel' && (
            <p className="text-sm">
              Cancel <span className="font-medium">{spec.what}</span>? It stops counting in the hours and stays visible
              as cancelled.
            </p>
          )}
          {spec.type === 'add-activity' && (
            <div className="space-y-2">
              <Label>Activity</Label>
              <Select value={activityId} onValueChange={setActivityId}>
                <SelectTrigger>
                  <SelectValue placeholder="Pick an activity" />
                </SelectTrigger>
                <SelectContent>
                  {activities.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {needsTime && (
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="correction-time">
                  {spec.type === 'add-activity' ? 'Start' : 'Time'} ({timeZone})
                </Label>
                <Input id="correction-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} required />
              </div>
              {spec.type === 'add-activity' && (
                <div className="space-y-2">
                  <Label htmlFor="correction-end">End (optional)</Label>
                  <Input id="correction-end" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
                </div>
              )}
            </div>
          )}
          {needsTime && time && nextDay(time) && (
            <p className="text-sm text-muted-foreground">This is the next morning.</p>
          )}
          <div className="space-y-2">
            <Label htmlFor="correction-reason">Reason</Label>
            <Input
              id="correction-reason"
              value={reason}
              maxLength={200}
              placeholder="e.g. Forgot to tap out"
              onChange={(e) => setReason(e.target.value)}
              required
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {spec.type === 'cancel' ? 'Keep it' : 'Close'}
            </Button>
            <Button type="submit" variant={spec.type === 'cancel' ? 'destructive' : 'default'} disabled={!ready || save.isPending}>
              {save.isPending ? 'Saving...' : spec.type === 'cancel' ? 'Cancel it' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function describe(c: HoursCorrection, fmt: (iso: string | null) => string): string {
  const what =
    c.kind === 'TAP'
      ? 'tap'
      : `${c.activityName ?? 'activity'} ${c.kind === 'ACTIVITY_START' ? 'start' : 'end'}`
  switch (c.action) {
    case 'ADD':
      return `Added ${what} at ${fmt(c.newAt)}`
    case 'CANCEL':
      return `Cancelled ${what} at ${fmt(c.oldAt)}`
    case 'CHANGE':
      return c.oldAt ? `Changed ${what} ${fmt(c.oldAt)} → ${fmt(c.newAt)}` : `Brought back ${what} at ${fmt(c.newAt)}`
  }
}

export function HistoryDialog({
  row,
  timeZone,
  onClose,
}: {
  row: HoursRow
  timeZone: string
  onClose: () => void
}) {
  const fmt = (iso: string | null) =>
    iso ? new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) : '—'
  const when = (iso: string) =>
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(iso))
  const history = row.corrections ?? []
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit history</DialogTitle>
          <DialogDescription>
            {row.nickname ? `${row.name} (${row.nickname})` : row.name} · {row.date}. Oldest first. The real taps
            are never changed.
          </DialogDescription>
        </DialogHeader>
        {history.length === 0 ? (
          <p className="text-sm text-muted-foreground">No edits on this day.</p>
        ) : (
          <ul className="space-y-3">
            {history.map((c) => (
              <li key={c.id} className="rounded-md border p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{describe(c, fmt)}</span>
                  <Badge variant="outline">{c.action.toLowerCase()}</Badge>
                </div>
                <div className="text-muted-foreground mt-1">
                  {c.createdBy.name} · {when(c.createdAt)}
                </div>
                <div className="mt-1">“{c.reason}”</div>
              </li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
