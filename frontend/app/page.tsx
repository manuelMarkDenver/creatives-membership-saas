'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { authManager } from '@/lib/auth/auth-utils'

export default function Home() {
  const router = useRouter()
  useEffect(() => {
    router.replace(authManager.isAuthenticated() ? '/dashboard' : '/auth/login')
  }, [router])
  return <p className="p-6 text-muted-foreground">Loading...</p>
}
