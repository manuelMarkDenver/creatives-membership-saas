import { useState } from 'react'
import { toast } from 'react-toastify'
import { MoreVertical } from 'lucide-react'
import { ReasonDialog } from '@/components/members/reason-dialog'
import { Section } from '@/components/members/section'
import { Button } from '@/components/ui/button'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { gymSubscriptionsApi, GymTransaction } from '@/lib/api/gym-subscriptions'
import { useGymMemberTransactions } from '@/lib/hooks/use-gym-subscriptions'
import { nameOf, Person, soldName, usePersonAction } from '@/lib/hooks/use-people'
import { apiError } from '@/lib/hooks/use-staff'
import { manilaDate } from '@/lib/utils/manila-day'
import { peso } from '@/lib/utils/peso'
import { plain } from '@/lib/utils/plain'

const VOID_REASONS = ['Saved twice', 'Wrong person', 'Wrong plan or days', 'Money given back', 'OTHER']

/** What someone paid. `canChange`: owner and managers may void or correct a payment. */
export function Payments({ person, canChange }: { person: Person; canChange: boolean }) {
  const { data, isLoading, isError } = useGymMemberTransactions(person.id)
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<{ job: 'void' | 'correct'; payment: GymTransaction } | null>(null)
  const close = () => setOpen(null)
  const rows = data ?? []

  return (
    <Section title="Payments">
      {isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <p className="text-destructive">Could not load the payments.</p>
      ) : rows.length === 0 ? (
        <p className="text-muted-foreground">No payments yet.</p>
      ) : (
        <ul className="divide-y">
          {(all ? rows : rows.slice(0, 5)).map((t) => {
            const voided = t.status === 'CANCELLED'
            const about = [
              soldName(t.gymMemberSubscription?.gymMembershipPlan?.name),
              plain(t.paymentMethod ?? ''),
              t.processor && `by ${nameOf(t.processor)}`,
              !voided && t.status !== 'COMPLETED' && plain(t.status),
            ].filter(Boolean)
            return (
              <li key={t.id} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1">
                  {manilaDate(t.createdAt)}
                  <span className="block break-words text-sm text-muted-foreground">{about.join(' · ')}</span>
                  {voided && (
                    <span className="block break-words text-sm text-destructive">Voided{t.notes ? `: ${t.notes}` : ''}</span>
                  )}
                </span>
                <span className={`font-semibold tabular-nums ${voided ? 'text-muted-foreground line-through' : ''}`}>
                  {peso(t.amount)}
                </span>
                {canChange && t.status === 'COMPLETED' && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="-mr-2"
                        aria-label={`More for ${peso(t.amount)} on ${manilaDate(t.createdAt)}`}
                      >
                        <MoreVertical />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setOpen({ job: 'correct', payment: t })}>Correct amount</DropdownMenuItem>
                      <DropdownMenuItem className="text-destructive" onSelect={() => setOpen({ job: 'void', payment: t })}>
                        Void
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {!all && rows.length > 5 && (
        <Button variant="outline" onClick={() => setAll(true)}>
          Show all {rows.length}
        </Button>
      )}

      {open?.job === 'correct' && <CorrectDialog person={person} payment={open.payment} onClose={close} />}
      {open?.job === 'void' && (
        <ReasonDialog
          title={`Void ${peso(open.payment.amount)}?`}
          about="The days it paid for are taken back, and it no longer counts as money in. This can't be undone."
          reasons={VOID_REASONS.map((r) => ({ value: r, label: plain(r) }))}
          confirm="Void payment"
          danger
          done="Payment voided"
          run={({ reason, notes }) =>
            gymSubscriptionsApi.voidPayment(
              person.id,
              open.payment.id,
              [reason !== 'OTHER' && reason, notes].filter(Boolean).join('. '),
            )
          }
          onClose={close}
        />
      )}
    </Section>
  )
}

function CorrectDialog({ person, payment, onClose }: { person: Person; payment: GymTransaction; onClose: () => void }) {
  const action = usePersonAction()
  const [amount, setAmount] = useState(String(Number(payment.amount)))
  const [reason, setReason] = useState('')
  const ready =
    amount !== '' &&
    Number(amount) >= 0 &&
    Number(amount) <= 1_000_000 &&
    Number(amount) !== Number(payment.amount) &&
    !!reason.trim()

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!ready) return
    action.mutate(
      () => gymSubscriptionsApi.correctPayment(person.id, payment.id, { amount: Number(amount), reason: reason.trim() }),
      {
        onSuccess: () => {
          toast.success('Amount corrected')
          onClose()
        },
        onError: (error) => toast.error(apiError(error, 'Could not correct the amount')),
      },
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Correct the amount</DialogTitle>
            <DialogDescription>Now {peso(payment.amount)}. Their days stay the same.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="correct-amount">Right amount (₱)</Label>
            <Input
              id="correct-amount"
              type="number"
              inputMode="decimal"
              min="0"
              max="1000000"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="correct-why">Why?</Label>
            <Input id="correct-why" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Go back
            </Button>
            <Button type="submit" disabled={!ready || action.isPending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
