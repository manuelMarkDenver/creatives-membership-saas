import { useMemo } from 'react'
import {
  Building2,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  Clock,
  CreditCard,
  DoorOpen,
  Home,
  IdCard,
  Landmark,
  ListChecks,
  MapPin,
  Monitor,
  Receipt,
  Settings,
  SlidersHorizontal,
  Tag,
  Upload,
  Users,
  Wallet,
} from 'lucide-react'
import { Role } from '@/types'
import { activitiesPageName, hasPageFor, hasStaffBreaks, type FeatureKey, type PlaceConfig } from '@/lib/place-types'

export interface NavigationItem {
  name: string
  href: string
  icon: React.ComponentType<{ className?: string }>
  /** Shown only when the place has this feature (its type plus its own switches). */
  feature?: FeatureKey
  /** Paid extra: also hidden until the place is known to have it. */
  addOn?: boolean
  /** The people who work there: only where there are any (useHasStaffPage). */
  staffPage?: boolean
  /** Only where people work: staff hours, or a time clock. */
  workPlace?: boolean
  /** The name is the place's word for its people (Members, Employees, Family members...). */
  peopleWord?: boolean
  /** How many wait for an answer. */
  count?: number
  /** For the count: only good to know, nobody waits for an answer. */
  quiet?: boolean
  /** Other addresses that belong to this item, so it stays marked while they are open. */
  also?: string[]
}

export interface NavigationGroup {
  /** Heading over the group. Only super admins, who work across places, need one. */
  title?: string
  items: NavigationItem[]
}

const OVERVIEW: NavigationItem = { name: 'Overview', href: '/dashboard', icon: Home }
const PEOPLE: NavigationItem = { name: 'People', href: '/members', icon: Users, peopleWord: true }
const STAFF: NavigationItem = { name: 'Staff', href: '/team', icon: IdCard, staffPage: true }
/** Refused taps too. Not for the front desk: owners check the desk with it. */
const TAPS: NavigationItem = { name: 'Taps', href: '/taps', icon: DoorOpen }
const WALK_INS: NavigationItem = { name: 'Walk-ins', href: '/daily', icon: CalendarDays, feature: 'walkIns' }
const HOURS: NavigationItem = { name: 'Hours', href: '/hours', icon: Clock, feature: 'hours' }
/** An add-on, only for logins that may see pay (lib/pay-access.ts). */
const STAFF_PAY: NavigationItem = { name: 'Staff pay', href: '/staff-pay', icon: Wallet, feature: 'staffPay', addOn: true }
/** Only where people can ask for leave on a page. */
const LEAVE_REQUESTS: NavigationItem = { name: 'Leave requests', href: '/leave-requests', icon: CalendarCheck, workPlace: true }
const ACTIVITIES: NavigationItem = {
  name: 'Activities',
  href: '/settings/activities',
  icon: ListChecks,
  feature: 'activities',
}
/** Under Settings for owners and managers. In the menu for who has no Settings page. */
const WORK_DAYS: NavigationItem = { name: 'Schedules and leave', href: '/settings/work-days', icon: CalendarClock, workPlace: true }
const PLANS: NavigationItem = {
  name: 'Plans',
  href: '/membership-plans',
  icon: Tag,
  feature: 'plans',
}
const CARDS: NavigationItem = { name: 'Cards', href: '/inventory', icon: CreditCard }
const BRANCHES: NavigationItem = { name: 'Branches', href: '/locations', icon: MapPin }
const BILLING: NavigationItem = { name: 'Billing', href: '/billing', icon: Receipt }
/** Only to look, and how many are not connected. */
const DEVICES: NavigationItem = { name: 'Devices', href: '/devices', icon: Monitor, quiet: true }
const SETTINGS: NavigationItem = {
  name: 'Settings',
  href: '/settings',
  icon: Settings,
  also: ['/tenant-settings', '/locations', '/staff', '/billing'],
}

const ALL_PLACES: NavigationItem[] = [
  { name: 'Places', href: '/tenants', icon: Building2 },
  { name: 'Overview', href: '/dashboard', icon: Home },
  { name: 'Devices', href: '/admin/terminals', icon: Monitor },
  { name: 'Card stock', href: '/admin/inventory-cards', icon: CreditCard },
  { name: 'Import people', href: '/admin/imports/members', icon: Upload },
  { name: 'Official updates', href: '/admin/official-updates', icon: Landmark, also: ['/admin/official-rates', '/admin/holidays'] },
  { name: 'System settings', href: '/admin/settings', icon: SlidersHorizontal },
]

/** Pages that need a feature, menu or not: also covers someone typing the address. */
const FEATURE_PAGES: [string, FeatureKey][] = [
  ['/membership-plans', 'plans'],
  ['/daily', 'walkIns'],
  ['/hours', 'hours'],
  ['/staff-pay', 'staffPay'],
  ['/settings/activities', 'activities'],
]

const isUnder = (pathname: string, href: string) => pathname === href || pathname.startsWith(href + '/')

/** The feature a page needs, from its address, or null when every place has it. */
export function featureForPath(pathname: string): FeatureKey | null {
  return FEATURE_PAGES.find(([href]) => isUnder(pathname, href))?.[1] ?? null
}

export function isCurrentPage(item: NavigationItem, pathname: string): boolean {
  return [item.href, ...(item.also ?? [])].some((href) => isUnder(pathname, href))
}

function groupsFor(role: Role, placeName?: string): NavigationGroup[] {
  switch (role as string) {
    case 'SUPER_ADMIN':
      return [
        { title: 'All places', items: ALL_PLACES },
        // The rest works on one place, so it needs one to be picked.
        ...(placeName ? [{ title: placeName, items: [PEOPLE, STAFF, TAPS, HOURS, LEAVE_REQUESTS, STAFF_PAY, WORK_DAYS, ACTIVITIES, BRANCHES, BILLING] }] : []),
      ]
    case 'OWNER':
      return [{ items: [OVERVIEW, PEOPLE, STAFF, TAPS, WALK_INS, HOURS, LEAVE_REQUESTS, STAFF_PAY] }, { items: [PLANS, CARDS, DEVICES, SETTINGS] }]
    case 'MANAGER':
      return [{ items: [OVERVIEW, PEOPLE, STAFF, TAPS, WALK_INS, HOURS, LEAVE_REQUESTS, STAFF_PAY] }, { items: [PLANS, CARDS, DEVICES, SETTINGS] }]
    case 'ACCOUNTANT':
      return [{ items: [HOURS, LEAVE_REQUESTS, STAFF_PAY, WORK_DAYS] }]
    case 'STAFF':
      return [{ items: [OVERVIEW, PEOPLE, STAFF, WALK_INS, BRANCHES] }]
    default:
      return [{ items: [OVERVIEW] }]
  }
}

/**
 * Menu for a role. With a place config, items whose feature the place doesn't have are hidden and
 * the people page uses the place's word. `phoneItems` is what fits in the bar on a phone; the
 * rest goes under More.
 */
export function useRoleNavigation(
  userRole?: Role,
  place?: PlaceConfig,
  placeName?: string,
  hasStaffPage = false,
  mayPay = false,
  leaveRequests = { isOn: false, waiting: 0 },
  devicesAway = 0,
) {
  const { isOn: hasRequests, waiting } = leaveRequests
  const { groups, phoneItems, moreItems } = useMemo(() => {
    const visible = (userRole ? groupsFor(userRole, placeName) : [])
      .map((group) => ({
        ...group,
        items: group.items
          .filter((item) => !item.staffPage || hasStaffPage)
          .filter((item) => item !== STAFF_PAY || mayPay)
          .filter((item) => item !== LEAVE_REQUESTS || hasRequests)
          .filter((item) => !item.workPlace || (!!place && hasStaffBreaks(place)))
          .filter((item) => !item.feature || (place ? hasPageFor(place, item.feature) : !item.addOn))
          .map((item) => {
            if (place && item.peopleWord) return { ...item, name: place.words.people }
            if (item === LEAVE_REQUESTS) return { ...item, count: waiting }
            if (item === DEVICES) return { ...item, count: devicesAway }
            if (place && item === ACTIVITIES) return { ...item, name: activitiesPageName(place) }
            return item
          }),
      }))
      .filter((group) => group.items.length > 0)

    const all = visible.flatMap((group) => group.items)
    const phone =
      (userRole as string) === 'SUPER_ADMIN'
        ? all.filter((item) => ['/tenants', '/dashboard', '/members', '/locations'].includes(item.href))
        : (visible[0]?.items ?? []).filter((item) => !item.staffPage && (item.href !== LEAVE_REQUESTS.href || (userRole as string) === 'ACCOUNTANT')).slice(0, 4) // Staff and leave requests are under More; an accountant has room
    return { groups: visible, phoneItems: phone, moreItems: all.filter((item) => !phone.includes(item)) }
  }, [userRole, place, placeName, hasStaffPage, mayPay, hasRequests, waiting, devicesAway])

  return {
    groups,
    phoneItems,
    moreItems,
    canAccess: (requiredRoles: Role[]) => (userRole ? requiredRoles.includes(userRole) : false),
  }
}
