'use client'

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { demoApi } from '@/lib/api/demo'
import { Tenant } from '@/types'

function apiError(error: unknown, fallback: string): string {
  const message = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message
  return Array.isArray(message) ? message.join(', ') : message || fallback
}

/**
 * "Reset demo data" for a demo place (Tenant.isDemo). Super admins only; renders nothing otherwise.
 * Fills every page of the place again with made-up data, up to this moment. People added by hand, given
 * cards and logins stay. The server refuses non-demo places too.
 */
export function DemoResetButton({ tenant, role }: { tenant: Tenant | null; role?: string }) {
  const [open, setOpen] = useState(false)
  const queryClient = useQueryClient()

  const reset = useMutation({
    mutationFn: () => demoApi.reset(tenant!.id),
    onSuccess: (r) => {
      toast.success(
        [
          `Demo data is fresh: ${r.created.taps} taps of ${r.people} people`,
          r.passes ? `${r.passes} passes sold` : '',
          r.walkIns ? `${r.walkIns} walk-ins` : '',
          r.lockedPeriods ? `${r.lockedPeriods} pay periods locked` : '',
        ]
          .filter(Boolean)
          .join(', ') + '.',
      )
      if (r.holidaysToConfirm?.length)
        toast.warn(
          `The holidays of ${r.holidaysToConfirm.join(' and ')} are not confirmed yet, so they pay nothing here. Confirm them under Holidays, then reset again.`,
          { autoClose: false },
        )
      // Everything on screen may show the old history (Hours, dashboard, members' last visit).
      queryClient.invalidateQueries()
      setOpen(false)
    },
    onError: (e) => toast.error(apiError(e, 'Could not reset the demo data')),
  })

  if (!tenant?.isDemo || role !== 'SUPER_ADMIN') return null

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} className="flex-shrink-0">
        <RotateCcw className="h-4 w-4 sm:mr-2" />
        <span className="hidden sm:inline">Reset demo data</span>
      </Button>
      <Dialog open={open} onOpenChange={(o) => !reset.isPending && setOpen(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset demo data?</DialogTitle>
            <DialogDescription>
              This fills {tenant.name} with fresh made-up data up to now: taps, passes, payments, walk-ins, schedules,
              leave and pay. Changes to those are lost. People you added, cards you gave and logins stay. Do it shortly
              before you show it, so today has taps too. It can take a minute.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={reset.isPending}>
              Keep it
            </Button>
            <Button type="button" variant="destructive" onClick={() => reset.mutate()} disabled={reset.isPending}>
              {reset.isPending ? 'Resetting…' : 'Reset demo data'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
