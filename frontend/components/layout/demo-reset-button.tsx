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
 * Wipes the place's taps, activity times, Hours corrections and payroll and makes fresh ones.
 * People, cards, staff and other settings stay as they are. The server refuses non-demo places too.
 */
export function DemoResetButton({ tenant, role }: { tenant: Tenant | null; role?: string }) {
  const [open, setOpen] = useState(false)
  const queryClient = useQueryClient()

  const reset = useMutation({
    mutationFn: () => demoApi.reset(tenant!.id),
    onSuccess: (r) => {
      toast.success(
        `Demo data reset: ${r.created.taps} taps and ${r.created.activityEvents} activity events for ${r.people} people (${r.from} to ${r.to}).`,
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
              This deletes every tap, activity time, Hours edit and pay record of {tenant.name} and makes new
              made-up ones for its people. Sample pay rates and benefits go back to how they were. People, cards
              and staff stay as they are.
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
