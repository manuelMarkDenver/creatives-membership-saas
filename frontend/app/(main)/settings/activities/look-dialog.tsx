'use client'

import { useRef } from 'react'
import { Ban, ImagePlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ACTIVITY_COLORS, activityColor, activityIcon, ICON_GROUPS } from '@/lib/activity-looks'
import type { Activity } from '@/lib/api/activities'
import { cn } from '@/lib/utils'

export type LookPatch = { icon?: string | null; color?: string | null }

const RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50'

/** The small square in the list: its color with the icon or picture. */
export function LookButton(props: { activity: Activity; busy: boolean; onClick: () => void }) {
  const { activity: a, busy } = props
  const Icon = activityIcon(a.icon)
  const plain = !Icon && !a.pictureUrl && !a.color
  return (
    <button
      type="button"
      disabled={busy}
      onClick={props.onClick}
      aria-label={`Icon and color of ${a.name}`}
      title="Icon and color"
      className={cn(
        'mr-1 flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg hover:opacity-80',
        RING,
        plain ? 'border bg-muted text-muted-foreground' : cn('text-white', activityColor(a.color)),
      )}
    >
      {a.pictureUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={a.pictureUrl} alt="" className="h-full w-full object-cover" />
      ) : Icon ? (
        <Icon className="h-6 w-6" />
      ) : (
        plain && <ImagePlus className="h-5 w-5" />
      )}
    </button>
  )
}

/** Each click saves at once. */
export function LookDialog(props: {
  activity: Activity | null
  busy: boolean
  onLook: (patch: LookPatch) => void
  /** null takes the picture away. */
  onPicture: (file: File | null) => void
  onClose: () => void
}) {
  const { activity: a, busy } = props
  const input = useRef<HTMLInputElement>(null)
  const Icon = activityIcon(a?.icon)
  return (
    <Dialog open={!!a} onOpenChange={(open) => !open && props.onClose()}>
      {a && (
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{a.name}</DialogTitle>
            <DialogDescription>How its button looks on the device. Changes save right away.</DialogDescription>
          </DialogHeader>

          <div
            data-testid="look-preview"
            className={cn('flex h-20 items-center justify-center gap-3 rounded-2xl px-4 text-2xl font-bold text-white', activityColor(a.color))}
          >
            {a.pictureUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={a.pictureUrl} alt="" className="h-14 w-14 rounded-xl object-cover" />
            ) : (
              Icon && <Icon className="h-10 w-10 shrink-0" />
            )}
            <span className="truncate">{a.name}</span>
          </div>

          <section>
            <h3 className="mb-1 text-sm font-semibold">Color</h3>
            <p className="mb-2 text-sm text-muted-foreground">Works best for groups: one for chores, one for fun.</p>
            <div className="flex flex-wrap gap-3">
              {ACTIVITY_COLORS.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  disabled={busy}
                  aria-label={c.name}
                  aria-pressed={a.color === c.key}
                  title={c.name}
                  onClick={() => a.color !== c.key && props.onLook({ color: c.key })}
                  className={cn('h-11 w-11 rounded-full', RING, c.className, a.color === c.key && 'ring-2 ring-foreground ring-offset-2 ring-offset-background')}
                />
              ))}
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Icon or picture</h3>
              <span className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
                  <ImagePlus />
                  {a.pictureUrl ? 'Change picture' : 'Use a picture'}
                </Button>
                {(a.icon || a.pictureUrl) && (
                  <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => (a.pictureUrl ? props.onPicture(null) : props.onLook({ icon: null }))}>
                    <Ban />
                    None
                  </Button>
                )}
              </span>
            </div>
            {ICON_GROUPS.map((g) => (
              <div key={g.title}>
                <h4 className="mb-1 text-xs text-muted-foreground">{g.title}</h4>
                <div className="flex flex-wrap gap-1">
                  {Object.entries(g.icons).map(([key, { name, Icon: Choice }]) => (
                    <button
                      key={key}
                      type="button"
                      disabled={busy}
                      aria-label={name}
                      aria-pressed={a.icon === key}
                      title={name}
                      onClick={() => a.icon !== key && props.onLook({ icon: key })}
                      className={cn('flex h-11 w-11 items-center justify-center rounded-lg hover:bg-accent', RING, a.icon === key && cn('text-white', activityColor(a.color)))}
                    >
                      <Choice className="h-6 w-6" />
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </section>

          <input
            ref={input}
            type="file"
            accept="image/*"
            aria-label={`Picture file for ${a.name}`}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) props.onPicture(file)
              e.target.value = ''
            }}
          />
        </DialogContent>
      )}
    </Dialog>
  )
}
