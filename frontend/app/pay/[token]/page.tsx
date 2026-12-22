'use client'

import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { CircleCheck, CircleX } from 'lucide-react'
import { Logo } from '@/components/auth/auth-card'
import { HowToPay, PayNowButton } from '@/components/billing/pay-now'
import { Button } from '@/components/ui/button'
import { PayError, type PayView } from '@/lib/api/pay'
import { APP_NAME } from '@/lib/branding'
import { usePayView } from '@/lib/hooks/use-pay'
import { formatDay, pesos } from '@/lib/utils/billing-format'

const CHECK_EVERY_MS = 4000
const CHECK_FOR_MS = 3 * 60 * 1000

/** One invoice, for anyone with its address. The address never changes, so emails can carry it. */
export default function PayPage() {
  const { token } = useParams<{ token: string }>()
  const checking = useJustBack()
  const { data, error, isFetching, refetch } = usePayView(token, checking ? CHECK_EVERY_MS : false)
  const missing = error instanceof PayError && error.status === 404

  return (
    <main className="flex min-h-screen flex-col items-center bg-muted/40 p-4 sm:justify-center sm:p-6">
      <div className="w-full max-w-md space-y-6 py-6">
        <div className="flex justify-center">
          <Logo className="h-12" />
        </div>
        <div className="rounded-xl border bg-card p-5 sm:p-6">
          {data ? (
            <Invoice token={token} invoice={data} checking={checking} />
          ) : error ? (
            <div className="space-y-4 text-center">
              <h1 className="text-xl font-bold">{missing ? 'This page does not exist' : 'Could not load this'}</h1>
              <p className="text-muted-foreground">
                {missing ? 'Check that you have the whole address.' : error.message}
              </p>
              {!missing && (
                <Button className="min-h-11" onClick={() => refetch()} disabled={isFetching}>
                  Try again
                </Button>
              )}
            </div>
          ) : (
            <p className="text-center text-muted-foreground">Loading... This can take a minute.</p>
          )}
        </div>
        <p className="text-center text-sm text-muted-foreground">
          © {new Date().getFullYear()} {APP_NAME}
        </p>
      </div>
    </main>
  )
}

/** Just back from paying: look for the payment for a few minutes. Coming back does not mean paid. */
function useJustBack() {
  const [checking, setChecking] = useState(false)
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('back')) return
    setChecking(true)
    const stop = setTimeout(() => setChecking(false), CHECK_FOR_MS)
    return () => clearTimeout(stop)
  }, [])
  return checking
}

function Invoice({ token, invoice, checking }: { token: string; invoice: PayView; checking: boolean }) {
  return (
    <div className="space-y-5">
      <div className="space-y-1 text-center">
        <h1 className="break-words text-lg font-semibold">{invoice.placeName}</h1>
        <p className="text-4xl font-bold tracking-tight">{pesos(invoice.amount)}</p>
        <p className="text-muted-foreground">
          Invoice #{invoice.number}. {invoice.whatFor}.
        </p>
        <p className="text-sm text-muted-foreground">
          {formatDay(invoice.periodStart)} to {formatDay(invoice.lastDay)}
        </p>
      </div>

      {invoice.status === 'PAID' && (
        <p className="flex items-center justify-center gap-2 rounded-lg bg-green-50 p-3 font-semibold text-green-800 dark:bg-green-950 dark:text-green-200">
          <CircleCheck className="h-5 w-5 shrink-0" />
          Paid{invoice.paidOn && ` on ${formatDay(invoice.paidOn)}`}. Thank you.
        </p>
      )}
      {invoice.status === 'CANCELLED' && (
        <p className="flex items-center justify-center gap-2 rounded-lg bg-muted p-3 font-semibold">
          <CircleX className="h-5 w-5 shrink-0" />
          Cancelled. There is nothing to pay.
        </p>
      )}

      {invoice.status === 'PENDING' && (
        <>
          {checking ? (
            <p role="status" className="rounded-lg bg-muted p-3 text-center">
              Checking your payment. It can take a few minutes, and you can close this page.
            </p>
          ) : (
            invoice.canPayOnline && <PayNowButton token={token} className="min-h-12 w-full text-base" />
          )}
          <HowToPay text={invoice.howToPay} online={invoice.canPayOnline} />
          <div className="space-y-2 border-t pt-5 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/pay/${token}/qr.png`}
              alt="QR code of this page"
              width={160}
              height={160}
              className="mx-auto rounded-lg border"
            />
            <p className="text-sm text-muted-foreground">Scan to open this page on a phone.</p>
          </div>
        </>
      )}
    </div>
  )
}
