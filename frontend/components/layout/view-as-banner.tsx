'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Eye, LockOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { viewAsApi } from '@/lib/api/view-as'
import { getViewAs, leaveViewAs, saveViewAsSession, type ViewAsSession } from '@/lib/auth/view-as'
import { apiError } from '@/lib/hooks/use-staff'

const ACTIVITY = ['mousemove', 'keydown', 'click', 'touchstart', 'scroll'] as const
const REPORT_EVERY_MS = 30 * 1000
const MIN_REASON = 10

const secondsUntil = (iso: string) => Math.max(0, Math.floor((new Date(iso).getTime() - Date.now()) / 1000))
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

/** On every page while a super admin views a place as its owner. The owner never sees it. */
export function ViewAsBanner() {
  const [viewing] = useState(getViewAs)
  const [session, setSession] = useState<ViewAsSession | null>(viewing?.session ?? null)
  const [left, setLeft] = useState(() => (viewing ? secondsUntil(viewing.session.expiresAt) : 0))
  const [asking, setAsking] = useState(false)
  const [exiting, setExiting] = useState(false)
  const active = useRef(false)

  const update = useCallback((next: ViewAsSession) => {
    saveViewAsSession(next)
    setSession(next)
  }, [])

  // Only a person moves the idle time, never a page that refreshes itself. When the server says the
  // session is over, the API client goes back to the admin.
  useEffect(() => {
    if (!viewing) return
    const seen = () => {
      active.current = true
    }
    ACTIVITY.forEach((name) => window.addEventListener(name, seen, { passive: true }))
    const timer = setInterval(() => {
      if (!active.current) return
      active.current = false
      viewAsApi.stillHere().then(update, () => {})
    }, REPORT_EVERY_MS)
    return () => {
      ACTIVITY.forEach((name) => window.removeEventListener(name, seen))
      clearInterval(timer)
    }
  }, [viewing, update])

  useEffect(() => {
    if (!session) return
    let checked = false
    const tick = () => {
      const seconds = secondsUntil(session.expiresAt)
      setLeft(seconds)
      // Another tab may have kept it open: ask before leaving
      if (seconds === 0 && !checked) {
        checked = true
        viewAsApi.current().then(update, () => {})
      }
    }
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [session, update])

  if (!viewing || !session) return null
  const full = session.mode === 'FULL'

  const exit = async () => {
    setExiting(true)
    // Leaves even if the server can't be reached; the session then ends by itself
    await viewAsApi.end().catch(() => {})
    leaveViewAs()
  }

  return (
    <div
      role="status"
      className={`flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2 text-sm sm:px-6 lg:px-8 ${
        full
          ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200'
          : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200'
      }`}
    >
      {full ? <LockOpen className="h-4 w-4 shrink-0" /> : <Eye className="h-4 w-4 shrink-0" />}
      <p className="min-w-0 flex-1 break-words">
        <span className="font-semibold">Viewing {viewing.place.name} as its owner</span> ·{' '}
        {full ? 'Full access' : 'View only'} · <span aria-hidden>ends in {clock(left)} if idle</span>
      </p>
      <div className="flex gap-2">
        {!full && (
          <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
            Full access
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={exit} disabled={exiting}>
          {exiting ? 'Leaving...' : 'Exit'}
        </Button>
      </div>
      {asking && <FullAccessDialog onClose={() => setAsking(false)} onDone={update} />}
    </div>
  )
}

function FullAccessDialog({ onClose, onDone }: { onClose: () => void; onDone: (session: ViewAsSession) => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const ready = reason.trim().length >= MIN_REASON

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!ready) return
    setBusy(true)
    setProblem('')
    try {
      onDone(await viewAsApi.fullAccess(reason.trim()))
      onClose()
    } catch (error) {
      setProblem(apiError(error, 'Could not switch. Try again.'))
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={save} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Switch to full access</DialogTitle>
            <DialogDescription>
              You can then change this place&apos;s real data, except its billing. The reason is recorded.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="full-access-reason">Reason</Label>
            <Textarea
              id="full-access-reason"
              rows={3}
              maxLength={500}
              autoFocus
              value={reason}
              placeholder="The owner asked me to..."
              onChange={(e) => setReason(e.target.value)}
            />
            <p className="text-sm text-muted-foreground">At least {MIN_REASON} characters.</p>
          </div>
          {problem && (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || busy}>
              {busy ? 'Switching...' : 'Switch'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
