'use client'

import Link from 'next/link'
import { CalendarClock, ChevronRight, KeyRound, ListChecks, Mail, MapPin, Receipt, Tablet } from 'lucide-react'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { activitiesPageName, hasPageFor, hasStaffBreaks, usePlaceConfig } from '@/lib/place-types'

/** Everything that is set once and rarely changed. Password and light or dark are in the account menu. */
export default function SettingsPage() {
  const { data: profile } = useProfile()
  const { config: place, isLoaded } = usePlaceConfig()
  const isOwner = profile?.role === 'OWNER'

  if (!profile || !isLoaded) return <p className="text-muted-foreground">Loading...</p>
  if (!['OWNER', 'MANAGER'].includes(profile.role as string)) {
    return <p className="text-muted-foreground">Only owners and managers can open Settings.</p>
  }

  const groups = [
    {
      title: 'This place',
      items: [
        { name: 'Branches', about: 'Names and addresses', href: '/locations', icon: MapPin, show: true },
        {
          name: activitiesPageName(place),
          about: place.features.activities ? 'What people can pick on the device' : 'What staff can pick on the device',
          href: '/settings/activities',
          icon: ListChecks,
          show: hasPageFor(place, 'activities'),
        },
        {
          name: 'Schedules and leave',
          about: 'Working days, holidays and leave of people who work here',
          href: '/settings/work-days',
          icon: CalendarClock,
          show: hasStaffBreaks(place),
        },
        { name: 'Devices', about: 'Photos when someone taps', href: '/settings/tablet', icon: Tablet, show: isOwner },
        { name: 'Emails', about: 'Who gets them, and which ones', href: '/tenant-settings', icon: Mail, show: isOwner },
      ],
    },
    {
      title: 'Logins',
      items: [
        { name: 'Staff logins', about: 'Who can sign in, and device PINs', href: '/staff', icon: KeyRound, show: true },
      ],
    },
    {
      title: 'Tap1k',
      items: [{ name: 'Billing', about: 'What you pay', href: '/billing', icon: Receipt, show: isOwner }],
    },
  ]

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
      {groups.map((group) => {
        const items = group.items.filter((item) => item.show)
        if (!items.length) return null
        return (
          <section key={group.title}>
            <h2 className="mb-2 text-sm font-semibold text-muted-foreground">{group.title}</h2>
            <ul className="divide-y rounded-xl border bg-card">
              {items.map((item) => (
                <li key={item.href}>
                  <Link href={item.href} className="flex min-h-16 items-center gap-3 px-4 py-2 hover:bg-muted/50">
                    <item.icon className="h-5 w-5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{item.name}</span>
                      <span className="block text-sm text-muted-foreground">{item.about}</span>
                    </span>
                    <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
