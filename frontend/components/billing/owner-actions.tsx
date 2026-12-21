'use client'

import { useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Minus, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { billingApi, BillingCycle, BillingOverview } from '@/lib/api/billing'
import { billingKeys, useBillingAction } from '@/lib/hooks/use-billing'
import { addDaysTo, count, formatDay, pesos } from '@/lib/utils/billing-format'

interface Props {
  billing: BillingOverview
  tenantId?: string
}

function Stepper({
  label,
  value,
  min,
  onChange,
}: {
  label: string
  value: number
  min: number
  onChange: (value: number) => void
}) {
  return (
    <div className="flex items-center gap-3" role="group" aria-label={label}>
      <Button
        variant="outline"
        size="icon"
        aria-label="One block less"
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
      >
        <Minus className="h-4 w-4" />
      </Button>
      <span className="min-w-20 text-center font-medium" aria-live="polite">
        {count(value, 'block')}
      </span>
      <Button variant="outline" size="icon" aria-label="One block more" onClick={() => onChange(value + 1)}>
        <Plus className="h-4 w-4" />
      </Button>
    </div>
  )
}

const Preview = ({ children }: { children: React.ReactNode }) => (
  <div className="min-h-16 rounded-md bg-muted p-3 text-sm">{children}</div>
)

/** More blocks now, with the exact pro-rated amount from the server before asking for them. */
export function AddBlocks({ billing, tenantId }: Props) {
  const [add, setAdd] = useState(1)
  const people = billing.words.people.toLowerCase()
  const { data: quote, error } = useQuery({
    queryKey: [...billingKeys.place(tenantId), 'add-quote', add],
    queryFn: () => billingApi.quoteAddBlocks(add, tenantId),
    placeholderData: keepPreviousData,
    retry: false,
  })
  const request = useBillingAction(
    () => billingApi.addBlocks(add, tenantId),
    (result) => (result.invoice ? 'Invoice made. The blocks start once it is paid.' : 'Blocks added.'),
  )

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Add blocks</CardTitle>
        <CardDescription>
          One block is {billing.blockSize} more {people}.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Stepper label="Blocks to add" value={add} min={1} onChange={setAdd} />
        <Preview>
          {error ? (
            <p className="text-red-600">{error.message}</p>
          ) : !quote ? (
            <p>Working out the price...</p>
          ) : (
            <>
              <p className="font-medium">
                {quote.free ? 'Free during your trial' : `${pesos(quote.amount)} now`}
              </p>
              <p className="text-muted-foreground">
                {quote.free
                  ? `Up to ${quote.limit} ${people} right away. You pay for them from your first payment.`
                  : `For the ${count(quote.daysLeft, 'paid day')} left. Up to ${quote.limit} ${people} once it is paid.`}
              </p>
            </>
          )}
        </Preview>
        <Button onClick={() => request.mutate(undefined)} disabled={!quote || !!error || request.isPending}>
          {request.isPending ? 'Adding...' : `Add ${count(add, 'block')}`}
        </Button>
      </CardContent>
    </Card>
  )
}

/** Pays for the next month or year. */
export function Renew({ billing, tenantId }: Props) {
  const [cycle, setCycle] = useState<BillingCycle>(billing.cycle)
  const [blocks, setBlocks] = useState<number | undefined>()
  const people = billing.words.people.toLowerCase()
  const input = { cycle, ...(blocks !== undefined && { blocks }) }
  const { data: quote, error } = useQuery({
    queryKey: [...billingKeys.place(tenantId), 'renewal-quote', input],
    queryFn: () => billingApi.quoteRenewal(input, tenantId),
    placeholderData: keepPreviousData,
    retry: false,
  })
  const request = useBillingAction(
    () => billingApi.renew(input, tenantId),
    'Invoice made. Your new period starts once it is paid.',
  )

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{billing.onTrial ? 'Start paying' : 'Renew'}</CardTitle>
        <CardDescription>Pay for the next month or year.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex gap-2" role="group" aria-label="Pay by">
            {(['MONTHLY', 'YEARLY'] as const).map((c) => (
              <Button
                key={c}
                size="sm"
                variant={cycle === c ? 'default' : 'outline'}
                aria-pressed={cycle === c}
                onClick={() => setCycle(c)}
              >
                {c === 'MONTHLY' ? 'Month' : 'Year'}
              </Button>
            ))}
          </div>
          {billing.canAddBlocks && quote && (
            <Stepper
              label="Blocks for the next period"
              value={blocks ?? quote.blocks}
              min={quote.lowestBlocks}
              onChange={setBlocks}
            />
          )}
        </div>
        <Preview>
          {error ? (
            <p className="text-red-600">{error.message}</p>
          ) : !quote ? (
            <p>Working out the price...</p>
          ) : (
            <>
              <p className="font-medium">{pesos(quote.amount)}</p>
              <p className="text-muted-foreground">
                {formatDay(quote.periodStart)} to {formatDay(quote.lastDay)}, up to {quote.limit} {people}
                {quote.branches > 1 && `, ${quote.branches} branches`}.
              </p>
            </>
          )}
        </Preview>
        <Button onClick={() => request.mutate(undefined)} disabled={!quote || !!error || request.isPending}>
          {request.isPending ? 'Making the invoice...' : 'Get the invoice'}
        </Button>
      </CardContent>
    </Card>
  )
}

/** Fewer blocks from the next period on. */
export function NextPeriod({ billing, tenantId }: Props) {
  const save = useBillingAction(
    (blocks: number | null) => billingApi.setNextBlocks(blocks, tenantId),
    'Saved for the next period.',
  )
  const { upcomingBlocks: highest, lowestNextBlocks: lowest, nextBlocks } = billing
  const choices = Array.from({ length: highest - lowest + 1 }, (_, i) => highest - i)
  if (choices.length < 2) return null

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Use fewer blocks</CardTitle>
        <CardDescription>
          Starts {formatDay(addDaysTo(billing.lastDay, 1))}. No refund for this period. Your people now need at least{' '}
          {count(lowest, 'block')}.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        <Label htmlFor="next-blocks">Blocks next period</Label>
        <Select
          value={String(nextBlocks ?? highest)}
          onValueChange={(v) => save.mutate(Number(v) === highest ? null : Number(v))}
          disabled={save.isPending}
        >
          <SelectTrigger id="next-blocks" className="w-64">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {choices.map((n) => (
              <SelectItem key={n} value={String(n)}>
                {count(n, 'block')} (up to {n * billing.blockSize})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </CardContent>
    </Card>
  )
}
