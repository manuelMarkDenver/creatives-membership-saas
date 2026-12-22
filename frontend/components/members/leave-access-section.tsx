'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { EditPersonDialog } from '@/components/members/edit-person-dialog'
import { Section } from '@/components/members/section'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { leaveRequestsApi, type GivenCode, type LeaveAccess } from '@/lib/api/leave-requests'
import { requestsKey } from '@/lib/hooks/use-leave-requests'
import { nameOf, type Person } from '@/lib/hooks/use-people'
import { apiError } from '@/lib/hooks/use-staff'
import { manilaDate, manilaTime } from '@/lib/utils/manila-day'

const when = (at: string) => `${manilaDate(at)}, ${manilaTime(at)}`

const about = ({ state, codeExpiresAt, given }: LeaveAccess) => {
  if (state === 'PIN') return `Has a PIN and can ask for leave.`
  if (state === 'CODE') return `Has a one-time code from ${given?.by ?? 'someone'}, and no PIN yet. The code works until ${when(codeExpiresAt!)}.`
  if (state === 'CODE_OVER') return 'The one-time code was not used in time. Give a new one.'
  return 'No access yet.'
}

/** Lets someone use the place's leave page. Only where that page is on. Nobody can see a PIN, here or anywhere. */
export function LeaveAccessSection({ tenantId, person, canChange }: { tenantId: string | null; person: Person; canChange: boolean }) {
  const queryClient = useQueryClient()
  const profile = person.gymMemberProfile
  const { data } = useQuery({
    queryKey: requestsKey(tenantId, 'access', person.id, profile?.externalMemberId, profile?.flexibleHours),
    queryFn: () => leaveRequestsApi.access(person.id),
    retry: false,
  })
  const [open, setOpen] = useState<'again' | 'remove' | 'edit' | null>(null)
  const [given, setGiven] = useState<GivenCode | null>(null)
  const refresh = () => queryClient.invalidateQueries({ queryKey: requestsKey(tenantId, 'access') })
  const failed = (e: unknown) => toast.error(apiError(e, 'That did not work. Try again.'))
  // Its answer is only kept here, until the box is closed
  const give = useMutation({
    mutationFn: () => leaveRequestsApi.giveCode(person.id),
    gcTime: 0,
    onSuccess: (code) => {
      setOpen(null)
      setGiven(code)
    },
    onError: failed,
    onSettled: refresh,
  })
  const remove = useMutation({
    mutationFn: () => leaveRequestsApi.removeAccess(person.id),
    onSuccess: () => {
      setOpen(null)
      toast.success('Access removed')
    },
    onError: failed,
    onSettled: refresh,
  })
  if (!data?.isOn || data.flexible) return null
  const name = nameOf(person)
  const close = (o: boolean) => !o && !give.isPending && !remove.isPending && setOpen(null)

  return (
    <Section title="Leave page access">
      {!data.employeeCode ? (
        <>
          <p>To use the leave page, {name} needs an employee code first.</p>
          {canChange && (
            <Button variant="outline" onClick={() => setOpen('edit')}>
              Set the employee code
            </Button>
          )}
        </>
      ) : !data.isHere ? (
        <p className="text-muted-foreground">Their last day is over, so they can&apos;t use the leave page.</p>
      ) : (
        <>
          <p>{about(data)}</p>
          {canChange && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={give.isPending} onClick={() => (data.state === 'PIN' ? setOpen('again') : give.mutate())}>
                {data.state === 'NONE' ? 'Give a one-time code' : 'New one-time code'}
              </Button>
              {data.state !== 'NONE' && (
                <Button variant="outline" disabled={give.isPending} onClick={() => setOpen('remove')}>
                  Remove access
                </Button>
              )}
            </div>
          )}
          <p className="text-sm text-muted-foreground">
            The link is in{' '}
            <Link href="/settings/work-days" className="font-semibold text-accent-foreground underline">
              Schedules and leave
            </Link>
            .
          </p>
        </>
      )}
      {open === 'edit' && <EditPersonDialog person={person} onClose={() => setOpen(null)} />}
      {open === 'again' && (
        <Ask
          title={`New one-time code for ${name}?`} about="Their PIN stops working right away. They pick a new one with the code."
          confirm="Give a new code" busy={give.isPending} onYes={() => give.mutate()} onOpenChange={close}
        />
      )}
      {open === 'remove' && (
        <Ask
          title={`Remove access of ${name}?`} about="They can't open the leave page any more. Their requests and leave stay."
          confirm="Remove access" danger busy={remove.isPending} onYes={() => remove.mutate()} onOpenChange={close}
        />
      )}
      {given && (
        <Dialog open onOpenChange={(o) => !o && setGiven(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>One-time code for {name}</DialogTitle>
              <DialogDescription>Write it down now. You can&apos;t see it again after closing this.</DialogDescription>
            </DialogHeader>
            <p className="rounded-lg bg-muted py-5 text-center font-mono text-3xl font-bold tracking-widest">{given.oneTimeCode}</p>
            <p>
              Employee code: <span className="font-semibold">{given.employeeCode}</span>
            </p>
            <p className="text-sm text-muted-foreground">
              Hand it to them yourself. On the leave page they press &quot;Use a one-time code&quot; and pick their own PIN. It works once, until {when(given.expiresAt)}.
            </p>
            <DialogFooter>
              <Button onClick={() => setGiven(null)}>Close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Section>
  )
}

function Ask(props: { title: string; about: string; confirm: string; danger?: boolean; busy: boolean; onYes: () => void; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>{props.about}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={props.busy} onClick={() => props.onOpenChange(false)}>
            Go back
          </Button>
          <Button variant={props.danger ? 'destructive' : 'default'} disabled={props.busy} onClick={props.onYes}>
            {props.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
