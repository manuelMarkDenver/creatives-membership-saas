'use client'

import { useState } from 'react'
import Link from 'next/link'
import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { membersApi } from '@/lib/api/gym-members'
import { nameOf, passOf, Person, usePersonAction } from '@/lib/hooks/use-people'
import { usePlans } from '@/lib/hooks/use-plans'
import { apiError } from '@/lib/hooks/use-staff'
import { cn } from '@/lib/utils'
import { addDays, manilaDate, manilaDay, manilaDaysUntil } from '@/lib/utils/manila-day'
import { peso } from '@/lib/utils/peso'

/** Common lengths as buttons, any other number typed in. */
export function DaysField({ value, onChange }: { value: string; onChange: (days: string) => void }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="days">Days</Label>
      <div className="flex flex-wrap gap-2">
        {['1', '7', '30', '90', '365'].map((d) => (
          <Button
            key={d}
            type="button"
            variant={value === d ? 'secondary' : 'outline'}
            aria-pressed={value === d}
            onClick={() => onChange(d)}
          >
            {d}
          </Button>
        ))}
        <Input
          id="days"
          type="number"
          inputMode="numeric"
          min="1"
          max="365"
          step="1"
          className="w-24"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    </div>
  )
}

export const goodDays = (days: string) => Number.isInteger(Number(days)) && Number(days) >= 1 && Number(days) <= 365

export function RenewDialog({ person, onClose }: { person: Person; onClose: () => void }) {
  const action = usePersonAction()
  const [days, setDays] = useState('30')
  const pass = passOf(person)
  const plan = pass?.gymMembershipPlan
  const usual = (d: string) => (plan && plan.duration === Number(d) && Number(plan.price) > 0 ? String(Number(plan.price)) : '')
  const [amount, setAmount] = useState(usual('30'))
  const ready = goodDays(days) && amount !== '' && Number(amount) >= 0

  const from =
    pass && pass.status === 'ACTIVE' && manilaDaysUntil(pass.endDate) >= 0 ? manilaDay(pass.endDate) : manilaDay()

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!ready) return
    action.mutate(
      () => membersApi.renewMembership(person.id, { days: Number(days), amount: Number(amount) }),
      {
        onSuccess: () => {
          toast.success(`Renewed ${nameOf(person)}`)
          onClose()
        },
        onError: (error) => toast.error(apiError(error, 'Could not renew')),
      },
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Renew {nameOf(person)}</DialogTitle>
            <DialogDescription>
              {goodDays(days) ? `Good until ${manilaDate(`${addDays(from, Number(days))}T12:00:00+08:00`)}.` : 'Pick 1 to 365 days.'}
            </DialogDescription>
          </DialogHeader>
          <DaysField
            value={days}
            onChange={(d) => {
              setDays(d)
              // Their plan's price, unless someone typed another amount.
              if (amount === '' || amount === usual(days)) setAmount(usual(d))
            }}
          />
          <div className="space-y-1.5">
            <Label htmlFor="renew-amount">Amount paid (₱)</Label>
            <Input
              id="renew-amount"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0 if free"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Go back
            </Button>
            <Button type="submit" disabled={!ready || action.isPending}>
              Renew
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function PickPlanDialog({ person, onClose }: { person: Person; onClose: () => void }) {
  const action = usePersonAction()
  const { data, isLoading, isError } = usePlans(true)
  const plans = (data ?? []).filter((p) => p.isActive && !p.isDeleted)
  const [picked, setPicked] = useState('')

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!picked) return
    action.mutate(() => membersApi.assignMembershipPlan(person.id, picked), {
      onSuccess: () => {
        toast.success(`${nameOf(person)} has a new plan`)
        onClose()
      },
      onError: (error) => toast.error(apiError(error, 'Could not give the plan')),
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Pick a plan for {nameOf(person)}</DialogTitle>
            <DialogDescription>It starts today. The price is recorded as paid.</DialogDescription>
          </DialogHeader>
          {isLoading ? (
            <p className="text-muted-foreground">Loading...</p>
          ) : isError ? (
            <p className="text-destructive">Could not load the plans.</p>
          ) : plans.length === 0 ? (
            <p className="text-muted-foreground">
              No plans for sale yet.{' '}
              <Link href="/membership-plans" className="font-semibold text-primary underline">
                Go to Plans
              </Link>
            </p>
          ) : (
            <div role="radiogroup" aria-label="Plan" className="divide-y rounded-xl border bg-card">
              {plans.map((plan) => (
                <label
                  key={plan.id}
                  className={cn('flex min-h-12 cursor-pointer items-center gap-3 px-4 py-2', picked === plan.id && 'bg-accent')}
                >
                  <input
                    type="radio"
                    name="plan"
                    className="h-4 w-4 accent-primary"
                    checked={picked === plan.id}
                    onChange={() => setPicked(plan.id)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words font-semibold">{plan.name}</span>
                    <span className="block text-sm text-muted-foreground">
                      {plan.duration === 1 ? '1 day' : `${plan.duration} days`}
                    </span>
                  </span>
                  <span className="font-semibold tabular-nums">{peso(plan.price)}</span>
                </label>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Go back
            </Button>
            <Button type="submit" disabled={!picked || action.isPending}>
              Give plan
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
