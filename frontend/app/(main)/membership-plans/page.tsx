'use client'

import { useState } from 'react'
import { toast } from 'react-toastify'
import { MoreVertical, Pencil, Plus, Tag, Trash2 } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { PlanDialog } from '@/components/plans/plan-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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
import { Plan, planError, usePlanActions, usePlans } from '@/lib/hooks/use-plans'
import { usePlaceConfig } from '@/lib/place-types'
import { peso } from '@/lib/utils/peso'

const days = (n: number) => (n === 1 ? '1 day' : `${n} days`)

export default function PlansPage() {
  const { data: profile } = useProfile()
  const { config } = usePlaceConfig()
  const role = profile?.role as string | undefined
  const canChange = role === 'OWNER' || role === 'MANAGER'
  const canSee = canChange || role === 'STAFF'

  const { data, isLoading, isError } = usePlans(canSee)
  const { toggle, remove, restore } = usePlanActions()
  const [editing, setEditing] = useState<Plan | 'new' | null>(null)
  const [deleting, setDeleting] = useState<Plan | null>(null)
  const [reason, setReason] = useState('')

  if (!profile) return <p className="text-muted-foreground">Loading...</p>
  if (role === 'SUPER_ADMIN') {
    return <p className="text-muted-foreground">Plans belong to one place. Its owner or manager changes them.</p>
  }
  if (!canSee) return <p className="text-muted-foreground">Only owners, managers and staff can see plans.</p>

  const plans = (data ?? []).filter((p) => !p.isDeleted)
  const deleted = (data ?? []).filter((p) => p.isDeleted)
  const busy = toggle.isPending || remove.isPending || restore.isPending
  const { person, people } = config.words
  const count = (n: number) => `${n} ${(n === 1 ? person : people).toLowerCase()}`

  const toggleSelling = (plan: Plan) =>
    toggle.mutate(plan.id, {
      onSuccess: () =>
        toast.success(plan.isActive ? `"${plan.name}" is no longer for sale` : `"${plan.name}" is for sale again`),
      onError: (e) => toast.error(planError(e, 'Could not change the plan')),
    })

  const closeDelete = () => {
    setDeleting(null)
    setReason('')
  }

  const confirmDelete = (e: React.FormEvent) => {
    e.preventDefault()
    if (!deleting) return
    remove.mutate(
      { id: deleting.id, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(`Deleted "${deleting.name}"`)
          closeDelete()
        },
        onError: (error) => toast.error(planError(error, 'Could not delete the plan')),
      },
    )
  }

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader
        title="Plans"
        about={`What ${people.toLowerCase()} can buy.`}
        action={
          canChange && (
            <Button onClick={() => setEditing('new')}>
              <Plus />
              Add plan
            </Button>
          )
        }
      />

      {isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <p className="text-destructive">Could not load the plans. Refresh the page to try again.</p>
      ) : (
        <>
          {plans.length === 0 ? (
            <p className="text-muted-foreground">No plans yet.</p>
          ) : (
            <ul className="divide-y rounded-xl border bg-card">
              {plans.map((plan) => (
                <li key={plan.id} className="flex items-start gap-2 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 break-words font-semibold">
                      {plan.name}
                      {!plan.isActive && <Badge variant="secondary">Not for sale</Badge>}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {days(plan.duration)} · {count(plan.memberCount)}
                    </p>
                    {plan.description && <p className="mt-1 break-words text-sm">{plan.description}</p>}
                    {plan.benefits.length > 0 && (
                      <p className="mt-1 break-words text-sm text-muted-foreground">{plan.benefits.join(' · ')}</p>
                    )}
                  </div>
                  <p className="shrink-0 font-semibold tabular-nums">{peso(plan.price)}</p>
                  {canChange && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="-mr-2 -mt-2" aria-label={`More for ${plan.name}`}>
                          <MoreVertical />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setEditing(plan)}>
                          <Pencil />
                          Edit
                        </DropdownMenuItem>
                        <DropdownMenuItem disabled={busy} onSelect={() => toggleSelling(plan)}>
                          <Tag />
                          {plan.isActive ? 'Stop selling' : 'Sell again'}
                        </DropdownMenuItem>
                        <DropdownMenuItem className="text-destructive" onSelect={() => setDeleting(plan)}>
                          <Trash2 />
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </li>
              ))}
            </ul>
          )}

          {canChange && deleted.length > 0 && (
            <details>
              <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-muted-foreground">
                Deleted ({deleted.length})
              </summary>
              <ul className="divide-y rounded-xl border bg-card">
                {deleted.map((plan) => (
                  <li key={plan.id} className="flex items-center justify-between gap-2 px-4 py-2">
                    <span className="min-w-0 break-words">
                      {plan.name}{' '}
                      <span className="text-sm text-muted-foreground">
                        {peso(plan.price)}, {days(plan.duration)}
                      </span>
                    </span>
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        restore.mutate(plan.id, {
                          onSuccess: () => toast.success(`"${plan.name}" is back and for sale`),
                          onError: (e) => toast.error(planError(e, 'Could not bring the plan back')),
                        })
                      }
                    >
                      Bring back
                    </Button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}

      {editing && <PlanDialog plan={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}

      <Dialog open={!!deleting} onOpenChange={(open) => !open && closeDelete()}>
        <DialogContent>
          {deleting && deleting.memberCount > 0 ? (
            <>
              <DialogHeader>
                <DialogTitle>&quot;{deleting.name}&quot; can&apos;t be deleted</DialogTitle>
                <DialogDescription>
                  {count(deleting.memberCount)} still on it.{' '}
                  {deleting.isActive
                    ? 'You can stop selling it: they keep their pass, and nobody new can buy it.'
                    : 'It is already not for sale, so nobody new can buy it.'}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="ghost" onClick={closeDelete}>
                  Close
                </Button>
                {deleting.isActive && (
                  <Button
                    onClick={() => {
                      toggleSelling(deleting)
                      closeDelete()
                    }}
                  >
                    Stop selling
                  </Button>
                )}
              </DialogFooter>
            </>
          ) : (
            <form onSubmit={confirmDelete} className="space-y-4">
              <DialogHeader>
                <DialogTitle>Delete &quot;{deleting?.name}&quot;?</DialogTitle>
                <DialogDescription>Nobody can buy it any more. You can bring it back later.</DialogDescription>
              </DialogHeader>
              <Input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Why? (optional)"
                aria-label="Why (optional)"
              />
              <DialogFooter>
                <Button type="button" variant="ghost" onClick={closeDelete}>
                  Keep it
                </Button>
                <Button type="submit" variant="destructive" disabled={remove.isPending}>
                  Delete
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
