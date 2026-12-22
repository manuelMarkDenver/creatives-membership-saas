'use client'

import { useState } from 'react'
import { PayInvoice } from '@/components/billing/pay-invoice'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { billingApi, BillingInvoice } from '@/lib/api/billing'
import { useBillingAction } from '@/lib/hooks/use-billing'
import { count, formatDay, pesos } from '@/lib/utils/billing-format'

const METHODS = ['GCash', 'Maya', 'Bank transfer', 'Cash', 'Other']

function whatFor(i: BillingInvoice): string {
  if (i.type === 'ADD_BLOCKS') {
    return `${count(i.blocks - i.previousBlocks, 'more block')}, ${i.previousBlocks} to ${i.blocks}`
  }
  const branches = i.branches > 1 ? `, ${i.branches} branches` : ''
  return `One ${i.cycle === 'YEARLY' ? 'year' : 'month'}, ${count(i.blocks, 'block')}${branches}`
}

/** The one invoice waiting for payment. Super admins mark it paid here. */
export function UnpaidInvoice({
  invoice,
  tenantId,
  isSuperAdmin,
}: {
  invoice: BillingInvoice
  tenantId?: string
  isSuperAdmin: boolean
}) {
  const [method, setMethod] = useState(METHODS[0])
  const [reference, setReference] = useState('')
  const cancel = useBillingAction(() => billingApi.cancelInvoice(invoice.id, tenantId), 'Invoice cancelled.')
  const markPaid = useBillingAction(
    () => billingApi.markPaid(invoice.id, { method, ...(reference.trim() && { reference: reference.trim() }) }),
    'Marked as paid.',
  )
  const busy = cancel.isPending || markPaid.isPending

  return (
    <Card className="border-blue-300 dark:border-blue-800">
      <CardHeader>
        <CardTitle className="text-lg">
          Invoice #{invoice.number}: {pesos(invoice.amount)} to pay
        </CardTitle>
        <CardDescription>
          {whatFor(invoice)}. {formatDay(invoice.periodStart)} to {formatDay(invoice.lastDay)}.{' '}
          {invoice.type === 'ADD_BLOCKS' ? 'The blocks start' : 'The new period counts'} once Tap1k has your payment.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <PayInvoice invoice={invoice} isSuperAdmin={isSuperAdmin} />
        {isSuperAdmin && (
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="paid-method">Paid with</Label>
              <Select value={method} onValueChange={setMethod}>
                <SelectTrigger id="paid-method" className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {METHODS.map((m) => (
                    <SelectItem key={m} value={m}>
                      {m}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="paid-reference">Reference (optional)</Label>
              <Input
                id="paid-reference"
                className="w-56"
                maxLength={120}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </div>
            <Button onClick={() => markPaid.mutate(undefined)} disabled={busy}>
              {markPaid.isPending ? 'Saving...' : 'Mark as paid'}
            </Button>
          </div>
        )}
        <Button variant="outline" size="sm" onClick={() => cancel.mutate(undefined)} disabled={busy}>
          {cancel.isPending ? 'Cancelling...' : 'Cancel this invoice'}
        </Button>
      </CardContent>
    </Card>
  )
}

const STATUS: Record<BillingInvoice['status'], { label: string; variant: 'default' | 'secondary' | 'outline' }> = {
  PAID: { label: 'Paid', variant: 'default' },
  PENDING: { label: 'To pay', variant: 'secondary' },
  CANCELLED: { label: 'Cancelled', variant: 'outline' },
}

/** An instant as its Manila day. */
const manilaDate = (iso: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric' }).format(
    new Date(iso),
  )

export function Invoices({ invoices }: { invoices: BillingInvoice[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Invoices</CardTitle>
      </CardHeader>
      <CardContent>
        {invoices.length === 0 ? (
          <p className="text-sm text-muted-foreground">No invoices yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>#</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>For</TableHead>
                  <TableHead>Covers</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoices.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell>{i.number}</TableCell>
                    <TableCell className="whitespace-nowrap">{manilaDate(i.createdAt)}</TableCell>
                    <TableCell>{whatFor(i)}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {formatDay(i.periodStart)} to {formatDay(i.lastDay)}
                    </TableCell>
                    <TableCell className="text-right">{pesos(i.amount)}</TableCell>
                    <TableCell>
                      <Badge variant={STATUS[i.status].variant}>{STATUS[i.status].label}</Badge>
                      {i.paidAt && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {manilaDate(i.paidAt)}, {i.paymentMethod}
                          {i.paymentRef && ` (${i.paymentRef})`}
                          {i.paidBy && `, by ${i.paidBy}`}
                        </p>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
