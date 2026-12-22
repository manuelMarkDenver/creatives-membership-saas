'use client'

import { useProfile } from '@/lib/hooks/use-gym-users'

/** Pages for Tap1k's own admins. The server checks too. */
export function SuperOnly({ children }: { children: React.ReactNode }) {
  const { data: profile } = useProfile()
  if (!profile) return <p className="text-muted-foreground">Loading...</p>
  if ((profile.role as string) !== 'SUPER_ADMIN') {
    return <p className="text-muted-foreground">Only a Tap1k super admin can open this page.</p>
  }
  return <>{children}</>
}
