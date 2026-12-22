'use client'

import { Suspense, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { PeopleList } from '@/components/members/people-list'
import { useHasStaffPage } from '@/lib/hooks/use-people'
import { usePlaceConfig } from '@/lib/place-types'

/** The people who work here, apart from the place's own. Their website logins are at /staff. */
export default function StaffPage() {
  const router = useRouter()
  const { tenantId, isLoading } = usePlaceConfig()
  const { has, isKnown } = useHasStaffPage()
  // At an office everyone is in Employees
  const notHere = isKnown && !has
  useEffect(() => {
    if (notHere) router.replace('/members')
  }, [notHere, router])

  if (!tenantId && !isLoading) return <p className="text-muted-foreground">Pick a place first.</p>
  if (!has) return <p className="text-muted-foreground">Loading...</p>
  return (
    <Suspense fallback={<p className="text-muted-foreground">Loading...</p>}>
      <PeopleList key={tenantId} staff />
    </Suspense>
  )
}
