'use client'

import { useState } from 'react'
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
import { isFrozen, nameOf, paidUntil, passOf, Person, usePersonAction } from '@/lib/hooks/use-people'
import { usePlans } from '@/lib/hooks/use-plans'
import { apiError } from '@/lib/hooks/use-staff'
import { cn } from '@/lib/utils'
import { addDays, manilaDate } from '@/lib/utils/manila-day'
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

const OTHER = 'other'

/** Sells a plan or any number of days, for the amount paid. Mount it only while open. */
export function SellDialog({ person, onClose }: { person: Person; onClose: () => void }) {
  const action = usePersonAction()
  const { data, isLoading, isError } = usePlans(true)
  const plans = (data ?? []).filter((p) => p.isActive && !p.isDeleted)
  const pass = passOf(person)
  const [choice, setChoice] = useState<string | null>(null)
  const [days, setDays] = useState('30')
  const [typed, setTyped] = useState<string | null>(null)

  // Until someone picks: the plan they have, if it is still sold.
  const usual = plans.find((p) => p.id === pass?.gymMembershipPlan?.id)?.id
  const picked = choice ?? usual ?? (plans.length === 0 && !isLoading ? OTHER : '')
  const plan = plans.find((p) => p.id === picked)
  const length = plan ? plan.duration : picked === OTHER && goodDays(days) ? Number(days) : null

  // The plan's price, unless someone typed another amount.
  const price = plan ?? plans.find((p) => p.duration === length)
  const amount = typed ?? (price ? String(Number(price.price)) : '')
  const ready = length !== null && amount !== '' && Number(amount) >= 0 && Number(amount) <= 1_000_000

  const until = length === null ? null : manilaDate(`${addDays(paidUntil(person), length)}T12:00:00+08:00`)
  const frozen = isFrozen(pass)
  const word = pass ? 'Renew' : 'Sell'

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!ready) return
    action.mutate(
      () =>
        membersApi.renewMembership(person.id, {
          ...(plan ? { planId: plan.id } : { days: Number(days) }),
          amount: Number(amount),
        }),
      {
        onSuccess: () => {
          toast.success(`${nameOf(person)} is good until ${until}`)
          onClose()
        },
        onError: (error) => toast.error(apiError(error, 'Could not save the payment')),
      },
    )
  }

  const row = (value: string, name: string, about?: string, cost?: string) => (
    <label
      key={value}
      className={cn('flex min-h-12 cursor-pointer items-center gap-3 px-4 py-2', picked === value && 'bg-accent')}
    >
      <input
        type="radio"
        name="plan"
        className="h-4 w-4 accent-primary"
        checked={picked === value}
        onChange={() => {
          setChoice(value)
          setTyped(null)
        }}
      />
      <span className="min-w-0 flex-1">
        <span className="block break-words font-semibold">{name}</span>
        {about && <span className="block text-sm text-muted-foreground">{about}</span>}
      </span>
      {cost && <span className="font-semibold tabular-nums">{cost}</span>}
    </label>
  )

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{pass ? `Renew ${nameOf(person)}` : `Sell a pass to ${nameOf(person)}`}</DialogTitle>
            <DialogDescription>
              {until ? `Good until ${until}.` : 'Pick a plan or a number of days.'}
              {frozen && ' This also unfreezes their pass.'}
            </DialogDescription>
          </DialogHeader>
          {isLoading ? (
            <p className="text-muted-foreground">Loading...</p>
          ) : (
            <>
              {isError && <p className="text-destructive">Could not load the plans. You can still sell by days.</p>}
              {plans.length > 0 && (
                <div role="radiogroup" aria-label="Plan" className="divide-y overflow-hidden rounded-xl border bg-card">
                  {plans.map((p) => row(p.id, p.name, p.duration === 1 ? '1 day' : `${p.duration} days`, peso(p.price)))}
                  {row(OTHER, 'Other length')}
                </div>
              )}
              {picked === OTHER && (
                <DaysField value={days} onChange={setDays} />
              )}
              <div className="space-y-1.5">
                <Label htmlFor="sell-amount">Amount paid (₱)</Label>
                <Input
                  id="sell-amount"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  max="1000000"
                  step="0.01"
                  value={amount}
                  onChange={(e) => setTyped(e.target.value)}
                  placeholder="0 if free"
                />
              </div>
            </>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Go back
            </Button>
            <Button type="submit" disabled={!ready || action.isPending}>
              {word}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
