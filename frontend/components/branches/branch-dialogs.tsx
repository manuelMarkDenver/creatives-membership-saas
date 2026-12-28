'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PhoneInput } from '@/components/ui/phone-input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { branchesApi } from '@/lib/api'
import { nameOf, useRefreshPeople } from '@/lib/hooks/use-people'
import { apiError } from '@/lib/hooks/use-staff'
import { usePlaceConfig } from '@/lib/place-types'
import { pesos } from '@/lib/utils/billing-format'
import type { Branch } from '@/types'

/** Some branch calls hand back the server's words directly, others inside the response. */
export const branchError = (error: unknown, fallback: string) =>
  apiError(error, (error as { message?: string })?.message || fallback)

export function useRefreshBranches() {
  const queryClient = useQueryClient()
  const refreshPeople = useRefreshPeople()
  return () => {
    refreshPeople()
    queryClient.invalidateQueries({ queryKey: ['users', 'profile'] })
  }
}

/** Add a branch, or change one. Mount it only while open. */
export function BranchDialog(props: { branch?: Branch; tenantId: string; extraPrice: number; onClose: () => void }) {
  const { branch } = props
  const { config } = usePlaceConfig()
  const { walkIns } = config.features
  const refresh = useRefreshBranches()
  const [name, setName] = useState(branch?.name ?? '')
  const [address, setAddress] = useState(branch?.address ?? '')
  const [phone, setPhone] = useState(branch?.phoneNumber ?? '')
  const [email, setEmail] = useState(branch?.email ?? '')
  const [main, setMain] = useState(!!branch?.isMainBranch)
  const [walkIn, setWalkIn] = useState(String(branch?.dailyWalkInAmount ?? 100))
  const goodPrice = walkIn !== '' && Number.isInteger(Number(walkIn)) && Number(walkIn) >= 0 && Number(walkIn) <= 100_000
  const ready = !!name.trim() && !!address.trim() && (!walkIns || goodPrice)

  const save = useMutation({
    mutationFn: () => {
      const data = {
        name: name.trim(),
        address: address.trim(),
        isMainBranch: main,
        ...(walkIns ? { dailyWalkInAmount: Number(walkIn) } : {}),
      }
      // An emptied field is saved empty; on a new branch it is left out.
      return branch
        ? branchesApi.update(branch.id, { ...data, phoneNumber: phone.trim(), email: email.trim() })
        : branchesApi.create({
            ...data,
            tenantId: props.tenantId,
            phoneNumber: phone.trim() || undefined,
            email: email.trim() || undefined,
          })
    },
    onSuccess: () => {
      toast.success(branch ? 'Saved' : `Added ${name.trim()}`)
      props.onClose()
    },
    onError: (error) => toast.error(branchError(error, 'Could not save the branch')),
    onSettled: refresh,
  })

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready) save.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>{branch ? `Edit ${branch.name}` : 'Add branch'}</DialogTitle>
            <DialogDescription>
              {!branch && props.extraPrice > 0
                ? `It adds ${pesos(props.extraPrice)} a month from your next payment.`
                : 'A name and an address are needed.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="branch-name">Name</Label>
            <Input id="branch-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="branch-address">Address</Label>
            <Input id="branch-address" value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="branch-phone">Phone (optional)</Label>
              <PhoneInput
                id="branch-phone"
                value={phone}
                saved={branch?.phoneNumber}
                country={config.country}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="branch-email">Email (optional)</Label>
              <Input id="branch-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
          </div>
          {walkIns && (
            <div className="space-y-1.5">
              <Label htmlFor="branch-walk-in">Walk-in price (₱)</Label>
              <Input
                id="branch-walk-in"
                type="number"
                inputMode="numeric"
                min="0"
                max="100000"
                step="1"
                className="max-w-40"
                value={walkIn}
                onChange={(e) => setWalkIn(e.target.value)}
              />
              <p className="text-sm text-muted-foreground">For one day. Whole pesos.</p>
            </div>
          )}
          <Label htmlFor="branch-main" className="flex min-h-11 cursor-pointer items-center gap-3 font-normal">
            <Checkbox id="branch-main" checked={main} onCheckedChange={(on) => setMain(on === true)} />
            <span>
              Main branch
              {main && !branch?.isMainBranch && (
                <span className="block text-sm text-muted-foreground">It takes over from the main branch you have now.</span>
              )}
            </span>
          </Label>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={props.onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || save.isPending}>
              {branch ? 'Save' : 'Add branch'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

interface BranchUser {
  id: string
  firstName: string
  lastName: string
  role: string
}

/** Deletes a branch. The people who use it move to another one first, together or one by one. */
export function DeleteBranchDialog({ branch, others, onClose }: { branch: Branch; others: Branch[]; onClose: () => void }) {
  const { config } = usePlaceConfig()
  const refresh = useRefreshBranches()
  const { data, isLoading, isError } = useQuery({
    queryKey: ['branches', 'users', branch.id],
    queryFn: () => branchesApi.getBranchUsers(branch.id),
    staleTime: 0,
  })
  const users = (data?.users?.all ?? []) as BranchUser[]
  // Someone can be listed twice: by home branch and by access.
  const members = [...new Map(users.filter((u) => u.role === 'CLIENT').map((u) => [u.id, u])).values()]
  const staff = users.filter((u) => u.role !== 'CLIENT')
  const [target, setTarget] = useState(others[0]?.id ?? '')
  const [picks, setPicks] = useState<Record<string, string>>({})
  const [reason, setReason] = useState('')
  const count = `${members.length} ${(members.length === 1 ? config.words.person : config.words.people).toLowerCase()}`

  const remove = useMutation({
    mutationFn: async () => {
      const moves = new Map<string, string[]>()
      for (const m of members) {
        const to = picks[m.id] ?? target
        moves.set(to, [...(moves.get(to) ?? []), m.id])
      }
      for (const [toBranchId, userIds] of moves) {
        await branchesApi.bulkReassignUsers(branch.id, { userIds, toBranchId, reason: reason.trim() })
      }
      // The plain delete is refused while staff still have the branch; this one takes it from them.
      if (staff.length > 0) {
        await branchesApi.forceDelete(branch.id, { reason: reason.trim(), confirmationText: 'FORCE DELETE' })
      } else {
        await branchesApi.delete(branch.id)
      }
    },
    onSuccess: () => {
      toast.success(`Deleted ${branch.name}`)
      onClose()
    },
    onError: (error) => {
      const message = branchError(error, 'Could not delete the branch')
      toast.error(/already assigned to target/i.test(message) ? 'Some of them already use that branch. Pick another one.' : message)
    },
    onSettled: refresh,
  })

  const select = (id: string, value: string, set: (v: string) => void, label?: string) => (
    <Select value={value} onValueChange={set}>
      <SelectTrigger id={id} aria-label={label} className={label ? 'max-w-40' : 'w-full'}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {others.map((b) => (
          <SelectItem key={b.id} value={b.id}>
            {b.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (reason.trim() && !isLoading && !isError) remove.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>Delete {branch.name}?</DialogTitle>
            <DialogDescription>
              {branch.isMainBranch ? 'This is your main branch. ' : ''}Its devices stop working. You can bring the branch back later.
            </DialogDescription>
          </DialogHeader>
          {isLoading ? (
            <p className="text-muted-foreground">Checking who uses it...</p>
          ) : isError ? (
            <p className="text-destructive">Could not check who uses this branch. Close this and try again.</p>
          ) : (
            <>
              {staff.length > 0 && (
                <p>
                  {staff.map(nameOf).join(', ')} will no longer have this branch.
                </p>
              )}
              {members.length > 0 && (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="move-to">Move {count} to</Label>
                    {select('move-to', target, (v) => {
                      setTarget(v)
                      setPicks({})
                    })}
                  </div>
                  {others.length > 1 && (
                    <details>
                      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">
                        Pick a branch for each one
                      </summary>
                      <ul className="max-h-60 divide-y overflow-y-auto rounded-lg border">
                        {members.map((m) => (
                          <li key={m.id} className="flex items-center justify-between gap-3 px-3 py-2">
                            <span className="min-w-0 break-words">{nameOf(m)}</span>
                            {select(`move-${m.id}`, picks[m.id] ?? target, (v) => setPicks((p) => ({ ...p, [m.id]: v })), `Branch for ${nameOf(m)}`)}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="branch-why">Why?</Label>
                <Input id="branch-why" value={reason} onChange={(e) => setReason(e.target.value)} />
              </div>
            </>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Keep it
            </Button>
            <Button type="submit" variant="destructive" disabled={!reason.trim() || isLoading || isError || remove.isPending}>
              Delete branch
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
