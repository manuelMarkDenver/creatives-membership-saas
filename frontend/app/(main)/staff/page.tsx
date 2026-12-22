'use client'

import { useState } from 'react'
import { toast } from 'react-toastify'
import { KeyRound, MapPin, MoreVertical, Pencil, Plus, UserX } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { BranchAssignmentManager } from '@/components/branch-assignment-manager'
import { KioskPinDialog } from '@/components/kiosk-pin-dialog'
import { StaffDialog } from '@/components/staff/staff-dialog'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { apiError, StaffMember, useStaff, useStaffAccess } from '@/lib/hooks/use-staff'
import { usePlaceConfig } from '@/lib/place-types'
import { useTenantContext } from '@/lib/providers/tenant-context'

const ROLE_NAMES: Record<string, string> = { OWNER: 'Owner', MANAGER: 'Manager', ACCOUNTANT: 'Accountant', STAFF: 'Staff' }
/** Search and the role filter only help once the list is long. */
const LONG_LIST = 8

type Popup = { kind: 'edit' | 'branches' | 'pin' | 'remove'; member: StaffMember }

export default function StaffPage() {
  const { data: profile } = useProfile()
  const { currentTenant } = useTenantContext()
  const role = profile?.role as string | undefined
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const canChange = role === 'OWNER' || isSuperAdmin
  const tenantId = (isSuperAdmin ? currentTenant?.id : profile?.tenantId) ?? ''
  const everyPlace = isSuperAdmin && !tenantId

  const { config } = usePlaceConfig()
  const { people, isLoading, isError } = useStaff(tenantId, everyPlace)
  const access = useStaffAccess()
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('ALL')
  const [adding, setAdding] = useState(false)
  const [popup, setPopup] = useState<Popup | null>(null)

  if (!profile) return <p className="text-muted-foreground">Loading...</p>
  if (!['OWNER', 'MANAGER', 'SUPER_ADMIN'].includes(role ?? '')) {
    return <p className="text-muted-foreground">Only owners and managers can open staff logins.</p>
  }

  const words = search.trim().toLowerCase()
  const matches = people.filter(
    (p) =>
      (roleFilter === 'ALL' || p.role === roleFilter) &&
      `${p.name} ${p.email} ${p.placeName}`.toLowerCase().includes(words),
  )
  const active = matches.filter((p) => !p.removed)
  const removed = matches.filter((p) => p.removed)

  const setAccess = (member: StaffMember, allow: boolean) =>
    access.mutate(
      { member, allow },
      {
        onSuccess: () => {
          toast.success(allow ? `${member.name} can sign in again` : `${member.name} can't sign in anymore`)
          setPopup(null)
        },
        onError: (e) => toast.error(apiError(e, 'Could not save. Try again.')),
      },
    )

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Staff logins"
        about={everyPlace ? 'Every place. Pick a place to add someone or change branches.' : 'Who can sign in here.'}
        back={isSuperAdmin ? undefined : { name: 'Settings', href: '/settings' }}
        action={
          canChange && !everyPlace ? (
            <Button onClick={() => setAdding(true)}>
              <Plus />
              Add staff
            </Button>
          ) : undefined
        }
      />

      {people.length > LONG_LIST && (
        <div className="flex gap-2">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name or email"
            aria-label="Search staff"
          />
          <Select value={roleFilter} onValueChange={setRoleFilter}>
            <SelectTrigger className="w-36 shrink-0" aria-label="Role">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All roles</SelectItem>
              {Object.entries(ROLE_NAMES).map(([key, name]) => (
                <SelectItem key={key} value={key}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <p className="text-destructive">Could not load staff logins. Refresh the page to try again.</p>
      ) : active.length === 0 ? (
        <p className="text-muted-foreground">{words || roleFilter !== 'ALL' ? 'Nobody matches.' : 'No staff yet.'}</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {active.map((member) => {
            const isMe = member.id === profile.id
            const isOwner = member.role === 'OWNER'
            const isAccountant = member.role === 'ACCOUNTANT'
            const branches = isOwner || isAccountant ? 'All branches' : member.branches.map((b) => b.name).join(', ') || 'No branch yet'
            return (
              <li key={member.id} className="flex items-center gap-3 px-4 py-3">
                <Avatar className="h-10 w-10 max-sm:hidden">
                  <AvatarFallback>{member.name.charAt(0).toUpperCase()}</AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-x-2 font-semibold">
                    <span className="break-words">{member.name}</span>
                    {isMe && <span className="text-sm font-normal text-muted-foreground">You</span>}
                    <Badge variant="secondary">{ROLE_NAMES[member.role] ?? member.role}</Badge>
                    {member.canManagePay && config.features.staffPay && <Badge variant="outline">Staff pay</Badge>}
                  </p>
                  <p className="break-all text-sm text-muted-foreground">{member.email || 'No email'}</p>
                  <p className="text-sm text-muted-foreground">
                    {member.placeName && `${member.placeName} · `}
                    {branches}
                  </p>
                </div>
                {canChange && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label={`Change ${member.name}`}>
                        <MoreVertical />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setPopup({ kind: 'edit', member })}>
                        <Pencil />
                        Edit
                      </DropdownMenuItem>
                      {!isOwner && !isAccountant && !everyPlace && (
                        <DropdownMenuItem onSelect={() => setPopup({ kind: 'branches', member })}>
                          <MapPin />
                          Branches
                        </DropdownMenuItem>
                      )}
                      {!isAccountant && (
                        <DropdownMenuItem onSelect={() => setPopup({ kind: 'pin', member })}>
                          <KeyRound />
                          Device PIN
                        </DropdownMenuItem>
                      )}
                      {!isOwner && !isMe && (
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={() => setPopup({ kind: 'remove', member })}
                        >
                          <UserX />
                          Remove
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {removed.length > 0 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-muted-foreground">
            Removed ({removed.length})
          </summary>
          <ul className="mt-2 divide-y rounded-xl border bg-card">
            {removed.map((member) => (
              <li key={member.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="break-words font-semibold">{member.name}</p>
                  <p className="break-all text-sm text-muted-foreground">{member.email}</p>
                </div>
                {canChange && (
                  <Button variant="outline" disabled={access.isPending} onClick={() => setAccess(member, true)}>
                    Let back in
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}

      {adding && <StaffDialog tenantId={tenantId} onClose={() => setAdding(false)} />}
      {popup?.kind === 'edit' && (
        <StaffDialog tenantId={popup.member.tenantId} member={popup.member} onClose={() => setPopup(null)} />
      )}
      {popup?.kind === 'branches' && (
        <BranchAssignmentManager member={popup.member} onClose={() => setPopup(null)} />
      )}
      {popup?.kind === 'pin' && (
        <KioskPinDialog user={popup.member} open onOpenChange={(open) => !open && setPopup(null)} />
      )}
      {popup?.kind === 'remove' && (
        <Dialog open onOpenChange={(open) => !open && setPopup(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Remove {popup.member.name}?</DialogTitle>
              <DialogDescription>
                They can&apos;t sign in{popup.member.role !== 'ACCOUNTANT' && ', and their device PIN stops working at the next sync'}.
                You can let them back in later.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPopup(null)} disabled={access.isPending}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={() => setAccess(popup.member, false)} disabled={access.isPending}>
                {access.isPending ? 'Removing...' : 'Remove'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
