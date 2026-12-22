'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { Logo } from '@/components/auth/auth-card'
import { Button } from '@/components/ui/button'
import { LeavePageError, leavePageApi } from '@/lib/api/leave-page'
import { APP_NAME } from '@/lib/branding'
import { MyLeavePage } from './my-leave'
import { SignIn } from './sign-in'

/** Phones here are often shared, so nobody stays signed in for long. */
const IDLE_MS = 3 * 60 * 1000

/**
 * Where people ask for leave: the link of their place, then their employee code and PIN. The sign-in is only kept in
 * memory: closing or reloading the page ends it.
 */
export default function LeavePage() {
  const { token: link } = useParams<{ token: string }>()
  const [placeName, setPlaceName] = useState<string | null>(null)
  const [problem, setProblem] = useState<LeavePageError | null>(null)
  const [session, setSession] = useState<{ token: string; until: number } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(() => {
    setProblem(null)
    leavePageApi.place(link).then(
      (p) => setPlaceName(p.placeName),
      (e: LeavePageError) => setProblem(e),
    )
  }, [link])
  useEffect(load, [load])

  const signOut = useCallback((why: string | null = null) => {
    setSession(null)
    setNotice(why)
    window.scrollTo(0, 0)
  }, [])
  useSignOutWhenIdle(session?.until ?? null, signOut)

  const gone = problem?.status === 404
  return (
    <main className="flex min-h-screen flex-col items-center bg-muted/40 p-4 sm:justify-center sm:p-6">
      <div className="w-full max-w-md space-y-6 py-6">
        <div className="flex justify-center">
          <Logo className="h-12" />
        </div>
        <div className="rounded-xl border bg-card p-5 sm:p-6">
          {problem ? (
            <div className="space-y-4 text-center">
              <h1 className="text-xl font-bold">{gone ? 'This page is not in use' : 'Could not load this'}</h1>
              <p className="text-muted-foreground">{gone ? 'Ask your manager for the right link.' : problem.message}</p>
              {!gone && (
                <Button className="min-h-11" onClick={load}>
                  Try again
                </Button>
              )}
            </div>
          ) : !placeName ? (
            <p className="text-center text-muted-foreground">Loading... This can take a minute.</p>
          ) : session ? (
            <MyLeavePage
              link={link}
              token={session.token}
              placeName={placeName}
              onDone={() => signOut('You are signed out.')}
              onEnded={(e) => (e.status === 404 ? setProblem(e) : signOut('Please sign in again.'))}
            />
          ) : (
            <SignIn
              link={link}
              placeName={placeName}
              notice={notice}
              onSignedIn={({ token, minutes }) => {
                setNotice(null)
                setSession({ token, until: Date.now() + minutes * 60_000 })
              }}
            />
          )}
        </div>
        <p className="text-center text-sm text-muted-foreground">
          © {new Date().getFullYear()} {APP_NAME}
        </p>
      </div>
    </main>
  )
}

/** Signs out after a few minutes without a touch or key, when the sign-in is over, and when the page comes back with "Back". */
function useSignOutWhenIdle(until: number | null, signOut: (why: string) => void) {
  const lastTouch = useRef(0)
  useEffect(() => {
    if (until === null) return
    lastTouch.current = Date.now()
    const touched = () => {
      lastTouch.current = Date.now()
    }
    // Timers sleep while a phone does, so it goes by the clock and looks again when the page is back in sight
    const look = () => {
      if (Date.now() >= until) signOut('Your time was over. Please sign in again.')
      else if (Date.now() - lastTouch.current >= IDLE_MS) signOut('You were signed out because nothing happened for a few minutes.')
    }
    const back = (e: PageTransitionEvent) => e.persisted && signOut('Please sign in again.')
    const timer = setInterval(look, 5000)
    const touches = ['pointerdown', 'keydown', 'scroll'] as const
    // Looked at before the touch counts, or waking the phone with a tap would keep an old sign-in
    const onTouch = () => {
      look()
      touched()
    }
    for (const t of touches) window.addEventListener(t, onTouch, { capture: true, passive: true })
    document.addEventListener('visibilitychange', look)
    window.addEventListener('pageshow', back)
    return () => {
      clearInterval(timer)
      for (const t of touches) window.removeEventListener(t, onTouch, { capture: true })
      document.removeEventListener('visibilitychange', look)
      window.removeEventListener('pageshow', back)
    }
  }, [until, signOut])
}
