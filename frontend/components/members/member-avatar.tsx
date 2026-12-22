'use client'

import { useState } from 'react'
import { User } from 'lucide-react'
import { AVATARS } from '@/lib/avatars'
import { cn } from '@/lib/utils'

const SIZES = { md: 'h-10 w-10 text-sm', xl: 'h-16 w-16 text-lg' }

/** One of our own drawings, never anything typed by someone. */
export function AvatarDrawing({ svg, className }: { svg: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('block shrink-0 overflow-hidden rounded-full [&>svg]:h-full [&>svg]:w-full', className)}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}

/** Their photo, or the avatar picked for them, or their initials. */
export default function MemberAvatar(props: {
  photoUrl?: string | null
  avatar?: string | null
  firstName?: string
  lastName?: string
  size?: keyof typeof SIZES
}) {
  const { photoUrl, avatar, firstName = '', lastName = '', size = 'md' } = props
  const [broken, setBroken] = useState<string | null>(null)
  if (photoUrl && photoUrl !== broken) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={photoUrl}
        alt=""
        onError={() => setBroken(photoUrl)}
        className={cn('shrink-0 rounded-full border bg-card object-cover', SIZES[size])}
      />
    )
  }
  const drawing = avatar ? AVATARS[avatar] : undefined
  if (drawing) return <AvatarDrawing svg={drawing.svg} className={SIZES[size]} />
  const initials = `${firstName.charAt(0)}${lastName.charAt(0)}`.toUpperCase()
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 select-none items-center justify-center rounded-full border bg-accent font-medium text-accent-foreground',
        SIZES[size],
      )}
    >
      {initials || <User className="h-1/2 w-1/2" />}
    </span>
  )
}
