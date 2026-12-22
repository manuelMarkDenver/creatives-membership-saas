'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { daysText } from '@/components/work-days/format'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { workDaysApi, type LeaveKind, type LeaveKindForm } from '@/lib/api/work-days'
import { apiError } from '@/lib/hooks/use-staff'
import { useWorkDaysAction, workDaysKey } from '@/lib/hooks/use-work-days'

const SIL: LeaveKindForm = { name: 'Service incentive leave', paid: true, daysPerYear: 5 }
const about = (k: LeaveKindForm) => `${k.paid ? 'Paid' : 'Not paid'} · ${k.daysPerYear === null ? 'no limit' : `${daysText(k.daysPerYear)} a year`}`
const AFTERWARDS = 'can be asked for up to 7 days afterwards'

/** The place's own kinds of leave. Nothing is there by default. */
export function LeaveKinds({ tenantId, readOnly }: { tenantId: string; readOnly: boolean }) {
  const { data, error } = useQuery({ queryKey: workDaysKey(tenantId, 'leave-kinds'), queryFn: workDaysApi.leaveKinds })
  const [open, setOpen] = useState<LeaveKind | 'new' | null>(null)
  const change = useWorkDaysAction((run: () => Promise<unknown>) => run(), 'Saved')
  const mayChange = !!data?.canChange && !readOnly
  const active = data?.kinds.filter((k) => !k.archived) ?? []
  const removed = data?.kinds.filter((k) => k.archived) ?? []
  const hasSil = data?.kinds.some((k) => k.name.toLowerCase() === SIL.name.toLowerCase())
  return (
    <section aria-label="Leave" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Leave</h2>
        {mayChange && (
          <Button variant="outline" onClick={() => setOpen('new')}>
            <Plus />
            Add a kind
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">Add someone&apos;s leave on Hours or on their own page.</p>
      {error ? (
        <p className="text-destructive">{apiError(error, 'Could not load the leave. Refresh the page to try again.')}</p>
      ) : !data ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : (
        <>
          {active.length > 0 && (
            <ul className="divide-y rounded-xl border bg-card">
              {active.map((k) => (
                <li key={k.id} className="flex items-center justify-between gap-2 px-4 py-2">
                  <span className="min-w-0">
                    <span className="block break-words font-semibold">{k.name}</span>
                    <span className="block text-sm text-muted-foreground">
                      {about(k)}
                      {k.askAfterwards && ` · ${AFTERWARDS}`}
                    </span>
                  </span>
                  {mayChange && (
                    <span className="flex shrink-0">
                      <Button size="icon" variant="ghost" aria-label={`Change ${k.name}`} title={`Change ${k.name}`} onClick={() => setOpen(k)}>
                        <Pencil />
                      </Button>
                      <Button
                        size="icon" variant="ghost" disabled={change.isPending} aria-label={`Remove ${k.name}`} title={`Remove ${k.name}`}
                        onClick={() => change.mutate(() => workDaysApi.changeLeaveKind(k.id, { archived: true }))}
                      >
                        <Trash2 />
                      </Button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {active.length === 0 && !mayChange && <p className="text-muted-foreground">No kinds of leave yet.</p>}
          {!hasSil && mayChange && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed p-4">
              <span className="min-w-0">
                <span className="block font-semibold">{SIL.name}</span>
                <span className="block text-sm text-muted-foreground">{about(SIL)}</span>
              </span>
              <Button disabled={change.isPending} aria-label={`Add ${SIL.name}`} onClick={() => change.mutate(() => workDaysApi.addLeaveKind(SIL))}>
                Add this
              </Button>
            </div>
          )}
          {removed.length > 0 && mayChange && (
            <details>
              <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-muted-foreground">
                Removed kinds ({removed.length})
              </summary>
              <ul className="divide-y rounded-xl border bg-card">
                {removed.map((k) => (
                  <li key={k.id} className="flex items-center justify-between gap-2 px-4 py-2">
                    <span className="min-w-0 break-words">{k.name}</span>
                    <Button
                      variant="outline" disabled={change.isPending} aria-label={`Bring back ${k.name}`}
                      onClick={() => change.mutate(() => workDaysApi.changeLeaveKind(k.id, { archived: false }))}
                    >
                      Bring back
                    </Button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      {open && <KindDialog kind={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </section>
  )
}

function KindDialog({ kind, onClose }: { kind: LeaveKind | null; onClose: () => void }) {
  const [name, setName] = useState(kind?.name ?? '')
  const [paid, setPaid] = useState(kind?.paid ?? true)
  const [days, setDays] = useState(kind?.daysPerYear == null ? '' : String(kind.daysPerYear))
  const [askAfterwards, setAskAfterwards] = useState(kind?.askAfterwards ?? false)
  const limit = days.trim() ? Number(days) : null
  const isWrong = limit !== null && !(limit >= 0.5 && limit <= 366 && Number.isInteger(limit * 2))
  const save = useWorkDaysAction(
    () => {
      const form = { name: name.trim(), paid, daysPerYear: limit, askAfterwards }
      return kind ? workDaysApi.changeLeaveKind(kind.id, form) : workDaysApi.addLeaveKind(form)
    },
    'Saved',
    onClose,
  )
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim() && !isWrong && !save.isPending) save.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>{kind ? `Change ${kind.name}` : 'Add a kind of leave'}</DialogTitle>
            <DialogDescription>
              {kind ? 'Leave that was added already stays paid or not paid as it was.' : 'Such as sick leave or vacation.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="kind-name">Name</Label>
            <Input id="kind-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="flex min-h-11 items-center justify-between gap-3">
            <Label htmlFor="kind-paid">Paid</Label>
            <Switch id="kind-paid" checked={paid} onCheckedChange={setPaid} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="kind-days">Days a year</Label>
            <Input id="kind-days" inputMode="decimal" placeholder="No limit" value={days} aria-invalid={isWrong} onChange={(e) => setDays(e.target.value)} />
            {isWrong && <p className="text-sm text-destructive">Type whole or half days, such as 5 or 7.5.</p>}
          </div>
          <div className="flex min-h-11 items-center justify-between gap-4">
            <Label htmlFor="kind-afterwards" className="block min-w-0 flex-1 leading-normal">
              Can be asked for afterwards
              <span className="block text-sm font-normal text-muted-foreground">On the leave page, for up to 7 days back. Good for sick days.</span>
            </Label>
            <Switch id="kind-afterwards" checked={askAfterwards} onCheckedChange={setAskAfterwards} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || isWrong || save.isPending}>
              {save.isPending ? 'Saving...' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
