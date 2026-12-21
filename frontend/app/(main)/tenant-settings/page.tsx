'use client'

import { useEffect, useState } from 'react'
import { toast } from 'react-toastify'
import { X } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { apiError } from '@/lib/hooks/use-staff'
import { useAuthValidation } from '@/lib/hooks/use-auth-validation'
import { useTenantSettings, useUpdateTenantAdminEmails, useUpdateTenantSettings } from '@/lib/hooks/use-tenant-settings'
import { usePlaceConfig } from '@/lib/place-types'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Emails the place sends: who else gets the notices, and which ones go out. */
export default function EmailSettingsPage() {
  const { data: settings, isLoading, isError } = useTenantSettings()
  const { config: place } = usePlaceConfig()
  const { user } = useAuthValidation()
  const saveEmails = useUpdateTenantAdminEmails()
  const saveSwitches = useUpdateTenantSettings()

  const [others, setOthers] = useState<string[]>([])
  const [newEmail, setNewEmail] = useState('')
  const [notices, setNotices] = useState(true)
  const [welcome, setWelcome] = useState(true)

  const ownerEmail = user?.email ?? ''
  const savedOthers = (settings?.adminEmailRecipients ?? []).filter((email) => email !== ownerEmail)
  const savedNotices = settings?.tenantSignupNotificationEnabled ?? true
  const savedWelcome = settings?.welcomeEmailEnabled ?? true

  const reset = () => {
    setOthers(savedOthers)
    setNotices(savedNotices)
    setWelcome(savedWelcome)
    setNewEmail('')
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(reset, [settings, ownerEmail])

  if (user && user.role !== 'OWNER') {
    return <p className="text-muted-foreground">Only the owner can change emails.</p>
  }
  if (isLoading) return <p className="text-muted-foreground">Loading...</p>
  if (isError || !settings) {
    return <p className="text-destructive">Could not load the email settings. Refresh the page to try again.</p>
  }

  const typed = newEmail.trim().toLowerCase()
  const canAdd = EMAIL.test(typed) && typed !== ownerEmail && !others.includes(typed)
  const emailsChanged = others.join() !== savedOthers.join()
  const switchesChanged = notices !== savedNotices || welcome !== savedWelcome
  const saving = saveEmails.isPending || saveSwitches.isPending

  const addEmail = (e: React.FormEvent) => {
    e.preventDefault()
    if (!canAdd) return
    setOthers([...others, typed])
    setNewEmail('')
  }

  const save = async () => {
    try {
      if (emailsChanged) {
        await saveEmails.mutateAsync({
          adminEmailRecipients: ownerEmail ? [ownerEmail, ...others] : others,
          emailNotificationsEnabled: settings.emailNotificationsEnabled ?? true,
        })
      }
      if (switchesChanged) {
        await saveSwitches.mutateAsync({ tenantSignupNotificationEnabled: notices, welcomeEmailEnabled: welcome })
      }
      toast.success('Saved')
    } catch (error) {
      toast.error(apiError(error, 'Could not save. Try again.'))
    }
  }

  const person = place.words.person.toLowerCase()

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader
        title="Emails"
        about="Who gets them, and which ones go out."
        back={{ name: 'Settings', href: '/settings' }}
      />

      <section>
        <h2 className="mb-2 font-semibold">Send these</h2>
        <div className="divide-y rounded-xl border bg-card">
          <Choice
            id="notices"
            name={`New ${person}`}
            about="Tells you and the people below when someone with an email is added."
            checked={notices}
            onChange={setNotices}
          />
          <Choice
            id="welcome"
            name={`Welcome to a new ${person}`}
            about="Goes to them, if you typed their email."
            checked={welcome}
            onChange={setWelcome}
          />
        </div>
      </section>

      <section>
        <h2 className="mb-2 font-semibold">Who gets your notices</h2>
        <ul className="mb-3 divide-y rounded-xl border bg-card">
          <li className="flex min-h-12 items-center justify-between gap-3 px-4 py-2">
            <span className="break-all">{ownerEmail}</span>
            <span className="text-sm text-muted-foreground">You</span>
          </li>
          {others.map((email) => (
            <li key={email} className="flex min-h-12 items-center justify-between gap-3 py-1 pl-4 pr-2">
              <span className="break-all">{email}</span>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove ${email}`}
                onClick={() => setOthers(others.filter((e) => e !== email))}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
        <form onSubmit={addEmail} className="flex gap-2">
          <Input
            type="email"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            placeholder="Add another email"
            aria-label="Add another email"
          />
          <Button type="submit" variant="outline" disabled={!canAdd}>
            Add
          </Button>
        </form>
      </section>

      <div className="flex items-center gap-3">
        <Button onClick={save} disabled={saving || (!emailsChanged && !switchesChanged)}>
          {saving ? 'Saving...' : 'Save'}
        </Button>
        {(emailsChanged || switchesChanged) && (
          <Button variant="outline" onClick={reset} disabled={saving}>
            Undo changes
          </Button>
        )}
      </div>
    </div>
  )
}

function Choice(props: {
  id: string
  name: string
  about: string
  checked: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <Label htmlFor={props.id} className="flex min-h-16 cursor-pointer items-center justify-between gap-4 px-4 py-2 font-normal">
      <span>
        <span className="block text-base font-semibold">{props.name}</span>
        <span className="block text-sm text-muted-foreground">{props.about}</span>
      </span>
      <Switch id={props.id} checked={props.checked} onCheckedChange={props.onChange} />
    </Label>
  )
}
