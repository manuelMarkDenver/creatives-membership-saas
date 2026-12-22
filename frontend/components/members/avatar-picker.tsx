'use client'

import { AvatarDrawing } from '@/components/members/member-avatar'
import { AVATARS, PLAIN_AVATAR } from '@/lib/avatars'
import { cn } from '@/lib/utils'

const CHOICES = [{ key: '', name: 'Plain', svg: PLAIN_AVATAR }, ...Object.entries(AVATARS).map(([key, a]) => ({ key, ...a }))]

/** '' is the plain one. */
export function AvatarPicker({ value, onChange }: { value: string; onChange: (key: string) => void }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium">Avatar</legend>
      <p className="mb-2 text-sm text-muted-foreground">Shows when they tap, if they have no photo.</p>
      <div className="flex flex-wrap gap-2">
        {CHOICES.map((c) => (
          <button
            key={c.key}
            type="button"
            aria-label={c.name}
            title={c.name}
            aria-pressed={value === c.key}
            onClick={() => onChange(c.key)}
            className={cn(
              'rounded-full p-0.5 ring-2 ring-transparent hover:ring-border focus-visible:outline-none focus-visible:ring-ring',
              value === c.key && 'ring-primary hover:ring-primary',
            )}
          >
            <AvatarDrawing svg={c.svg} className="h-11 w-11" />
          </button>
        ))}
      </div>
    </fieldset>
  )
}
