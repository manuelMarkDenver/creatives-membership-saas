'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { Copy, Printer, RefreshCw, X } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { leaveRequestsApi } from '@/lib/api/leave-requests'
import { requestsKey } from '@/lib/hooks/use-leave-requests'
import { apiError } from '@/lib/hooks/use-staff'
import { useWorkDaysAction } from '@/lib/hooks/use-work-days'
import { usePlaceConfig } from '@/lib/place-types'

/** The page where people ask for leave themselves: on or off, its link and QR, and the email about new requests. */
export function LeavePageSettings({ tenantId }: { tenantId: string }) {
  const { config } = usePlaceConfig()
  const { data, error } = useQuery({ queryKey: requestsKey(tenantId, 'settings'), queryFn: leaveRequestsApi.settings })
  const change = useWorkDaysAction((body: { isOn?: boolean; sendEmail?: boolean }) => leaveRequestsApi.change(body), 'Saved')
  const [open, setOpen] = useState<'renew' | 'print' | null>(null)
  const renew = useWorkDaysAction(() => leaveRequestsApi.newLink(), 'New link made. Print the new QR code.', () => setOpen(null))
  const link = data?.link ? `${window.location.origin}/leave/${data.link}` : null
  const people = config.group === 'time-clock' ? config.words.people : 'Staff'

  return (
    <section aria-label="Leave page" className="space-y-3">
      <h2 className="text-lg font-semibold">Leave page</h2>
      <p className="text-sm text-muted-foreground">
        {people} can ask for leave on their phone with their employee code and a PIN of their own. You approve or decline.
      </p>
      {error ? (
        <p className="text-destructive">{apiError(error, 'Could not load the leave page. Refresh to try again.')}</p>
      ) : !data ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : (
        <div className="divide-y rounded-xl border bg-card px-4">
          <Choice
            id="leave-page-on" name="People can ask for leave on a page" about={data.isOn ? 'On' : 'Off. The link does not work.'}
            checked={data.isOn} disabled={!data.canChange || change.isPending} onChange={(isOn) => change.mutate({ isOn })}
          />
          {!data.isOn && data.waiting > 0 && (
            <p className="py-3 text-sm">
              {data.waiting === 1 ? '1 request still waits' : `${data.waiting} requests still wait`} for an answer.{' '}
              <Link href="/leave-requests" className="font-semibold text-accent-foreground underline">
                Open leave requests
              </Link>
            </p>
          )}
          {link && (
            <>
              <div className="space-y-3 py-4">
                <Label htmlFor="leave-link">The link</Label>
                <div className="flex gap-2">
                  <Input id="leave-link" readOnly value={link} className="min-w-0 flex-1" onFocus={(e) => e.target.select()} />
                  <Button
                    variant="outline"
                    onClick={() =>
                      navigator.clipboard.writeText(link).then(
                        () => toast.success('Link copied'),
                        () => toast.error('Could not copy. Select the link and copy it.'),
                      )
                    }
                  >
                    <Copy />
                    Copy
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => setOpen('print')}>
                    <Printer />
                    Print the QR code
                  </Button>
                  {data.canChange && (
                    <Button variant="outline" onClick={() => setOpen('renew')}>
                      <RefreshCw />
                      New link
                    </Button>
                  )}
                </div>
                <p className="text-sm text-muted-foreground">
                  Next, open each person&apos;s own page and give them a one-time code under Leave page access. Without it nobody can sign in.
                </p>
              </div>
              <Choice
                id="leave-page-email" name="Email about a new request" about="Goes to whoever gets the emails of this place"
                checked={data.sendEmail} disabled={!data.canChange || change.isPending} onChange={(sendEmail) => change.mutate({ sendEmail })}
              />
            </>
          )}
        </div>
      )}
      {open === 'print' && link && data && <QrSheet placeName={data.placeName} link={link} onClose={() => setOpen(null)} />}
      {open === 'renew' && (
        <Dialog open onOpenChange={(o) => !o && !renew.isPending && setOpen(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Make a new link?</DialogTitle>
              <DialogDescription>
                The old link and every printed QR code stop working right away. Print the new one and put it up. PINs stay the same.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" disabled={renew.isPending} onClick={() => setOpen(null)}>
                Keep the old one
              </Button>
              <Button variant="destructive" disabled={renew.isPending} onClick={() => renew.mutate()}>
                {renew.isPending ? 'One moment...' : 'Make a new link'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </section>
  )
}

function Choice(props: { id: string; name: string; about: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex min-h-14 items-center justify-between gap-4 py-2">
      <Label htmlFor={props.id} className="block min-w-0 flex-1 leading-normal">
        {props.name}
        <span className="block text-sm font-normal text-muted-foreground">{props.about}</span>
      </Label>
      <Switch id={props.id} checked={props.checked} disabled={props.disabled} onCheckedChange={props.onChange} />
    </div>
  )
}

/** Always black on white. Printing leaves out the page behind it and the bar on top. */
const CSS = `
.qr-print { color-scheme: light; background: #e5e5e5; color: #000; }
.qr-print .paper { background: #fff; color: #000; }
@media print {
  @page { size: A4; margin: 0; }
  html, body { background: #fff !important; }
  body > *:not(.qr-print) { display: none !important; }
  .qr-print { position: static !important; overflow: visible !important; background: #fff !important; }
  .qr-print .bar { display: none !important; }
  .qr-print .papers { padding: 0 !important; }
  .qr-print .paper { width: 210mm !important; max-width: none !important; height: 290mm !important; min-height: 0 !important; margin: 0 !important; padding: 18mm !important; box-shadow: none !important; overflow: hidden !important; }
}`

/** One A4 page for the wall. */
function QrSheet({ placeName, link, onClose }: { placeName: string; link: string; onClose: () => void }) {
  const title = `Ask for leave, ${placeName}`
  useEffect(() => {
    const before = document.title
    document.title = title
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', escape)
    return () => {
      document.title = before
      window.removeEventListener('keydown', escape)
    }
  }, [title, onClose])
  return createPortal(
    <div className="qr-print fixed inset-0 z-50 overflow-auto" role="dialog" aria-modal="true" aria-label={title}>
      <style>{CSS}</style>
      <div className="bar sticky top-0 z-10 flex justify-end gap-2 border-b bg-card px-4 py-2 text-foreground">
        <Button autoFocus onClick={() => window.print()}>
          <Printer />
          Print
        </Button>
        <Button variant="outline" onClick={onClose}>
          <X />
          Close
        </Button>
      </div>
      <div className="papers p-4 sm:p-6">
        <div className="paper mx-auto flex min-h-[260mm] w-full max-w-[210mm] flex-col items-center justify-center gap-10 p-6 text-center shadow sm:p-16">
          <div className="space-y-3">
            <p className="line-clamp-3 break-words text-2xl">{placeName}</p>
            <p className="text-5xl font-bold">Ask for leave</p>
            <p className="text-xl">Scan this with your phone camera.</p>
          </div>
          <QRCodeSVG value={link} size={360} level="M" marginSize={2} className="h-auto w-full max-w-[95mm]" title="QR code of the leave page" />
          <ol className="list-decimal space-y-2 pl-6 text-left text-xl">
            <li>Type your employee code.</li>
            <li>Type your PIN. First time? Ask your manager for a one-time code.</li>
            <li>Pick the days and press Send.</li>
            <li>Look on the same page for the answer.</li>
          </ol>
        </div>
      </div>
    </div>,
    document.body,
  )
}
