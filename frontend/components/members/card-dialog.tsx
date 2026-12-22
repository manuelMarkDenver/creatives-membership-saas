'use client'

import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { activitiesApi } from '@/lib/api/activities'
import { membersApi } from '@/lib/api/gym-members'
import { nameOf, Person, usePeopleRights, usePersonAction } from '@/lib/hooks/use-people'
import { apiError } from '@/lib/hooks/use-staff'
import { usePlaceConfig } from '@/lib/place-types'

export type CardJob = 'ONBOARD' | 'REPLACE' | 'RECLAIM'

const TEXT: Record<CardJob, { title: string; about: string; done: string }> = {
  ONBOARD: {
    title: 'Give a card',
    about: 'Tap a new card on the tablet at their branch. You have 10 minutes once you start.',
    done: 'Card given',
  },
  REPLACE: {
    title: 'Replace the card',
    about: 'Their old card stops working. Tap a new card on the tablet at their branch. You have 10 minutes once you start.',
    done: 'New card given',
  },
  RECLAIM: {
    title: 'Take back the card',
    about: 'Tap their card on the tablet at their branch. It then stops working for them, and someone else can use it.',
    done: 'Card is free to use again',
  },
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Waits for a card to be tapped on the tablet. A branch can wait for only one card at a time. */
export function CardDialog({ person, job, onClose }: { person: Person; job: CardJob; onClose: () => void }) {
  const branchId = person.gymMemberProfile?.primaryBranchId ?? ''
  const { config } = usePlaceConfig()
  const { canManage } = usePeopleRights()
  const action = usePersonAction()
  // The tablet's Out button has the name the place gave it (a home may call it Sleep)
  const { data: activities } = useQuery({
    queryKey: ['activities'],
    queryFn: activitiesApi.list,
    enabled: job === 'RECLAIM' && config.features.activities && canManage, // the server refuses staff
    retry: false,
  })
  const outName = activities?.find((a) => a.kind === 'DEFAULT' && a.code === 'out')?.name
  const seen = useRef<{ expiresAt: number; card?: string | null } | null>(null)
  const [now, setNow] = useState(Date.now())

  const { data: pending, isLoading, isError, isFetching } = useQuery({
    queryKey: ['pending-assignment', branchId],
    queryFn: async () => (await membersApi.getPendingAssignment(branchId)) || null,
    enabled: !!branchId,
    refetchInterval: 1500,
    staleTime: 0,
    retry: false,
  })

  const mine = pending?.memberId === person.id ? pending : null
  const other = pending && !mine ? pending : null
  const kind = (mine?.purpose as CardJob) || job
  const text = TEXT[kind] ?? TEXT[job]
  const left = mine ? new Date(mine.expiresAt).getTime() - now : 0
  const over = !!mine && (!!mine.isExpired || left <= 0)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  // It was waiting for this person and now it isn't: the card was tapped, or someone stopped it.
  useEffect(() => {
    if (mine) {
      seen.current = { expiresAt: new Date(mine.expiresAt).getTime(), card: mine.expectedUidMasked }
      return
    }
    if (!seen.current || isFetching || isError || action.isPending) return
    const end = seen.current.card?.slice(-4)
    seen.current = null
    // mutateAsync, because this popup is closed before the answer comes.
    action
      .mutateAsync(async () => {
        const { cards } = (await membersApi.getMemberStatus(person.id)) as { cards: { uid: string; active: boolean }[] }
        // Taken back: that card is no longer theirs
        return kind === 'RECLAIM' ? !cards.some((c) => end && c.uid.endsWith(end)) : cards.some((c) => c.active)
      })
      .then((given) => (given ? toast.success(text.done) : toast.info('Stopped. No card was tapped.')))
      .catch(() => toast.info('Stopped waiting for a card.'))
    onClose()
  }, [mine, isFetching, isError, action, kind, onClose, person.id, text.done])

  const start = () =>
    action.mutate(
      () =>
        kind === 'RECLAIM'
          ? membersApi.restartPendingReclaim(person.id, branchId)
          : kind === 'REPLACE'
            ? membersApi.replaceCard(person.id)
            : membersApi.assignCardToMember(person.id),
      { onError: (error) => toast.error(apiError(error, 'Could not start')) },
    )

  const stop = () => {
    const wasMine = !!mine
    seen.current = null
    action.mutate(() => membersApi.cancelPendingAssignment(branchId), {
      onSuccess: () => {
        toast.info('Stopped')
        if (wasMine) onClose()
      },
      onError: (error) => toast.error(apiError(error, 'Could not stop it')),
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {text.title}: {nameOf(person)}
          </DialogTitle>
          <DialogDescription>
            {text.about}
            {/* Someone who is in gets the activity menu first; without a choice the tablet sends nothing */}
            {kind === 'RECLAIM' && config.features.activities && ` If the tablet shows a list, choose ${outName ? `“${outName}”` : 'the green button for leaving'}.`}
          </DialogDescription>
        </DialogHeader>

        {!branchId ? (
          <p className="text-destructive">They have no home branch, so no tablet can give them a card.</p>
        ) : isLoading ? (
          <p className="text-muted-foreground">Loading...</p>
        ) : isError ? (
          <p className="text-destructive">Could not check the tablet. Trying again...</p>
        ) : other ? (
          <p>
            This branch is already waiting for <strong>{other.memberName}</strong> to tap a card. Finish or stop that first.
          </p>
        ) : mine && over ? (
          <p className="text-amber-700 dark:text-amber-400">Time ran out before a card was tapped.</p>
        ) : mine ? (
          <div className="space-y-2 rounded-xl border bg-muted/50 p-4 text-center" aria-live="polite">
            <p className="font-semibold">Waiting for a tap on the tablet</p>
            <p className="text-3xl font-bold tabular-nums">{clock(left)}</p>
            {mine.expectedUidMasked && <p className="text-sm text-muted-foreground">Card {mine.expectedUidMasked}</p>}
            {mine.mismatch && (
              <p className="text-sm text-destructive">
                That was the wrong card ({mine.mismatch.tappedUidMasked || 'unknown'}). Tap{' '}
                {mine.mismatch.expectedUidMasked || 'their own card'}.
              </p>
            )}
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          {(mine || other) && (
            <Button variant="outline" disabled={action.isPending} onClick={stop}>
              Stop waiting
            </Button>
          )}
          {branchId && !isLoading && !isError && !other && (!mine || over) && (
            <Button disabled={action.isPending} onClick={start}>
              {over ? 'Start again' : 'Start'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
