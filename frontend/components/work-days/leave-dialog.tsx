'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { workDaysApi } from '@/lib/api/work-days'
import { apiError } from '@/lib/hooks/use-staff'
import { useWorkDaysAction, workDaysKey } from '@/lib/hooks/use-work-days'
import { daysText, dayText } from './format'

/** Leave for one person. The server says which days it takes and what is left before anything is saved. */
export function LeaveDialog(props: {
  tenantId: string
  /** With more than one, it asks who. */
  people: { id: string; name: string }[]
  start: { memberId: string; date: string }
  onClose: () => void
}) {
  const { tenantId, people, onClose } = props
  const [memberId, setMemberId] = useState(props.start.memberId)
  const [pickedKind, setPickedKind] = useState('')
  const [from, setFrom] = useState(props.start.date)
  const [to, setTo] = useState(props.start.date)
  const [half, setHalf] = useState(false)
  const [note, setNote] = useState('')
  const kinds = useQuery({ queryKey: workDaysKey(tenantId, 'leave-kinds'), queryFn: workDaysApi.leaveKinds })
  const active = kinds.data?.kinds.filter((k) => !k.archived) ?? []
  const kindId = pickedKind || (active.length === 1 ? active[0].id : '')
  const filled = !!memberId && !!kindId && !!from && !!to && from <= to
  const form = { memberId, kindId, from, to, half }
  const preview = useQuery({
    queryKey: workDaysKey(tenantId, 'leave-preview', form),
    queryFn: () => workDaysApi.previewLeave(form),
    enabled: filled,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  })
  const save = useWorkDaysAction(() => workDaysApi.addLeave({ ...form, note: note.trim() }), 'Leave added', onClose)
  const look = preview.data
  const none = kinds.isSuccess && active.length === 0

  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (filled && look && !preview.isFetching && !save.isPending) save.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>Add leave{people.length === 1 && ` for ${people[0].name}`}</DialogTitle>
            <DialogDescription>Only their working days count. Rest days and holidays in between take nothing.</DialogDescription>
          </DialogHeader>
          {none ? (
            <p>There are no kinds of leave yet. The owner adds them in Settings, under Schedules and leave.</p>
          ) : (
            <>
              {people.length !== 1 && (
                <div className="space-y-1.5">
                  <Label htmlFor="leave-person">Person</Label>
                  <Select value={memberId} onValueChange={setMemberId}>
                    <SelectTrigger id="leave-person" className="w-full">
                      <SelectValue placeholder="Pick one" />
                    </SelectTrigger>
                    <SelectContent>
                      {people.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="leave-kind">Leave</Label>
                <Select value={kindId} onValueChange={setPickedKind}>
                  <SelectTrigger id="leave-kind" className="w-full">
                    <SelectValue placeholder="Pick one" />
                  </SelectTrigger>
                  <SelectContent>
                    {active.map((k) => (
                      <SelectItem key={k.id} value={k.id}>
                        {k.name} ({k.paid ? 'paid' : 'not paid'})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="leave-from">First day</Label>
                  <Input
                    id="leave-from" type="date" value={from}
                    onChange={(e) => {
                      if (!to || to < e.target.value || to === from) setTo(e.target.value)
                      setFrom(e.target.value)
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="leave-to">Last day</Label>
                  <Input id="leave-to" type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} />
                </div>
              </div>
              <div className="flex gap-2" role="group" aria-label="How much of each day">
                {[false, true].map((h) => (
                  <Button key={String(h)} type="button" className="flex-1" variant={half === h ? 'secondary' : 'outline'} aria-pressed={half === h} onClick={() => setHalf(h)}>
                    {h ? 'Half day' : 'Whole day'}
                  </Button>
                ))}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="leave-note">Note (optional)</Label>
                <Input id="leave-note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
              </div>
              {filled && (
                <div aria-live="polite" className="space-y-2 text-sm">
                  {preview.error ? (
                    <p className="text-destructive">{apiError(preview.error, 'Could not check these days. Try again.')}</p>
                  ) : !look ? (
                    <p className="text-muted-foreground">Checking...</p>
                  ) : (
                    <>
                      <p>
                        Takes <span className="font-semibold">{daysText(look.days)}</span>
                        {look.dates.length === 1 ? `: ${dayText(look.dates[0])}` : ''}.
                        {look.balances.map((b) => (b.left !== null && b.left >= 0 ? ` ${daysText(b.left)} left in ${b.year}.` : ''))}
                      </p>
                      {look.warnings.map((w) => (
                        <p key={w} className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
                          {w} You can still add it.
                        </p>
                      ))}
                    </>
                  )}
                </div>
              )}
            </>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
              {none ? 'Close' : 'Cancel'}
            </Button>
            {!none && (
              <Button type="submit" disabled={!filled || !look || preview.isFetching || save.isPending}>
                {save.isPending ? 'Saving...' : 'Add leave'}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
