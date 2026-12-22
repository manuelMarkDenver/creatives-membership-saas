'use client'

import { useState } from 'react'
import { SuperOnly } from '@/components/admin/super-only'
import { PageHeader } from '@/components/layout/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { officialRatesApi, type BenefitRates, type Rate, type RatePage } from '@/lib/api/official-rates'
import { useOfficialRates, useRateAction } from '@/lib/hooks/use-official-rates'
import { manilaDate, manilaTime } from '@/lib/utils/manila-day'
import { AddressDialog, CompareDialog, DraftDialog, StillValidDialog } from './dialogs'
import { monthName } from './format'

const WARN = 'rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100'
const LINK = 'font-semibold text-accent-foreground underline'

export default function OfficialRatesPage() {
  return (
    <SuperOnly>
      <OfficialRates />
    </SuperOnly>
  )
}

function OfficialRates() {
  const { data, isError } = useOfficialRates()
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Official rates" back={{ name: 'Official updates', href: '/admin/official-updates' }} about="SSS, PhilHealth and Pag-IBIG, for every place. Only rates you confirm are used." />
      {isError && !data ? (
        <p className="text-destructive">Could not load the rates. Refresh the page to try again.</p>
      ) : !data ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : (
        data.benefits.map((b) => <Benefit key={b.key} benefit={b} today={data.today} />)
      )}
    </div>
  )
}

type Open = { kind: 'still' | 'new' | 'address' } | { kind: 'edit' | 'compare'; draft: Rate } | null

function Benefit({ benefit, today }: { benefit: BenefitRates; today: string }) {
  const [open, setOpen] = useState<Open>(null)
  const close = () => setOpen(null)
  const remove = useRateAction(officialRatesApi.removeDraft, 'Draft removed')
  const { current, upcoming, past, replaced, drafts, latestId } = benefit
  const latest = [...past, ...(current ? [current] : []), ...upcoming].find((r) => r.id === latestId)
  const nextYear = `${Number(today.slice(0, 4)) + 1}`
  const askNextYear = today.slice(5, 7) === '12' && !!latest && latest.through < `${nextYear}-01`

  return (
    <section aria-label={benefit.name} className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">{benefit.name}</h2>
        <div className="flex gap-2">
          {latest && (
            <Button variant="outline" onClick={() => setOpen({ kind: 'still' })}>
              Still valid
            </Button>
          )}
          <Button variant="outline" onClick={() => setOpen({ kind: 'new' })}>
            New rates
          </Button>
        </div>
      </div>

      {askNextYear && <p className={WARN}>The rates for {nextYear} are not confirmed yet. Until then places type the amount from January on.</p>}
      {current ? (
        <RateText rate={current} />
      ) : (
        <p className={WARN}>No rates are confirmed for {monthName(today.slice(0, 7))}. Places type the amount.</p>
      )}

      {drafts.map((d) => (
        <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed p-3">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 font-semibold">
              From {monthName(d.from)} <Badge variant="secondary">Draft, not used</Badge>
            </p>
            <p className="break-words text-sm text-muted-foreground">{d.issuance}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setOpen({ kind: 'compare', draft: d })}>Compare and confirm</Button>
            <Button variant="outline" onClick={() => setOpen({ kind: 'edit', draft: d })}>
              Edit
            </Button>
            <Button variant="outline" disabled={remove.isPending} onClick={() => remove.mutate(d.id)}>
              Remove
            </Button>
          </div>
        </div>
      ))}

      {upcoming.map((r) => (
        <div key={r.id} className="rounded-lg border p-3">
          <p className="mb-2 font-semibold">Next, from {monthName(r.from)}</p>
          <RateText rate={r} />
        </div>
      ))}

      {past.length + replaced.length > 0 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-muted-foreground">
            Earlier rates ({past.length + replaced.length})
          </summary>
          <div className="space-y-3">
            {[...past, ...replaced].map((r) => (
              <div key={r.id} className="rounded-lg border p-3">
                {replaced.includes(r) && <p className="mb-2 text-sm font-semibold">Replaced, no longer used</p>}
                <RateText rate={r} />
              </div>
            ))}
          </div>
        </details>
      )}

      <PageCheck page={benefit.page} onAddress={() => setOpen({ kind: 'address' })} />

      {open?.kind === 'still' && latest && <StillValidDialog benefit={benefit} rate={latest} today={today} onClose={close} />}
      {open?.kind === 'new' && <DraftDialog benefit={benefit} today={today} onClose={close} />}
      {open?.kind === 'edit' && <DraftDialog benefit={benefit} draft={open.draft} today={today} onClose={close} />}
      {open?.kind === 'compare' && <CompareDialog benefit={benefit} draft={open.draft} onClose={close} />}
      {open?.kind === 'address' && <AddressDialog benefit={benefit} onClose={close} />}
    </section>
  )
}

function RateText({ rate }: { rate: Rate }) {
  return (
    <div className="space-y-3">
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        {rate.lines.map((l) => (
          <div key={l.name}>
            <dt className="text-sm text-muted-foreground">{l.name}</dt>
            <dd className="font-semibold">{l.value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-muted-foreground">
        {monthName(rate.from)} to {monthName(rate.through)}.{' '}
        <a href={rate.source} target="_blank" rel="noopener noreferrer" className={LINK}>
          {rate.issuance}
        </a>
        {rate.checkedOn && `, checked ${manilaDate(rate.checkedOn)} by ${rate.checkedBy}`}
      </p>
      {rate.note && <p className={WARN}>{rate.note}</p>}
    </div>
  )
}

/** The weekly look at the official page: what it found, and what a person still has to do. */
function PageCheck({ page, onAddress }: { page: RatePage; onAddress: () => void }) {
  const check = useRateAction(() => officialRatesApi.checkPage(page.key))
  const seen = useRateAction(() => officialRatesApi.seenPage(page.key, page.reading), 'Saved')
  const at = (time: string) => `${manilaDate(time)}, ${manilaTime(time)}`
  return (
    <div className="space-y-3 border-t pt-4">
      <div className="text-sm">
        <h3 className="font-semibold">Official page, checked every week</h3>
        <p className="break-all">
          <a href={page.link} target="_blank" rel="noopener noreferrer" className={LINK}>
            {page.link}
          </a>
        </p>
        <p className="text-muted-foreground">
          {!page.triedAt
            ? 'Not checked yet.'
            : page.problem
              ? `Tried ${at(page.triedAt)}. ${page.problem.text}.`
              : `Checked ${at(page.triedAt)}. ${page.needsLook === 'CHANGED' ? 'It changed.' : 'Nothing new.'}`}
          {page.lookedAt && ` ${page.lookedBy} looked ${at(page.lookedAt)}.`}
        </p>
      </div>
      {page.needsLook === 'BY_HAND' && (
        <p className={WARN}>We can&apos;t read this page. Please check it by hand, then press &quot;I looked&quot;.</p>
      )}
      {page.needsLook === 'CHANGED' && (
        <div className={WARN}>
          <p className="font-semibold">The page changed. Look if the rates did.</p>
          <Lines title="New on the page" lines={page.added} />
          <Lines title="No longer there" lines={page.removed} />
          {page.more > 0 && <p className="mt-2">And {page.more} more.</p>}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {page.needsLook && (
          <Button size="sm" disabled={seen.isPending} onClick={() => seen.mutate(undefined)}>
            I looked
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={check.isPending} onClick={() => check.mutate(undefined)}>
          {check.isPending ? 'Checking...' : 'Check now'}
        </Button>
        <Button size="sm" variant="outline" onClick={onAddress}>
          Change address
        </Button>
      </div>
    </div>
  )
}

function Lines({ title, lines }: { title: string; lines: string[] }) {
  if (lines.length === 0) return null
  return (
    <div className="mt-2">
      <p>{title}:</p>
      <ul className="list-disc pl-5">
        {lines.map((l) => (
          <li key={l} className="break-words">
            {l}
          </li>
        ))}
      </ul>
    </div>
  )
}
