'use client'

import { useState } from 'react'
import { Copy } from 'lucide-react'
import { toast } from 'react-toastify'
import { HowToPay, PayNowButton } from '@/components/billing/pay-now'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { BillingInvoice } from '@/lib/api/billing'
import { paymentsAdminApi } from '@/lib/api/billing-payments'
import { useBillingAction } from '@/lib/hooks/use-billing'
import { usePayView } from '@/lib/hooks/use-pay'

/** Paying the unpaid invoice: the button, the page to send to whoever pays, and how to pay by hand. */
export function PayInvoice({ invoice, isSuperAdmin }: { invoice: BillingInvoice; isSuperAdmin: boolean }) {
  const { data } = usePayView(invoice.payToken)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/pay/${invoice.payToken}`)
      toast.success('Link copied.')
    } catch {
      toast.error('Could not copy. Open the pay page and copy its address.')
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-2">
        {!isSuperAdmin && data?.canPayOnline && <PayNowButton token={invoice.payToken} />}
        <Button variant="outline" onClick={copy}>
          <Copy />
          Copy pay link
        </Button>
        <Button variant="outline" asChild>
          <a href={`/pay/${invoice.payToken}`} target="_blank" rel="noopener">
            Open pay page
          </a>
        </Button>
      </div>
      {data && <HowToPay text={data.howToPay} online={data.canPayOnline} />}
      {isSuperAdmin && <PaymentLink key={invoice.paymentLink ?? ''} invoice={invoice} />}
    </div>
  )
}

/** Super admin: a payment link made elsewhere, behind the Pay now button. */
function PaymentLink({ invoice }: { invoice: BillingInvoice }) {
  const saved = invoice.paymentLink ?? ''
  const [link, setLink] = useState(saved)
  const save = useBillingAction(
    (value: string | null) => paymentsAdminApi.setLink(invoice.id, value),
    (result) => (result.paymentLink ? 'Link saved.' : 'Link removed.'),
  )
  return (
    <form
      className="space-y-1"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate(link.trim())
      }}
    >
      <Label htmlFor="payment-link">Payment link (optional)</Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id="payment-link"
          type="url"
          inputMode="url"
          placeholder="https://"
          className="min-w-0 max-w-md flex-1 basis-56"
          maxLength={1000}
          value={link}
          onChange={(e) => setLink(e.target.value)}
        />
        <Button type="submit" variant="outline" disabled={!link.trim() || link.trim() === saved || save.isPending}>
          {saved ? 'Replace' : 'Save'}
        </Button>
        {saved && (
          <Button type="button" variant="outline" disabled={save.isPending} onClick={() => save.mutate(null)}>
            Remove
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        Pay now opens this link. Mark the invoice as paid yourself once the money is in.
      </p>
    </form>
  )
}
