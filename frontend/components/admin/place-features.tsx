'use client'

import { useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { Section } from '@/components/members/section'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import {
  usePlaceFeatures,
  useSwitchFeature,
  type AddOnSwitch,
  type FeatureSwitch,
  type PlaceSwitch,
} from '@/lib/hooks/use-place-features'
import { pesos } from '@/lib/utils/billing-format'

const CHANGED = (
  <Badge
    variant="outline"
    className="border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
  >
    Changed by hand
  </Badge>
)

/** Switching it now puts it where it doesn't match the kind of place. */
const wouldNotFit = (s: PlaceSwitch) => !!s.misfit && s.misfit.when === !s.on

const onOff = (on: boolean) => (on ? 'on' : 'off')

function priceOf({ monthlyPrice, priceFor, freeForNow }: AddOnSwitch) {
  const price = monthlyPrice === null ? null : `${pesos(monthlyPrice)} a month ${priceFor}`
  if (!freeForNow) return price ?? 'No price yet'
  return price ? `Free for now, later ${price}` : 'Free for now'
}

/** Super admin: everything a place has or could have, each with its switch. Saved as soon as it is switched. */
export function PlaceFeatures({ tenantId, placeName }: { tenantId: string; placeName: string }) {
  const { data, isError } = usePlaceFeatures(tenantId)
  const change = useSwitchFeature(tenantId)
  const [asking, setAsking] = useState<PlaceSwitch | 'usual' | null>(null)

  if (!data) {
    return (
      <Section title="Features and add-ons">
        <p className={isError ? 'text-destructive' : 'text-muted-foreground'}>
          {isError ? 'Could not load these. Refresh the page to try again.' : 'Loading...'}
        </p>
      </Section>
    )
  }

  const changed = data.features.filter((f) => f.changed)
  const saving = change.isPending ? change.variables : null
  // Shows where the switch is going while it saves. One at a time.
  const isOn = (s: PlaceSwitch) => (saving && saving !== 'usual' && saving.key === s.key ? saving.on : s.on)
  const flip = (s: PlaceSwitch) => {
    if (saving) return
    if (s.confirm || wouldNotFit(s)) setAsking(s)
    else change.mutate({ key: s.key, on: !s.on })
  }
  const row = (s: PlaceSwitch, badge: React.ReactNode, note?: string) => (
    <Row key={s.key} id={`feature-${s.key}`} item={s} on={isOn(s)} badge={badge} note={s.blocked ?? note} onFlip={() => flip(s)} />
  )

  return (
    <Section title="Features and add-ons">
      <div>
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-4">
          <h3 className="text-sm font-semibold text-muted-foreground">Come with the kind of place: {data.kind}{data.group && data.group !== 'Other' && ` (${data.group})`}</h3>
          {changed.length > 0 && (
            <button
              type="button"
              className="min-h-9 text-sm font-semibold text-accent-foreground underline"
              onClick={() => !saving && setAsking('usual')}
            >
              Back to the usual ones
            </button>
          )}
        </div>
        <ul className="divide-y">
          {data.features.map((f: FeatureSwitch) =>
            row(
              f,
              f.blocked ? null : f.changed ? CHANGED : <Badge variant="outline">Usual</Badge>,
              f.changed ? `Usually ${onOff(f.usual)}.` : undefined,
            ),
          )}
        </ul>
      </div>

      <div>
        <h3 className="flex min-h-9 items-center text-sm font-semibold text-muted-foreground">Paid add-ons</h3>
        <ul className="divide-y">
          {data.addOns.map((a) => row(a, <Badge variant="secondary" className="whitespace-normal">{priceOf(a)}</Badge>))}
        </ul>
      </div>

      <div>
        <h3 className="flex min-h-9 items-center text-sm font-semibold text-muted-foreground">The owner chooses</h3>
        <ul className="divide-y">
          {data.ownerChoices.map((c) => (
            <li key={c.key} className="flex items-center justify-between gap-4 py-3">
              <span>
                <span className="block font-semibold">{c.name}</span>
                <span className="block text-sm text-muted-foreground">{c.about}</span>
              </span>
              <span className="text-sm font-semibold">{c.on ? 'On' : 'Off'}</span>
            </li>
          ))}
        </ul>
      </div>

      {asking && (
        <Dialog open onOpenChange={(open) => !open && setAsking(null)}>
          <DialogContent>
            {asking === 'usual' ? (
              <>
                <DialogHeader>
                  <DialogTitle>Back to the usual features?</DialogTitle>
                  <DialogDescription>For {placeName}. Add-ons stay as they are.</DialogDescription>
                </DialogHeader>
                <ul className="space-y-3">
                  {changed.map((f) => (
                    <li key={f.key}>
                      <span className="block font-semibold">
                        {f.name} goes {onOff(f.usual)}
                      </span>
                      {f.confirm && <span className="block text-sm text-muted-foreground">{f.confirm}</span>}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <DialogHeader>
                <DialogTitle>
                  Switch {onOff(!asking.on)} {asking.name}?
                </DialogTitle>
                <DialogDescription>
                  For {placeName}. {asking.confirm}
                </DialogDescription>
                {wouldNotFit(asking) && <Misfit now>{asking.misfit?.why}</Misfit>}
              </DialogHeader>
            )}
            <DialogFooter>
              <Button variant="ghost" onClick={() => setAsking(null)}>
                Cancel
              </Button>
              <Button
                onClick={() => {
                  change.mutate(asking === 'usual' ? 'usual' : { key: asking.key, on: !asking.on })
                  setAsking(null)
                }}
              >
                {asking === 'usual' ? 'Back to the usual ones' : `Switch ${onOff(!asking.on)}`}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Section>
  )
}

/** Amber when it is switched that way now, or about to be. */
function Misfit({ now, children }: { now: boolean; children: React.ReactNode }) {
  return (
    <span className={`flex items-start gap-1.5 text-left text-sm ${now ? 'text-amber-800 dark:text-amber-300' : 'text-muted-foreground'}`}>
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        {now ? 'Doesn’t match this kind of place.' : 'May not match this kind of place.'} {children}
      </span>
    </span>
  )
}

function Row(props: {
  id: string
  item: PlaceSwitch
  on: boolean
  badge: React.ReactNode
  note?: string
  onFlip: () => void
}) {
  const { id, item, on, badge, note, onFlip } = props
  const blocked = !!item.blocked
  return (
    <li>
      <label
        htmlFor={id}
        className={`flex items-center justify-between gap-4 py-3 ${blocked ? 'cursor-not-allowed' : 'cursor-pointer'}`}
      >
        <span className="min-w-0">
          <span className={`flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold ${blocked ? 'text-muted-foreground' : ''}`}>
            {item.name}
            {badge}
          </span>
          <span className="block text-sm text-muted-foreground">{item.about}</span>
          {note && <span className="block text-sm">{note}</span>}
          {item.misfit && (item.misfit.when || !on) && (
            <Misfit now={on === item.misfit.when}>{item.misfit.why}</Misfit>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <span className={`w-7 text-right text-sm font-semibold ${on ? '' : 'text-muted-foreground'}`}>{on ? 'On' : 'Off'}</span>
          <Switch id={id} aria-label={item.name} checked={on} disabled={blocked} onCheckedChange={onFlip} />
        </span>
      </label>
    </li>
  )
}
