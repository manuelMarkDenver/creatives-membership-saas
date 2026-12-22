'use client'

import { Suspense, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { AuthCard } from '@/components/auth/auth-card'
import { Button } from '@/components/ui/button'
import { useStartSession } from '@/lib/auth/use-start-session'

/** Google sends people back here with their sign-in. New owners get the first-time steps next. */
export default function AuthSuccessPage() {
  return (
    <Suspense fallback={<AuthCard title="Signing you in..." />}>
      <AuthSuccess />
    </Suspense>
  )
}

function AuthSuccess() {
  const router = useRouter()
  const token = useSearchParams().get('token')
  const startSession = useStartSession()
  const started = useRef(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    const signIn = async () => {
      if (!token) throw new Error('No sign-in in this address')
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const { user } = await res.json()
      if (!res.ok || !user) throw new Error('Sign-in refused')
      startSession(user, token)
      router.replace('/dashboard')
    }
    signIn().catch(() => setFailed(true))
  }, [token, router, startSession])

  if (!failed) return <AuthCard title="Signing you in..." />
  return (
    <AuthCard title="Could not sign you in">
      <p className="text-muted-foreground">Try again from the start.</p>
      <Button asChild className="w-full">
        <Link href="/auth/login">Back to sign in</Link>
      </Button>
    </AuthCard>
  )
}
