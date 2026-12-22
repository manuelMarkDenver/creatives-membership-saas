'use client'

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { hoursApi, HoursCorrectionItem, HoursPerson, HoursRow } from '@/lib/api/hours'
import { addDays } from '@/lib/utils/manila-day'
import { apiError } from './corrections'
import { displayName, formatDuration } from './format'

export interface BreakOption {
  id: string
  name: string
  paid: boolean
}

const NONE = 'none'
const isTime = (t: string) => /^\d{2}:\d{2}$/.test(t)

/** Hours for a day without any taps, for example a forgotten card. Saved as corrections, so with a reason and a history. */
export function AddDayDialog(props: {
  people: HoursPerson[]
  /** The person and day to start with, '' to ask. */
  start: { memberId: string; date: string }
  today: string
  utcOffset: string
  branches: { id: string; name: string }[]
  /** The days on the page, to tell early that one has hours. The server checks every day. */
  rows: HoursRow[]
  worksShifts: (person: HoursPerson) => boolean
  /** What they can have during the day: the same as on the tablet. */
  breaksOf: (person: HoursPerson) => BreakOption[]
  onClose: () => void
  onAdded: (date: string) => void
}) {
  const { people, today, utcOffset, branches } = props
  const queryClient = useQueryClient()
  const [memberId, setMemberId] = useState(props.start.memberId)
  const [date, setDate] = useState(props.start.date)
  const [pickedBranch, setPickedBranch] = useState('')
  const [timeIn, setTimeIn] = useState('')
  const [timeOut, setTimeOut] = useState('')
  const [breakId, setBreakId] = useState(NONE)
  const [breakStart, setBreakStart] = useState('')
  const [breakEnd, setBreakEnd] = useState('')
  const [reason, setReason] = useState('')

  const person = people.find((p) => p.id === memberId)
  const home = branches.find((b) => b.id === person?.branchId)?.id
  const branchId = pickedBranch || home || branches[0]?.id || ''
  const breaks = person ? props.breaksOf(person) : []
  const pickedBreak = breaks.find((b) => b.id === breakId)

  // A shift can end the next morning: before noon and earlier than it began is the day after.
  const nextDay = (t: string) => !!person && props.worksShifts(person) && isTime(timeIn) && t < timeIn && t < '12:00'
  const at = (t: string) => new Date(`${nextDay(t) ? addDays(date, 1) : date}T${t}:00${utcOffset}`).getTime()

  const hasHours = !!person && props.rows.some((r) => r.memberId === memberId && r.date === date && r.tapCount > 0)
  const stillIn = date === today && !timeOut && !pickedBreak
  let problem = ''
  if (hasHours) problem = 'They have hours on this day already. Open the day in the list to change it.'
  else if (date && date > today) problem = 'The day is in the future.'
  else if (date && isTime(timeIn) && isTime(timeOut) && at(timeOut) <= at(timeIn)) problem = 'Time out must be after time in.'
  else if (date && pickedBreak && [timeIn, timeOut, breakStart, breakEnd].every(isTime)) {
    if (at(breakEnd) <= at(breakStart)) problem = `${pickedBreak.name} must end after it starts.`
    else if (at(breakStart) < at(timeIn) || at(breakEnd) > at(timeOut)) problem = `${pickedBreak.name} must be between time in and time out.`
  }
  const filled =
    !!person && !!date && !!branchId && isTime(timeIn) && (isTime(timeOut) || stillIn) &&
    (!pickedBreak || (isTime(breakStart) && isTime(breakEnd)))
  const ready = filled && !problem && !!reason.trim()

  const total = filled && !problem && isTime(timeOut) ? (at(timeOut) - at(timeIn)) / 1000 : 0
  const unpaid = total && pickedBreak && !pickedBreak.paid ? (at(breakEnd) - at(breakStart)) / 1000 : 0

  const save = useMutation({
    mutationFn: () => {
      const add = (kind: HoursCorrectionItem['kind'], t: string, activityId?: string): HoursCorrectionItem => ({
        action: 'ADD',
        kind,
        branchId,
        at: new Date(at(t)).toISOString(),
        ...(activityId && { activityId }),
      })
      return hoursApi.correct({
        memberId,
        date,
        newDay: true,
        reason: reason.trim(),
        items: [
          add('TAP', timeIn),
          ...(timeOut ? [add('TAP', timeOut)] : []),
          ...(pickedBreak
            ? [add('ACTIVITY_START', breakStart, pickedBreak.id), add('ACTIVITY_END', breakEnd, pickedBreak.id)]
            : []),
        ],
      })
    },
    onSuccess: () => {
      toast.success('Saved. The day is marked edited.')
      queryClient.invalidateQueries({ queryKey: ['hours'] })
      props.onAdded(date)
      props.onClose()
    },
    onError: (e) => toast.error(apiError(e, 'Could not save the hours')),
  })

  const time = (id: string, label: string, value: string, set: (v: string) => void) => (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="time" value={value} onChange={(e) => set(e.target.value)} />
    </div>
  )

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add time</DialogTitle>
          <DialogDescription>
            For a day without taps, such as a forgotten card. Your name and reason are saved with it.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready && !save.isPending) save.mutate()
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <Label htmlFor="add-day-person">Person</Label>
              <Select
                value={memberId}
                onValueChange={(id) => {
                  setMemberId(id)
                  setPickedBranch('')
                  setBreakId(NONE)
                }}
              >
                <SelectTrigger id="add-day-person" className="w-full">
                  <SelectValue placeholder="Pick one" />
                </SelectTrigger>
                <SelectContent>
                  {people.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {displayName(p)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="add-day-date">Day</Label>
              <Input id="add-day-date" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          {branches.length > 1 && (
            <div className="space-y-2">
              <Label htmlFor="add-day-branch">Branch</Label>
              <Select value={branchId} onValueChange={setPickedBranch}>
                <SelectTrigger id="add-day-branch" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {branches.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="grid grid-cols-2 gap-4">
            {time('add-day-in', 'Time in', timeIn, setTimeIn)}
            {time('add-day-out', date === today ? 'Time out (if they left)' : 'Time out', timeOut, setTimeOut)}
          </div>
          {breaks.length > 0 && (
            <div className="space-y-2">
              <Label htmlFor="add-day-break">Break (optional)</Label>
              <Select value={breakId} onValueChange={setBreakId}>
                <SelectTrigger id="add-day-break" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>No break</SelectItem>
                  {breaks.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                      {!b.paid && ' (not paid)'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {pickedBreak && (
            <div className="grid grid-cols-2 gap-4">
              {time('add-day-break-start', 'Break start', breakStart, setBreakStart)}
              {time('add-day-break-end', 'Break end', breakEnd, setBreakEnd)}
            </div>
          )}
          {problem ? (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          ) : (
            total > 0 && (
              <p className="text-sm text-muted-foreground">
                <span className="font-semibold text-foreground">{formatDuration(total - unpaid)}</span>
                {unpaid > 0 && ` paid of ${formatDuration(total)}`}
                {nextDay(timeOut) && ', until the next morning'}
              </p>
            )
          )}
          <div className="space-y-2">
            <Label htmlFor="add-day-reason">Reason</Label>
            <Input
              id="add-day-reason"
              value={reason}
              maxLength={200}
              placeholder="e.g. Forgot their card"
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={props.onClose}>
              Close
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
