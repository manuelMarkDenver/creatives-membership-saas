'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { WorkSchedule } from '@/lib/api/work-days'
import { useWorkDaysAction } from '@/lib/hooks/use-work-days'
import { scheduleName, weekLines } from './format'

export const USUAL = 'usual'
const NONE = 'none'

/** Which schedule from which day on: for the place (the usual one) or for one person. */
export function PickScheduleDialog(props: {
  title: string
  schedules: WorkSchedule[]
  /** What they have now: an id, 'usual' or null. */
  value: string | null
  today: string
  /** For a person: the place's usual one can be picked. */
  usualId?: string | null
  save: (pick: { scheduleId: string | null; followsUsual: boolean; startsOn: string }) => Promise<unknown>
  onClose: () => void
}) {
  const { schedules, today, usualId, onClose } = props
  const [pick, setPick] = useState(props.value ?? NONE)
  const [from, setFrom] = useState(today)
  const save = useWorkDaysAction(
    () => props.save({ scheduleId: pick === USUAL || pick === NONE ? null : pick, followsUsual: pick === USUAL, startsOn: from }),
    'Saved',
    onClose,
  )
  const shown = schedules.find((s) => s.id === (pick === USUAL ? usualId : pick))
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (from && !save.isPending) save.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>{props.title}</DialogTitle>
            <DialogDescription>It counts from the day you pick. Earlier days keep the schedule they had.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="pick-schedule">Schedule</Label>
            <Select value={pick} onValueChange={setPick}>
              <SelectTrigger id="pick-schedule" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {usualId !== undefined && <SelectItem value={USUAL}>The usual one ({scheduleName(schedules, usualId)})</SelectItem>}
                {schedules
                  .filter((s) => !s.archived)
                  .map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                <SelectItem value={NONE}>No schedule</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground">
              {shown?.now ? weekLines(shown.now.days).join('. ') : 'Nothing is marked on Hours.'}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pick-from">From</Label>
            <Input id="pick-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!from || save.isPending}>
              {save.isPending ? 'Saving...' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
