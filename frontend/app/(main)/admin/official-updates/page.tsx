'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Check, Clock, TriangleAlert } from 'lucide-react'
import { SuperOnly } from '@/components/admin/super-only'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { officialUpdatesApi, type OfficialUpdates, type UpdateItem } from '@/lib/api/official-updates'
import { useOfficialUpdates, useUpdateAction } from '@/lib/hooks/use-official-updates'
import { manilaDate } from '@/lib/utils/manila-day'

const LINK = 'font-semibold text-accent-foreground underline'
const RATES = '/admin/official-rates'
const HOLIDAYS = '/admin/holidays'
const FULL_PAGE: Record<Exclude<UpdateItem['kind'], 'TAX_TABLE'>, string> = {
  HOLIDAYS, NO_HOLIDAYS: HOLIDAYS, EID: HOLIDAYS, PROCLAMATION: HOLIDAYS, PROCLAMATION_LIST: HOLIDAYS, RATES, STILL_VALID: RATES, RATE_PAGE: RATES,
}
const CHECK = {
  OK: { Icon: Check, color: 'text-green-700 dark:text-green-400', word: 'Good: ' },
  WARN: { Icon: TriangleAlert, color: 'text-amber-700 dark:text-amber-400', word: 'Look: ' },
  TO_COME: { Icon: Clock, color: 'text-muted-foreground', word: '' },
}

export default function OfficialUpdatesPage() {
  return (
    <SuperOnly>
      <Updates />
    </SuperOnly>
  )
}

function Updates() {
  const { data, isError } = useOfficialUpdates()
  const [approving, setApproving] = useState<UpdateItem | null>(null)
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Official updates" about="Holidays, SSS, PhilHealth and Pag-IBIG. Approve once, and every place uses it." />
      {isError && !data ? (
        <p className="text-destructive">Could not load the updates. Refresh the page to try again.</p>
      ) : !data ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : (
        <>
          {data.items.length === 0 && (
            <div className="rounded-xl border bg-card p-6 text-center">
              <p className="text-lg font-semibold">Nothing to approve</p>
              <p className="text-muted-foreground">Every place uses the approved holidays and rates.</p>
            </div>
          )}
          {data.items.map((i) => (
            <Item key={i.kind + i.id} item={i} onApprove={() => setApproving(i)} />
          ))}
          <Footer data={data} />
        </>
      )}
      {approving && <ApproveDialog item={approving} onClose={() => setApproving(null)} />}
    </div>
  )
}

function Item({ item, onApprove }: { item: UpdateItem; onApprove: () => void }) {
  const looked = useUpdateAction(officialUpdatesApi.looked, 'Saved')
  const canLook = item.kind === 'PROCLAMATION' || item.kind === 'PROCLAMATION_LIST'
  const more = { HOLIDAYS: 'See all days', RATES: 'See all numbers', STILL_VALID: 'See all numbers', NO_HOLIDAYS: 'Make the list', RATE_PAGE: 'See what to do' }
  const full = item.kind in more ? more[item.kind as keyof typeof more] : 'Open Holidays'
  return (
    <section aria-label={item.title} className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">
      <div className="space-y-1">
        <h2 className="break-words text-lg font-bold">{item.title}</h2>
        {item.lines.map((l) => (
          <p key={l} className="break-words text-sm">
            {l}
          </p>
        ))}
      </div>
      {item.checks.length > 0 && (
        <ul className="space-y-1.5 text-sm">
          {item.checks.map((c) => {
            const { Icon, color, word } = CHECK[c.state]
            return (
              <li key={c.text} className="flex gap-2">
                <Icon aria-hidden className={`mt-0.5 h-4 w-4 shrink-0 ${color}`} />
                <span className="min-w-0 break-words">
                  <span className="sr-only">{word}</span>
                  {c.text}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {item.source && (
        <p className="break-words text-sm">
          Source:{' '}
          <a href={item.source.link} target="_blank" rel="noopener noreferrer" className={LINK}>
            {item.source.name}
          </a>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {item.seen && <Button onClick={onApprove}>Approve</Button>}
        {canLook && (
          <Button disabled={looked.isPending} onClick={() => looked.mutate(item)}>
            I looked
          </Button>
        )}
        {item.kind !== 'TAX_TABLE' && (
          <Button variant="outline" asChild>
            <Link href={FULL_PAGE[item.kind]}>{full}</Link>
          </Button>
        )}
      </div>
      {!item.seen && item.checks.length > 0 && <p className="text-sm text-muted-foreground">A check did not pass, so approve this one on the full page.</p>}
    </section>
  )
}

function ApproveDialog({ item, onClose }: { item: UpdateItem; onClose: () => void }) {
  const approve = useUpdateAction(officialUpdatesApi.approve, 'Approved. Every place uses it now.', onClose)
  return (
    <Dialog open onOpenChange={(open) => !open && !approve.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Approve for every place?</DialogTitle>
          <DialogDescription>{item.title}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 text-sm">
          {item.lines.map((l) => (
            <p key={l} className="break-words">
              {l}
            </p>
          ))}
          <p>Your name and today&apos;s date are kept with it. It can&apos;t be changed after, only replaced by a new one.</p>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={approve.isPending} onClick={onClose}>
            Not yet
          </Button>
          <Button disabled={approve.isPending} onClick={() => approve.mutate(item)}>
            {approve.isPending ? 'Saving...' : 'Approve'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Footer({ data: { checkedAt, toCome, proclamations: p } }: { data: OfficialUpdates }) {
  return (
    <div className="space-y-2 border-t pt-4 text-sm text-muted-foreground">
      <p>
        We look at the official pages every week. {checkedAt ? `Last look: ${manilaDate(checkedAt)}.` : 'Not all of them were looked at yet.'}
      </p>
      {p.readAt && (
        <p>
          The{' '}
          <a href={p.link} target="_blank" rel="noopener noreferrer" className={LINK}>
            list of proclamations
          </a>{' '}
          {p.newestOn && `goes up to ${manilaDate(p.newestOn)}. `}
          {p.localCount > 0 && `${p.localCount} on it are for one city or region only, so they are not shown here.`}
        </p>
      )}
      {toCome.length > 0 && <p>Still to be announced: {toCome.join(', ')}.</p>}
      <p className="flex flex-wrap gap-x-4">
        <Link href={HOLIDAYS} className={`inline-flex min-h-11 items-center ${LINK}`}>
          All holidays
        </Link>
        <Link href={RATES} className={`inline-flex min-h-11 items-center ${LINK}`}>
          All official rates
        </Link>
      </p>
    </div>
  )
}
