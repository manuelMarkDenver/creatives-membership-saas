'use client'

import { Button } from '@/components/ui/button'
import { usePayNow } from '@/lib/hooks/use-pay'

export function PayNowButton({ token, className }: { token: string; className?: string }) {
  const pay = usePayNow(token)
  return (
    <div className="space-y-2">
      <Button className={className} onClick={() => pay.mutate()} disabled={pay.isPending}>
        {pay.isPending ? 'Opening...' : 'Pay now'}
      </Button>
      {pay.error && (
        <p role="alert" className="text-sm text-destructive">
          {pay.error.message}
        </p>
      )}
    </div>
  )
}

/** Tap1k's own words on paying by hand. Plain text: links and tags in it stay text. */
export function HowToPay({ text, online }: { text: string; online: boolean }) {
  if (!text) {
    return online ? null : <p className="text-sm text-muted-foreground">Tap1k will tell you how to pay.</p>
  }
  return (
    <div className="space-y-1">
      <p className="font-semibold">{online ? 'Other ways to pay' : 'How to pay'}</p>
      <p className="whitespace-pre-line break-words text-sm text-muted-foreground">{text}</p>
    </div>
  )
}
