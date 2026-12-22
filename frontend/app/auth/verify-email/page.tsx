'use client'

import { Suspense, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { AuthCard } from '@/components/auth/auth-card'
import { ResendLink } from '@/components/auth/resend-link'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { authApi } from '@/lib/api/client'
import { useStartSession } from '@/lib/auth/use-start-session'

/** The link in the "confirm your email" message. It also signs the new owner in. */
export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<AuthCard title="Confirming your email..." />}>
      <VerifyEmail />
    </Suspense>
  )
}

function VerifyEmail() {
  const router = useRouter()
  const token = useSearchParams().get('token')
  const startSession = useStartSession()
  const started = useRef(false)
  const [failed, setFailed] = useState(false)
  const [email, setEmail] = useState('')

  useEffect(() => {
    if (started.current) return
    started.current = true
    const confirm = async () => {
      if (!token) throw new Error('No link')
      const result = await authApi.verifyEmail(token)
      if (!result.data?.token) throw new Error('Not confirmed')
      startSession(result.data.user, result.data.token)
      // Needed for the first step, where they pick a password
      if (result.verificationToken) localStorage.setItem('verification_token', result.verificationToken)
      router.replace('/dashboard')
    }
    confirm().catch(() => setFailed(true))
  }, [token, router, startSession])

  if (!failed) return <AuthCard title="Confirming your email..." />
  return (
    <AuthCard title="This link doesn’t work">
      <p className="text-muted-foreground">It may be too old, or already used. Get a new one, or sign in.</p>
      <div className="space-y-1.5">
        <Label htmlFor="email">Your email</Label>
        <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <ResendLink email={email.trim()} />
      <Link href="/auth/login" className="flex min-h-11 items-center justify-center font-semibold text-accent-foreground underline">
        Back to sign in
      </Link>
    </AuthCard>
  )
}
