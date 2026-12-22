'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { paymentsAdminApi } from '@/lib/api/billing-payments'
import { billingKeys, useBillingAction } from '@/lib/hooks/use-billing'

/** Super admin: the "How to pay" text on every unpaid invoice. */
export function HowToPayEditor() {
  const { data, error } = useQuery({
    queryKey: [...billingKeys.all, 'how-to-pay'],
    queryFn: paymentsAdminApi.getHowToPay,
  })
  if (error) return <p className="text-destructive">Could not load this. Refresh the page to try again.</p>
  if (!data) return <p className="text-muted-foreground">Loading...</p>
  return <Editor key={data.text} saved={data.text} />
}

function Editor({ saved }: { saved: string }) {
  const [text, setText] = useState(saved)
  const save = useBillingAction((value: string) => paymentsAdminApi.setHowToPay(value), 'Saved.')
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate(text)
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="how-to-pay">GCash or bank details</Label>
        <Textarea
          id="how-to-pay"
          rows={5}
          maxLength={1000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'GCash: name and number\nBank: bank, name and account number\nSend a photo of the receipt to Tap1k.'}
        />
      </div>
      <p className="text-sm text-muted-foreground">
        Every place sees this on its unpaid invoice, and so does anyone with a pay link.
      </p>
      <Button type="submit" disabled={text === saved || save.isPending}>
        Save
      </Button>
    </form>
  )
}
