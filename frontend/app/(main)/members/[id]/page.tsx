'use client'

import { Suspense, useEffect, useState } from 'react'
import { useParams, usePathname, useSearchParams } from 'next/navigation'
import { toast } from 'react-toastify'
import { MoreVertical } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { BranchAccessEditor } from '@/components/members/branch-access-editor'
import { CardDialog, CardJob } from '@/components/members/card-dialog'
import { EditPersonDialog, fieldsOf } from '@/components/members/edit-person-dialog'
import { FaceButton } from '@/components/members/face-button'
import { SellDialog } from '@/components/members/pass-dialogs'
import { Payments } from '@/components/members/payments'
import { ReasonDialog } from '@/components/members/reason-dialog'
import { RemindMenu } from '@/components/members/remind-menu'
import { Section } from '@/components/members/section'
import { WorkDaysSection } from '@/components/members/work-days-section'
import { WorkSection } from '@/components/members/work-section'
import { branchList } from '@/components/staff/branch-picker'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Pager } from '@/components/ui/pager'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { membersApi, MemberActionResponse, MemberHistoryQuery } from '@/lib/api/gym-members'
import { useBranchesByTenant } from '@/lib/hooks/use-branches'
import { gymSubscriptionsApi } from '@/lib/api/gym-subscriptions'
import { useActionReasons, useMemberHistory } from '@/lib/hooks/use-gym-member-actions'
import {
  isStaff,
  LIST_PATH,
  listHref,
  nameOf,
  onlyTestCard,
  passOf,
  Person,
  soldName,
  standingOf,
  toneClass,
  usePeople,
  usePeopleRights,
  usePersonAction,
  worksHere,
} from '@/lib/hooks/use-people'
import { apiError } from '@/lib/hooks/use-staff'
import { usePlaceConfig } from '@/lib/place-types'
import { daysLeftText, manilaDate, manilaDaysUntil, manilaTime } from '@/lib/utils/manila-day'
import { plain } from '@/lib/utils/plain'

export default function PersonPage() {
  return (
    <Suspense fallback={<p className="text-muted-foreground">Loading...</p>}>
      <LoadPerson />
    </Suspense>
  )
}

function LoadPerson() {
  const { id } = useParams<{ id: string }>()
  const pathname = usePathname() ?? ''
  const { config } = usePlaceConfig()
  const { people: members, staff: workers, isLoading, isError, isPending } = usePeople()
  const people = [...members, ...workers]
  const person = people.find((p) => p.id === id)
  const list = person ? (isStaff(person) ? 'staff' : 'members') : pathname.startsWith(LIST_PATH.staff) ? 'staff' : 'members'

  // Old links to staff said /members. The address follows the person, so the menu marks the right page.
  useEffect(() => {
    if (person && !pathname.startsWith(`${LIST_PATH[list]}/`))
      window.history.replaceState(null, '', `${LIST_PATH[list]}/${person.id}`)
  }, [person, pathname, list])

  if (person) return <OnePerson person={person} />
  return (
    <div className="space-y-6">
      <PageHeader title="" back={{ name: list === 'staff' ? 'Staff' : config.words.people, href: listHref(list) }} />
      {isError ? (
        <p className="text-destructive">Could not load this page. Refresh to try again.</p>
      ) : isLoading || isPending ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : (
        <p className="text-muted-foreground">Nobody here by that link.</p>
      )}
    </div>
  )
}

type Open = 'sell' | 'freeze' | 'cancel' | 'reactivate' | 'restore' | 'delete' | 'edit' | 'card-off' | CardJob | null

const DELETE_REASONS = [
  'NON_PAYMENT',
  'POLICY_VIOLATION',
  'MEMBER_REQUEST',
  'FACILITY_ABUSE',
  'INAPPROPRIATE_BEHAVIOR',
  'SAFETY_CONCERNS',
  'ADMIN_DECISION',
  'OTHER',
]
const RESTORE_REASONS = [
  'PAYMENT_RECEIVED',
  'ISSUE_RESOLVED',
  'MEMBER_APPEAL',
  'POLICY_UPDATE',
  'ADMINISTRATIVE_ERROR',
  'MANAGEMENT_DECISION',
  'OTHER',
]
const MONEY_REASONS = /payment/i

function OnePerson({ person }: { person: Person }) {
  const params = useSearchParams()
  const { config, tenantId } = usePlaceConfig()
  const { canManage, canServe } = usePeopleRights()
  const { data: branchData } = useBranchesByTenant(tenantId ?? '', { includeDeleted: false })
  const { data: reasonData } = useActionReasons()
  const action = usePersonAction()
  const [open, setOpen] = useState<Open>(params.get('card') ? 'ONBOARD' : null)
  const close = () => setOpen(null)

  const branches = branchList(branchData)
  const name = nameOf(person)
  const profile = person.gymMemberProfile
  const standing = standingOf(person, config.features.expiry)
  const pass = passOf(person)
  const staff = isStaff(person)
  const works = worksHere(person, config)
  const sellsPasses = config.memberBilling === 'PASSES' && !staff
  const serve = canServe(person) && !standing.deleted
  // Also from someone deleted, so their card can go to the next person
  const testCard = onlyTestCard(person)
  const canTakeBack = canServe(person) && standing.card !== 'none' && !testCard
  const passOver = !pass || manilaDaysUntil(pass.endDate) < 0

  const word = staff ? 'Staff' : config.words.person
  const label = (code: string) => plain(code).replace(/^Member\b/, word)
  const reasons = (category: string) => {
    const found = (reasonData as { category: string; reasons: string[] }[] | undefined)?.find((r) => r.category === category)
    return [...(found?.reasons ?? []).filter((r) => !/^[A-Z_]+$/.test(r)), 'OTHER'].map((r) => ({ value: r, label: label(r) }))
  }
  const codes = (list: string[]) =>
    list.filter((r) => sellsPasses || !MONEY_REASONS.test(r)).map((r) => ({ value: r, label: label(r) }))

  const turnCardOn = () =>
    action.mutate(
      async () => {
        const { cards } = (await membersApi.getMemberStatus(person.id)) as { cards: { uid: string; active: boolean }[] }
        const off = cards.find((c) => !c.active)
        if (!off) throw { response: { data: { message: 'They have no card to turn on.' } } }
        return membersApi.enableCard(person.id, { cardUid: off.uid })
      },
      {
        onSuccess: () => toast.success('Card is on again'),
        onError: (error) => toast.error(apiError(error, 'Could not turn the card on')),
      },
    )

  const unfreeze = () =>
    action.mutate(() => gymSubscriptionsApi.unfreeze(person.id), {
      onSuccess: (result) =>
        toast.success(`${name} is good until ${manilaDate((result as { endDate: string }).endDate)}`),
      onError: (error) => toast.error(apiError(error, 'Could not unfreeze the pass')),
    })

  // The one thing to do next, as the green button.
  const main: { label: string; run: () => void } | null = standing.deleted
    ? canManage
      ? { label: 'Bring back', run: () => setOpen('restore') }
      : null
    : !serve
      ? null
      : standing.pass === 'cancelled' && !passOver
        ? { label: 'Reactivate', run: () => setOpen('reactivate') }
        : standing.pass === 'frozen' && canManage
          ? { label: 'Unfreeze', run: unfreeze }
          : sellsPasses && !pass
            ? { label: 'Pick a plan', run: () => setOpen('sell') }
            : sellsPasses && ['ending', 'expired', 'cancelled', 'frozen'].includes(standing.pass)
              ? { label: 'Renew', run: () => setOpen('sell') }
              : standing.card === 'none'
                ? { label: 'Give a card', run: () => setOpen('ONBOARD') }
                : standing.card === 'off'
                  ? { label: 'Turn card on', run: turnCardOn }
                  : sellsPasses
                    ? { label: 'Renew', run: () => setOpen('sell') }
                    : null

  const details = fieldsOf(person)
  const rows: [string, string][] = (
    [
      ['Phone', details.phoneNumber],
      ['Email', details.email],
      ['Joined', !works && profile?.joinedDate ? manilaDate(profile.joinedDate) : ''],
      ['Birthday', details.dateOfBirth && manilaDate(details.dateOfBirth)],
      ['Gender', details.gender && plain(details.gender)],
      [
        'Emergency',
        [details.emergencyContactName, details.emergencyContactRelation, details.emergencyContactPhone].filter(Boolean).join(', '),
      ],
      ['Health notes', details.medicalConditions],
      ['Height', details.height && `${details.height} cm`],
      ['Weight', details.weight && `${details.weight} kg`],
      ['Level', details.fitnessLevel],
      ['Goals', details.fitnessGoals],
      ['Usual time', details.preferredWorkoutTime],
      ['Equipment', details.favoriteEquipment],
      ['Trainer', [details.preferredTrainer, details.trainerContactNumber].filter(Boolean).join(', ')],
      ['Notes', details.notes],
    ] as [string, string][]
  ).filter(([, value]) => value)

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader title={name} back={{ name: staff ? 'Staff' : config.words.people, href: listHref(staff ? 'staff' : 'members') }} />

      <div className="flex flex-wrap items-center gap-4">
        <FaceButton person={person} canChange={canManage && !standing.deleted} />
        <p className={`min-w-32 flex-1 font-semibold ${toneClass[standing.tone]}`}>{standing.text}</p>
        {main && (
          <Button disabled={action.isPending} onClick={main.run} className="max-sm:order-last max-sm:w-full">
            {main.label}
          </Button>
        )}
        {canManage && !standing.deleted && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={`More for ${name}`}>
                <MoreVertical />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setOpen('edit')}>Edit details</DropdownMenuItem>
              <DropdownMenuItem className="text-destructive" onSelect={() => setOpen('delete')}>
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {standing.deleted && (
        <p className="text-muted-foreground">
          Deleted {profile?.deletedAt ? manilaDate(profile.deletedAt) : ''}
          {profile?.deletionReason ? `: ${label(profile.deletionReason)}` : ''}
          {profile?.deletionNotes ? ` (${profile.deletionNotes})` : ''}
        </p>
      )}

      {sellsPasses && !standing.deleted && (
        <Section title="Pass">
          {pass ? (
            <p>
              {soldName(pass.gymMembershipPlan?.name) ?? 'Pass'}
              <span className="block text-sm text-muted-foreground">
                {standing.pass === 'frozen'
                  ? `Frozen since ${manilaDate(pass.cancelledAt ?? pass.endDate)}. The days left are kept.`
                  : manilaDaysUntil(pass.startDate) > 0
                    ? `Paid ahead, until ${manilaDate(pass.endDate)}`
                    : `${manilaDate(pass.startDate)} to ${manilaDate(pass.endDate)}`}
              </span>
            </p>
          ) : (
            <p className="text-muted-foreground">No plan yet.</p>
          )}
          {serve && pass && (
            <div className="flex flex-wrap gap-2">
              {main?.label !== 'Renew' && (
                <Button variant="outline" onClick={() => setOpen('sell')}>
                  Renew
                </Button>
              )}
              {(standing.pass === 'ending' || standing.pass === 'expired') && (
                <RemindMenu person={person} endDate={pass.endDate} />
              )}
              {canManage && ['active', 'ending'].includes(standing.pass) && manilaDaysUntil(pass.endDate) > 0 && (
                <Button variant="outline" onClick={() => setOpen('freeze')}>
                  Freeze
                </Button>
              )}
              {(standing.pass === 'active' || standing.pass === 'ending') && (
                <Button variant="outline" onClick={() => setOpen('cancel')}>
                  Cancel pass
                </Button>
              )}
            </div>
          )}
        </Section>
      )}

      {(!standing.deleted || canTakeBack) && (
        <Section title="Card">
          <p>
            {standing.deleted
              ? standing.card === 'active'
                ? "They still have a card. Take it back, or turn it off if you can't get it."
                : 'Their card is turned off. Take it back if you get it.' : testCard ? 'Has a working card. Change it on the device.' : standing.card === 'active' ? 'Has a working card.' : standing.card === 'off' ? 'Card is turned off.' : 'No card yet.'}
            {standing.card === 'active' && profile?.cardAssignedAt && (
              <span className="block text-sm text-muted-foreground">Given {manilaDate(profile.cardAssignedAt)}</span>
            )}
          </p>
          {(serve || canTakeBack) && !testCard && (
            <div className="flex flex-wrap gap-2">
              {standing.card === 'none' && main?.label !== 'Give a card' && (
                <Button variant="outline" onClick={() => setOpen('ONBOARD')}>
                  Give a card
                </Button>
              )}
              {serve && standing.card === 'off' && main?.label !== 'Turn card on' && (
                <Button variant="outline" disabled={action.isPending} onClick={turnCardOn}>
                  Turn on
                </Button>
              )}
              {serve && standing.card === 'active' && (
                <>
                  <Button variant="outline" onClick={() => setOpen('REPLACE')}>
                    Replace
                  </Button>
                  <Button variant="outline" onClick={() => setOpen('card-off')}>
                    Turn off
                  </Button>
                </>
              )}
              {standing.deleted && standing.card === 'active' && canTakeBack && (
                <Button variant="outline" onClick={() => setOpen('card-off')}>
                  Turn off
                </Button>
              )}
              {canTakeBack && (
                <Button variant="outline" onClick={() => setOpen('RECLAIM')}>
                  Take back
                </Button>
              )}
            </div>
          )}
        </Section>
      )}

      {branches.length > 1 && !standing.deleted && (
        <Section title="Branches">
          <p>
            Home branch: {branches.find((b) => b.id === profile?.primaryBranchId)?.name ?? 'none'}
          </p>
          <BranchAccessEditor person={person} branches={branches} />
        </Section>
      )}

      {works && <WorkSection person={person} canChange={canManage && !standing.deleted} />}
      {/* Front desk staff don't see schedules and leave */}
      {works && canManage && <WorkDaysSection person={person} canChange={!standing.deleted} />}

      <Section title="Details">
        {rows.length === 0 ? (
          <p className="text-muted-foreground">Nothing filled in yet.</p>
        ) : (
          <dl className="space-y-2">
            {rows.map(([term, value]) => (
              <div key={term} className="grid grid-cols-[7rem_1fr] gap-3">
                <dt className="text-sm text-muted-foreground">{term}</dt>
                <dd className="min-w-0 whitespace-pre-line break-words">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {canManage && !standing.deleted && (
          <Button variant="outline" onClick={() => setOpen('edit')}>
            Edit details
          </Button>
        )}
      </Section>

      {config.features.revenue && !staff && <Payments person={person} canChange={canManage && serve} />}
      <History personId={person.id} money={sellsPasses} label={label} />

      {open === 'sell' && <SellDialog person={person} onClose={close} />}
      {open === 'edit' && <EditPersonDialog person={person} onClose={close} />}
      {(open === 'ONBOARD' || open === 'REPLACE' || open === 'RECLAIM') && (
        <CardDialog person={person} job={open} onClose={close} />
      )}
      {open === 'freeze' && (
        <ReasonDialog<{ days: number }>
          title={`Freeze ${name}'s pass?`}
          about={`They can't get in while it is frozen. ${pass ? daysLeftText(manilaDaysUntil(pass.endDate)).replace(' left', '') : 'Their days'} will be kept.`}
          reasons={['Travel', 'Sick or injured', 'Work or school', 'OTHER'].map((r) => ({ value: r, label: plain(r) }))}
          confirm="Freeze"
          done="Pass frozen"
          run={({ reason, notes }) =>
            gymSubscriptionsApi.freeze(person.id, [reason !== 'OTHER' && reason, notes].filter(Boolean).join('. '))
          }
          onClose={close}
        />
      )}
      {open === 'cancel' && (
        <ReasonDialog<MemberActionResponse>
          title={`Cancel ${name}'s pass?`}
          about="They can't get in from now on, and their card stops working."
          reasons={reasons('SUBSCRIPTION')}
          tick={standing.card === 'active' ? 'They are giving the card back now' : undefined}
          confirm="Cancel pass"
          danger
          done="Pass cancelled"
          run={({ reason, notes, ticked }) => membersApi.cancelMember(person.id, { reason, notes, cardReturned: ticked })}
          onDone={(result) => result?.reclaimPending && setOpen('RECLAIM')}
          onClose={close}
        />
      )}
      {open === 'reactivate' && (
        <ReasonDialog
          title={`Reactivate ${name}?`}
          about={`Their pass runs again until ${pass ? manilaDate(pass.endDate) : 'its last day'}. They may need a card.`}
          reasons={reasons('ACCOUNT')}
          confirm="Reactivate"
          done={`${name} is active again`}
          run={({ reason, notes }) => membersApi.activateMember(person.id, { reason, notes })}
          onClose={close}
        />
      )}
      {open === 'card-off' && (
        <ReasonDialog
          title="Turn the card off?"
          about="It stops working at every device. You can turn it on again."
          reasons={reasons('CARD')}
          confirm="Turn off"
          danger
          done="Card is off"
          run={({ reason, notes }) => membersApi.disableCard(person.id, { reason, notes })}
          onClose={close}
        />
      )}
      {open === 'delete' && (
        <ReasonDialog
          title={`Delete ${name}?`}
          about="They can't get in any more. You can bring them back later."
          reasons={codes(DELETE_REASONS)}
          confirm="Delete"
          danger
          done={`Deleted ${name}`}
          run={({ reason, notes }) => membersApi.deleteMember(person.id, { reason, notes })}
          onClose={close}
        />
      )}
      {open === 'restore' && (
        <ReasonDialog
          title={`Bring ${name} back?`}
          about="They return to the list. They may need a new card."
          reasons={codes(RESTORE_REASONS)}
          confirm="Bring back"
          done={`${name} is back`}
          run={({ reason, notes }) => membersApi.restoreMember(person.id, { reason, notes })}
          onClose={close}
        />
      )}
    </div>
  )
}

function History(props: { personId: string; money: boolean; label: (code: string) => string }) {
  const [shown, setShown] = useState(false)
  return (
    <details onToggle={(e) => setShown(e.currentTarget.open)}>
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold">History</summary>
      {shown && <HistoryList {...props} />}
    </details>
  )
}

const HISTORY_KINDS: { value: string; label: string; money?: boolean }[] = [
  { value: 'all', label: 'Everything' },
  { value: 'ACCOUNT', label: 'Account' },
  { value: 'SUBSCRIPTION', label: 'Passes', money: true },
  { value: 'PAYMENT', label: 'Payments', money: true },
  { value: 'ACCESS', label: 'Cards and doors' },
]
const HISTORY_SIZE = 10

function HistoryList({ personId, money, label }: { personId: string; money: boolean; label: (code: string) => string }) {
  const [kind, setKind] = useState('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [page, setPage] = useState(1)
  const { data, isLoading, isError } = useMemberHistory(personId, {
    page,
    limit: HISTORY_SIZE,
    category: kind === 'all' ? undefined : (kind as MemberHistoryQuery['category']),
    startDate: from ? new Date(`${from}T00:00:00+08:00`).toISOString() : undefined,
    endDate: to ? new Date(`${to}T23:59:59.999+08:00`).toISOString() : undefined,
  })
  const change = (set: (v: string) => void) => (v: string) => {
    set(v)
    setPage(1)
  }
  const date = 'h-10 rounded-md border border-input bg-card px-3 text-sm max-sm:h-11 max-sm:flex-1'

  return (
    <div className="space-y-3 pt-2">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={kind} onValueChange={change(setKind)}>
          <SelectTrigger aria-label="Kind" className="max-sm:w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {HISTORY_KINDS.filter((k) => money || !k.money).map((k) => (
              <SelectItem key={k.value} value={k.value}>
                {k.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <input type="date" aria-label="From" className={date} value={from} max={to || undefined} onChange={(e) => change(setFrom)(e.target.value)} />
        <span className="text-sm text-muted-foreground">to</span>
        <input type="date" aria-label="To" className={date} value={to} min={from || undefined} onChange={(e) => change(setTo)(e.target.value)} />
      </div>
      {isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <p className="text-destructive">Could not load the history.</p>
      ) : !data?.logs.length ? (
        <p className="text-muted-foreground">Nothing here.</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {data.logs.map((h) => (
            <li key={h.id} className="px-4 py-2">
              <p className="font-semibold">{label(h.action)}</p>
              {(h.reason || h.notes) && (
                <p className="break-words text-sm">{[h.reason && label(h.reason), h.notes].filter(Boolean).join('. ')}</p>
              )}
              <p className="text-sm text-muted-foreground">
                {manilaDate(h.performedAt)}, {manilaTime(h.performedAt)}
                {h.performer && ` by ${nameOf(h.performer)}`}
              </p>
            </li>
          ))}
        </ul>
      )}
      <Pager page={page} pageSize={HISTORY_SIZE} total={data?.pagination.total ?? 0} onChange={setPage} />
    </div>
  )
}
