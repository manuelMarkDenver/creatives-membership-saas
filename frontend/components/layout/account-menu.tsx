'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useTheme } from 'next-themes'
import { ChevronsUpDown, KeyRound, LogOut, Settings } from 'lucide-react'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import ChangePasswordModal from '@/components/modals/change-password-modal'
import { authManager } from '@/lib/auth/auth-utils'
import { getViewAs } from '@/lib/auth/view-as'
import { cn } from '@/lib/utils'
import type { User } from '@/types'

export const ROLE_NAMES: Record<string, string> = {
  SUPER_ADMIN: 'Super admin',
  OWNER: 'Owner',
  MANAGER: 'Manager',
  STAFF: 'Staff',
  ACCOUNTANT: 'Accountant',
}

/** Who is signed in: password, light or dark, log out. Full row in the sidebar, round button on a phone. */
export function AccountMenu({ profile, compact = false }: { profile: User; compact?: boolean }) {
  const [passwordOpen, setPasswordOpen] = useState(false)
  const { theme, setTheme } = useTheme()
  const name = [profile.firstName, profile.lastName].filter(Boolean).join(' ') || profile.email || 'My account'
  const role = ROLE_NAMES[profile.role as string]
  const hasSettings = ['OWNER', 'MANAGER'].includes(profile.role as string)

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="My account"
          className={cn(
            'flex items-center gap-3 rounded-md text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
            compact ? 'size-11 shrink-0 justify-center' : 'min-h-12 w-full px-2 hover:bg-muted',
          )}
        >
          <Avatar className="h-9 w-9">
            <AvatarFallback className="bg-accent text-sm font-semibold text-accent-foreground">
              {name.charAt(0).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          {!compact && (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{name}</span>
                {role && <span className="block text-xs text-muted-foreground">{role}</span>}
              </span>
              <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted-foreground" />
            </>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel className="font-normal">
            <span className="block truncate text-sm font-semibold">{name}</span>
            <span className="block truncate text-xs text-muted-foreground">{profile.email}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {hasSettings && (
            <DropdownMenuItem asChild>
              <Link href="/settings">
                <Settings />
                Settings
              </Link>
            </DropdownMenuItem>
          )}
          {!getViewAs() && (
            <DropdownMenuItem onSelect={() => setPasswordOpen(true)}>
              <KeyRound />
              Change password
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
            <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="system">Same as this device</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void authManager.logout()}>
            <LogOut />
            Log out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ChangePasswordModal open={passwordOpen} onOpenChange={setPasswordOpen} />
    </>
  )
}
