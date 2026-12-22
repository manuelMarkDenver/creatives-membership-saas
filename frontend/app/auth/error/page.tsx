'use client'

import { Suspense } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { AuthCard } from '@/components/auth/auth-card'
import { Button } from '@/components/ui/button'

export default function AuthErrorPage() {
  return (
    <Suspense>
      <AuthError />
    </Suspense>
  )
}

function AuthError() {
  const message = useSearchParams().get('message')
  return (
    <AuthCard title="Could not sign you in">
      <p className="break-words text-muted-foreground">{message || 'Something went wrong. Try again.'}</p>
      <Button asChild className="w-full">
        <Link href="/auth/login">Back to sign in</Link>
      </Button>
    </AuthCard>
  )
}
