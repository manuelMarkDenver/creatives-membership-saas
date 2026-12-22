'use client'

import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { staffPayApi, ThirteenthPayment, ThirteenthView } from '@/lib/api/staff-pay'
import { apiError } from '@/lib/hooks/use-staff'
import { count, fullDay, money } from '../format'

export function LockPayment({ view, onDone, onClose }: { view: ThirteenthView; onDone: () => void; onClose: () => void }) {
  const [paidOn, setPaidOn] = useState(view.today)
  const lock = useMutation({
    mutationFn: () => staffPayApi.lockThirteenth({ year: view.year, paidOn, fingerprint: view.fingerprint }),
    onSuccess: () => toast.success('Payment locked'),
    onError: (e) => toast.error(apiError(e, 'Could not lock the payment')),
    // Also when it was refused: the page may show old numbers
    onSettled: () => {
      onDone()
      onClose()
    },
  })
  const paid = view.people.filter((p) => !!p.now.centavos)
  const left = view.people.length - paid.length
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Lock this 13th month payment?</DialogTitle>
          <DialogDescription>
            The amounts are saved as they are now and count as paid. What is left stays for the next payment. You can reopen it with a reason.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            lock.mutate()
          }}
        >
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">People</dt>
            <dd className="text-right font-medium tabular-nums">{paid.length}</dd>
            <dt className="text-muted-foreground">Together</dt>
            <dd className="text-right font-medium tabular-nums">{money(view.totals.nowCentavos)}</dd>
          </dl>
          <div className="space-y-2">
            <Label htmlFor="paid-on">Date it is paid</Label>
            <Input id="paid-on" type="date" value={paidOn} min={`${view.year}-01-01`} max={`${view.year + 1}-12-31`} onChange={(e) => setPaidOn(e.target.value)} required />
          </div>
          {left > 0 && (
            <p className="text-sm text-amber-700 dark:text-amber-400">{count(left, 'person is', 'people are')} not in this payment: nothing to pay, or not known yet.</p>
          )}
          <p className="text-sm text-muted-foreground">{view.notIncluded}</p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Not yet
            </Button>
            <Button type="submit" disabled={!paidOn || lock.isPending}>
              {lock.isPending ? 'Saving...' : 'Lock payment'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ReopenPayment({ payment, onDone, onClose }: { payment: ThirteenthPayment; onDone: () => void; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const reopen = useMutation({
    mutationFn: () => staffPayApi.reopenThirteenth(payment.id, reason.trim()),
    onSuccess: () => {
      toast.success('Reopened. It no longer counts as paid.')
      onClose()
    },
    onError: (e) => toast.error(apiError(e, 'Could not reopen')),
    onSettled: onDone,
  })
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reopen the payment of {fullDay(payment.paidOn)}</DialogTitle>
          <DialogDescription>
            Its {money(payment.totalCentavos)} no longer counts as paid until you lock a payment again. The locked numbers are kept, with your name and reason.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (reason.trim()) reopen.mutate()
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="reopen-payment">Reason</Label>
            <Input id="reopen-payment" value={reason} maxLength={200} placeholder="e.g. An amount was wrong" onChange={(e) => setReason(e.target.value)} autoFocus />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Close
            </Button>
            <Button type="submit" disabled={!reason.trim() || reopen.isPending}>
              {reopen.isPending ? 'Saving...' : 'Reopen'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
