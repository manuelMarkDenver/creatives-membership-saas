'use client'

import { useState } from 'react'
import { Crown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { billingApi, BillingOverview, PriceGroupKey, UpdateBillingData } from '@/lib/api/billing'
import { useBillingAction } from '@/lib/hooks/use-billing'
import { addDaysTo, formatDay } from '@/lib/utils/billing-format'

const USUAL = 'usual'

/** Super admin: free of charge, price group, blocks and the end of the period. */
export function AdminControls({ billing }: { billing: BillingOverview }) {
  const admin = billing.admin!
  const tenantId = billing.tenant.id
  const [blocks, setBlocks] = useState(String(billing.blocks))
  const [lastDay, setLastDay] = useState('')
  const update = useBillingAction((data: UpdateBillingData) => billingApi.update(tenantId, data), 'Billing saved.')
  const extend = useBillingAction(() => billingApi.extend(tenantId, lastDay), 'Period extended.')
  const unpaid = billing.invoices.some((i) => i.status === 'PENDING')
  const locked = unpaid || update.isPending
  const usual = admin.groups.find((g) => g.key === admin.placeTypeGroup)
  const newBlocks = Number(blocks)

  return (
    <Card className="border-amber-300 dark:border-amber-800">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <Crown className="h-4 w-4 text-amber-500" />
          Super admin
        </CardTitle>
        <CardDescription>
          {unpaid
            ? 'Mark the invoice as paid or cancel it before changing the plan.'
            : 'Changes here start right away and make no invoice.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 md:grid-cols-2">
        <div className="flex items-start gap-3 md:col-span-2">
          <Switch
            id="complimentary"
            checked={billing.complimentary}
            disabled={locked}
            onCheckedChange={(complimentary) => update.mutate({ complimentary })}
          />
          <div>
            <Label htmlFor="complimentary">Free of charge</Label>
            <p className="text-sm text-muted-foreground">
              No limit and nothing to pay. Turning it off starts a free trial if the place has never paid or its period
              is over.
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="price-group">Price group</Label>
          <Select
            value={admin.priceGroupOverride || admin.priceGroup !== admin.placeTypeGroup ? admin.priceGroup : USUAL}
            disabled={locked}
            onValueChange={(v) => update.mutate({ priceGroup: v === USUAL ? null : (v as PriceGroupKey) })}
          >
            <SelectTrigger id="price-group">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={USUAL}>
                Usual for {admin.placeTypeLabel}: {usual?.label}
              </SelectItem>
              {admin.groups.map((g) => (
                <SelectItem key={g.key} value={g.key}>
                  {g.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {!admin.pricesAreCurrent && (
            <div className="space-y-2 text-sm text-muted-foreground">
              <p>This place still has older prices.</p>
              <Button
                variant="outline"
                size="sm"
                disabled={locked}
                onClick={() => update.mutate({ useCurrentPrices: true })}
              >
                Use today&apos;s prices
              </Button>
            </div>
          )}
        </div>

        {billing.canAddBlocks && (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault()
              update.mutate({ blocks: newBlocks })
            }}
          >
            <Label htmlFor="admin-blocks">Blocks of {billing.blockSize}</Label>
            <div className="flex gap-2">
              <Input
                id="admin-blocks"
                type="number"
                min={1}
                className="w-28"
                value={blocks}
                onChange={(e) => setBlocks(e.target.value)}
              />
              <Button
                type="submit"
                variant="outline"
                disabled={locked || !Number.isInteger(newBlocks) || newBlocks < 1 || newBlocks === billing.blocks}
              >
                Save
              </Button>
            </div>
          </form>
        )}

        {!billing.complimentary && (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault()
              extend.mutate(undefined, { onSuccess: () => setLastDay('') })
            }}
          >
            <Label htmlFor="extend-until">Extend for free until</Label>
            <div className="flex gap-2">
              <Input
                id="extend-until"
                type="date"
                className="w-44"
                min={addDaysTo(billing.lastDay, 1)}
                value={lastDay}
                onChange={(e) => setLastDay(e.target.value)}
              />
              <Button type="submit" variant="outline" disabled={!lastDay || extend.isPending}>
                Extend
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">Now until {formatDay(billing.lastDay)}.</p>
          </form>
        )}
      </CardContent>
    </Card>
  )
}
