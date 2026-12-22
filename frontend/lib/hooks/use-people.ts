import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { usersApi } from '@/lib/api/gym-users'
import { useProfile, useUsersByTenant } from '@/lib/hooks/use-gym-users'
import { usePlaceConfig, type PlaceConfig } from '@/lib/place-types'
import { calculateMemberStatus, type MemberData } from '@/lib/utils/member-status'
import { addDays, daysLeftText, manilaDay, manilaDaysUntil } from '@/lib/utils/manila-day'
import type { User } from '@/types'

export type Person = User
export type Pass = NonNullable<User['gymSubscriptions']>[number]
export type PassState = 'none' | 'active' | 'ending' | 'expired' | 'cancelled' | 'frozen'
export type CardState = 'none' | 'active' | 'off'
export type Tone = 'good' | 'look' | 'bad' | 'plain'

export const nameOf = (p: { firstName?: string; lastName?: string }) =>
  `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() || 'No name'

/** The newest pass: the one the server goes by. */
export function passOf(p: Person): Pass | undefined {
  const at = (s: Pass) => new Date(s.createdAt || s.startDate).getTime()
  return [...(p.gymSubscriptions ?? [])].sort(
    (a, b) => at(b) - at(a) || new Date(b.endDate).getTime() - new Date(a.endDate).getTime(),
  )[0]
}

/** What was sold. Sales by days sit on a bookkeeping plan, "Front desk renewal (12 days)": say "12 days". */
export const soldName = (planName?: string | null) =>
  planName?.replace(/^Front desk renewal \((\d+) days\)$/, (_, n) => (n === '1' ? '1 day' : `${n} days`))

/** The server cancels a pass with this reason to freeze it. */
export const isFrozen = (pass?: Pass) => pass?.status === 'CANCELLED' && pass.cancellationReason === 'Pass frozen'

/** Days kept in a frozen pass. The day it was frozen counts as used. */
export const frozenDays = (pass: Pass) => Math.max(0, manilaDaysUntil(pass.endDate, pass.cancelledAt ?? undefined))

/** The Manila day their days run to now, or today. New days are added from here. */
export function paidUntil(p: Person): string {
  const pass = passOf(p)
  if (pass && isFrozen(pass)) return addDays(manilaDay(), frozenDays(pass))
  return pass?.status === 'ACTIVE' && manilaDaysUntil(pass.endDate) >= 0 ? manilaDay(pass.endDate) : manilaDay()
}

/** Only a test card of ours, no card from the place's own stock: the website can't replace it or turn it off. */
export const onlyTestCard = (p: Person) =>
  !!p.hasTestCard && !['ACTIVE', 'DISABLED'].includes(p.gymMemberProfile?.cardStatus ?? '')

export interface Standing {
  deleted: boolean
  pass: PassState
  card: CardState
  /** What the list and the page say, most important first. */
  text: string
  tone: Tone
}

/** `expires` is false where passes don't run out (homes, offices). */
export function standingOf(p: Person, expires: boolean): Standing {
  const profile = p.gymMemberProfile
  const card: CardState =
    profile?.cardStatus === 'ACTIVE' || onlyTestCard(p) ? 'active' : profile?.cardStatus === 'DISABLED' ? 'off' : 'none'
  if (profile?.deletedAt) return { deleted: true, pass: 'none', card, text: 'Deleted', tone: 'plain' }

  const newest = passOf(p)
  if (newest && isFrozen(newest)) {
    const kept = frozenDays(newest)
    return { deleted: false, pass: 'frozen', card, text: `Frozen, ${kept} ${kept === 1 ? 'day' : 'days'} kept`, tone: 'look' }
  }

  // Waiting for a card hides the pass in the shared helper, so ask about the pass as if they had one.
  const asked = { ...p, gymMemberProfile: { ...profile, cardStatus: 'ACTIVE' } } as unknown as MemberData
  const status = calculateMemberStatus(asked, { ignoreExpiry: !expires || isStaff(p) }).displayStatus
  const end = newest?.endDate
  const left = end ? daysLeftText(manilaDaysUntil(end)) : ''

  let pass: PassState = 'active'
  let text = 'Active'
  let tone: Tone = 'good'
  if (status === 'CANCELLED') [pass, text, tone] = ['cancelled', 'Cancelled', 'bad']
  else if (status === 'EXPIRED') [pass, text, tone] = ['expired', left.startsWith('Expired') ? left : 'Expired', 'bad']
  else if (status === 'EXPIRING') [pass, text, tone] = ['ending', left, 'look']
  else if (status === 'NO_SUBSCRIPTION') [pass, text, tone] = ['none', 'No plan', 'look']

  if (card !== 'active' && pass !== 'cancelled') {
    const cardText = card === 'off' ? 'Card is off' : 'No card yet'
    text = text === 'Active' ? cardText : `${text}, ${cardText.toLowerCase()}`
    if (tone === 'good') tone = 'look'
  }
  return { deleted: false, pass, card, text, tone }
}

export const toneClass: Record<Tone, string> = {
  good: 'text-primary',
  look: 'text-amber-700 dark:text-amber-400',
  bad: 'text-destructive',
  plain: 'text-muted-foreground',
}

/** They work here: they tap for their hours and need no pass. */
export const isStaff = (p: Person) => !!p.gymMemberProfile?.isStaff

/** Has an employee code, a start date and hours here: staff, and everyone where people clock in for work (worksShifts on the server). */
export const worksHere = (p: Person, place: PlaceConfig) => isStaff(p) || place.group === 'time-clock'

/** '' for people who don't work here: a number from an import isn't theirs to see or find. */
export const employeeCode = (p: Person, place: PlaceConfig) =>
  worksHere(p, place) ? (p.gymMemberProfile?.externalMemberId ?? '') : ''

/** Whether this place has a Staff page: staff hours are on, or people who work there are still on the list. */
export function useHasStaffPage(enabled = true) {
  const { config, isLoaded, tenantId } = usePlaceConfig()
  const ask = enabled && isLoaded && !config.features.staffHours && !!tenantId
  const { data, isLoading } = useQuery({
    // Under the same key as the list of people, so it is asked again when they change
    queryKey: ['users', 'tenant', tenantId, 'any-staff'],
    queryFn: async () => (await usersApi.getByTenant(tenantId!, { isStaff: true, limit: 1 })).length > 0,
    enabled: ask,
    staleTime: 5 * 60 * 1000,
  })
  return { has: isLoaded && (config.features.staffHours || !!data), isKnown: isLoaded && !(ask && isLoading) }
}

/** Everyone at the current place who carries a card. `people`: the place's own; `staff`: who works there. Website logins are in neither. */
export function usePeople() {
  const { tenantId } = usePlaceConfig()
  const query = useUsersByTenant(tenantId ?? '', {})
  const everyone = ((query.data ?? []) as Person[]).filter((u) => (u.role as string) === 'CLIENT')
  return { ...query, people: everyone.filter((p) => !isStaff(p)), staff: everyone.filter(isStaff) }
}

/** The branches of the signed-in manager or staff member. Signing in doesn't tell; the place's list of everyone does. */
export function useMyBranchIds(): string[] {
  const { data: profile } = useProfile()
  const { tenantId } = usePlaceConfig()
  const { data } = useUsersByTenant(tenantId ?? '', {})
  const me = (data as (Person & { gymUserBranches?: { branchId: string }[] })[] | undefined)?.find(
    (u) => u.id === profile?.id,
  )
  return (me?.gymUserBranches ?? []).map((b) => b.branchId)
}

/** What the signed-in person may do, as the server has it. */
export function usePeopleRights() {
  const { data: profile } = useProfile()
  const role = profile?.role as string | undefined
  const everywhere = role === 'OWNER' || role === 'SUPER_ADMIN'
  const mine = useMyBranchIds()
  return {
    /** Add, edit, photo, delete and bring back. */
    canManage: everywhere || role === 'MANAGER',
    /** Passes and cards: staff too, but only for people of their own branches. */
    canServe: (p: Person) => {
      const home = p.gymMemberProfile?.primaryBranchId
      return everywhere || (!!home && mine.includes(home))
    },
  }
}

export function useRefreshPeople() {
  const queryClient = useQueryClient()
  return () => {
    for (const queryKey of [
      ['users', 'tenant'],
      ['users', 'branch'],
      ['members'],
      ['gym-subscriptions'],
      ['membership-plans'],
      ['pending-assignment'],
      ['pending-assignments'],
      ['expiring-members'],
      ['expiring-members-count'],
      ['expiring-members-overview'],
      ['analytics'],
      ['branches'],
      ['stats'],
      ['billing'],
    ]) {
      queryClient.invalidateQueries({ queryKey })
    }
  }
}

/** Runs one change to a person, then refreshes everything that shows people. */
export function usePersonAction<T = unknown>() {
  const refresh = useRefreshPeople()
  return useMutation({ mutationFn: (run: () => Promise<T>) => run(), onSettled: refresh })
}

/** Where each list is. /staff is for Staff logins. */
export const LIST_PATH = { members: '/members', staff: '/team' } as const
export type ListName = keyof typeof LIST_PATH

/** Search and filters of each list, so "Back" from a person returns to the same place. */
export const lastSearch: Record<ListName, string> = { members: '', staff: '' }
export const listHref = (list: ListName) => `${LIST_PATH[list]}${lastSearch[list]}`
