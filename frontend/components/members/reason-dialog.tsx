'use client'

import { useState } from 'react'
import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { usePersonAction } from '@/lib/hooks/use-people'
import { apiError } from '@/lib/hooks/use-staff'

export interface ReasonAnswer {
  reason: string
  notes?: string
  ticked: boolean
}

/** Asks why, then does it. Mount it only while open. */
export function ReasonDialog<T>(props: {
  title: string
  about: string
  reasons: { value: string; label: string }[]
  /** An extra yes or no question. */
  tick?: string
  confirm: string
  danger?: boolean
  done: string
  run: (answer: ReasonAnswer) => Promise<T>
  onDone?: (result: T) => void
  onClose: () => void
}) {
  const action = usePersonAction<T>()
  const [reason, setReason] = useState('')
  const [notes, setNotes] = useState('')
  const [ticked, setTicked] = useState(false)
  const ready = !!reason && (reason !== 'OTHER' || !!notes.trim())

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!ready) return
    action.mutate(() => props.run({ reason, notes: notes.trim() || undefined, ticked }), {
      onSuccess: (result) => {
        toast.success(props.done)
        props.onClose()
        props.onDone?.(result)
      },
      onError: (error) => toast.error(apiError(error, 'That did not work. Try again.')),
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{props.title}</DialogTitle>
            <DialogDescription>{props.about}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="reason">Why?</Label>
            <Select value={reason} onValueChange={setReason}>
              <SelectTrigger id="reason" className="w-full">
                <SelectValue placeholder="Pick a reason" />
              </SelectTrigger>
              <SelectContent>
                {props.reasons.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="reason-notes">{reason === 'OTHER' ? 'What happened?' : 'Notes (optional)'}</Label>
            <Input id="reason-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          {props.tick && (
            <Label htmlFor="reason-tick" className="flex min-h-11 cursor-pointer items-center gap-3 font-normal">
              <Checkbox id="reason-tick" checked={ticked} onCheckedChange={(on) => setTicked(on === true)} />
              {props.tick}
            </Label>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={props.onClose}>
              Go back
            </Button>
            <Button type="submit" variant={props.danger ? 'destructive' : 'default'} disabled={!ready || action.isPending}>
              {props.confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
