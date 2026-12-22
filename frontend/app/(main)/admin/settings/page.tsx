'use client'

import { useState } from 'react'
import { toast } from 'react-toastify'
import { EmailLogsViewer } from '@/components/admin/email-logs-viewer'
import { EmailTemplateEditor } from '@/components/admin/email-template-editor'
import { SuperOnly } from '@/components/admin/super-only'
import { PasswordField } from '@/components/auth/password-fields'
import { HowToPayEditor } from '@/components/billing/how-to-pay-editor'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import type { EmailSettings } from '@/lib/api/email'
import type { PasswordSecurityLevel, SystemSettings } from '@/lib/api/system-settings'
import { APP_NAME } from '@/lib/branding'
import { useEmailSettings, useUpdateEmailSettings } from '@/lib/hooks/use-email'
import { apiError } from '@/lib/hooks/use-staff'
import { useSystemSettings, useUpdateGlobalAdminSettings, useUpdatePasswordSecurityLevel } from '@/lib/hooks/use-system-settings'
import { getPasswordRequirements } from '@/lib/utils/password-validator'

export default function SystemSettingsPage() {
  return (
    <SuperOnly>
      <SystemSettingsList />
    </SuperOnly>
  )
}

function SystemSettingsList() {
  const system = useSystemSettings()
  const email = useEmailSettings()
  if (system.isLoading || email.isLoading) return <p className="text-muted-foreground">Loading...</p>
  const broken = <p className="text-destructive">Could not load this. Refresh the page to try again.</p>

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader title="System settings" about={`For all of ${APP_NAME}, not one place.`} />
      <div className="space-y-3">
        <Fold title="New passwords" about="How strong they must be">
          {system.data ? <Passwords settings={system.data} /> : broken}
        </Fold>
        <Fold title="Notices to Tap1k" about="Who hears about new places">
          {system.data ? <Notices settings={system.data} /> : broken}
        </Fold>
        <Fold title="How to pay" about="What places see on an unpaid invoice">
          <HowToPayEditor />
        </Fold>
        <Fold title="Email texts" about="What the emails say">
          <EmailTemplateEditor />
        </Fold>
        <Fold title="Sent emails" about="What went out, and what failed">
          <EmailLogsViewer />
        </Fold>
        <Fold title="Email sending" about="Who emails come from, and the mail server">
          {email.data ? <Sending settings={email.data} /> : broken}
        </Fold>
      </div>
    </div>
  )
}

/** What is inside loads only once it is opened. */
function Fold(props: { title: string; about: string; children: React.ReactNode }) {
  const [opened, setOpened] = useState(false)
  return (
    <details className="rounded-xl border bg-card" onToggle={(e) => e.currentTarget.open && setOpened(true)}>
      <summary className="flex min-h-16 cursor-pointer items-center justify-between gap-3 px-4 py-2">
        <span>
          <span className="block font-semibold">{props.title}</span>
          <span className="block text-sm text-muted-foreground">{props.about}</span>
        </span>
      </summary>
      <div className="border-t p-4">{opened && props.children}</div>
    </details>
  )
}

const LEVELS: { value: PasswordSecurityLevel; name: string }[] = [
  { value: 'LOW', name: 'Simple' },
  { value: 'MEDIUM', name: 'Good' },
  { value: 'HIGH', name: 'Strict' },
]

function Passwords({ settings }: { settings: SystemSettings }) {
  const save = useUpdatePasswordSecurityLevel()
  const [level, setLevel] = useState(settings.passwordSecurityLevel)
  return (
    <div className="space-y-4">
      <RadioGroup value={level} onValueChange={(v) => setLevel(v as PasswordSecurityLevel)} className="gap-0 divide-y">
        {LEVELS.map((l) => (
          <Label key={l.value} htmlFor={l.value} className="flex cursor-pointer items-start gap-3 py-3 font-normal">
            <RadioGroupItem value={l.value} id={l.value} className="mt-1" />
            <span>
              <span className="block text-base font-semibold">{l.name}</span>
              <span className="block text-sm text-muted-foreground">
                {getPasswordRequirements(l.value)
                  .map((r) => r.label)
                  .join(', ')}
              </span>
            </span>
          </Label>
        ))}
      </RadioGroup>
      <p className="text-sm text-muted-foreground">Passwords people have now keep working.</p>
      <Button disabled={level === settings.passwordSecurityLevel || save.isPending} onClick={() => save.mutate(level)}>
        Save
      </Button>
    </div>
  )
}

const emailsIn = (text: string) => text.split(',').map((e) => e.trim()).filter(Boolean)

function Notices({ settings }: { settings: SystemSettings }) {
  const save = useUpdateGlobalAdminSettings()
  const savedTo = (settings.globalAdminEmails ?? []).join(', ')
  const savedOn = settings.newTenantAlertsEnabled ?? true
  const [to, setTo] = useState(savedTo)
  const [on, setOn] = useState(savedOn)
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate({
          globalAdminEmails: emailsIn(to),
          newTenantAlertsEnabled: on,
          // The server has these two but sends nothing for them yet. Left out, it would turn them on.
          systemAlertsEnabled: settings.systemAlertsEnabled,
          securityAlertsEnabled: settings.securityAlertsEnabled,
        })
      }}
    >
      <Label htmlFor="new-place" className="flex min-h-11 cursor-pointer items-center justify-between gap-4 font-normal">
        <span className="text-base font-semibold">Email us when a new place signs up</span>
        <Switch id="new-place" checked={on} onCheckedChange={setOn} />
      </Label>
      <div className="space-y-1.5">
        <Label htmlFor="notices-to">Send to</Label>
        <Textarea id="notices-to" rows={2} value={to} onChange={(e) => setTo(e.target.value)} />
        <p className="text-sm text-muted-foreground">Put a comma between emails.</p>
      </div>
      <Button type="submit" disabled={save.isPending || (to === savedTo && on === savedOn)}>
        Save
      </Button>
    </form>
  )
}

const PRESETS = [
  { name: 'Test mail on this computer', host: 'localhost', port: '1025', testing: true },
  { name: 'Brevo', host: 'smtp-relay.brevo.com', port: '587', testing: false },
]

function Sending({ settings }: { settings: EmailSettings }) {
  const update = useUpdateEmailSettings()
  const saved = {
    fromName: settings.fromName ?? '',
    fromEmail: settings.fromEmail ?? '',
    host: settings.smtpHost ?? '',
    port: String(settings.smtpPort ?? ''),
    user: settings.smtpUser ?? '',
    password: settings.smtpPassword ?? '',
    testing: settings.mailpitEnabled ?? true,
  }
  const [form, setForm] = useState(saved)
  const goodPort = Number.isInteger(Number(form.port)) && Number(form.port) > 0
  const field = (key: 'fromName' | 'fromEmail' | 'host' | 'port' | 'user', label: string, type = 'text') => (
    <div className="space-y-1.5">
      <Label htmlFor={`mail-${key}`}>{label}</Label>
      <Input id={`mail-${key}`} type={type} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </div>
  )
  const save = () =>
    update
      .mutateAsync({
        fromName: form.fromName.trim(),
        fromEmail: form.fromEmail.trim(),
        smtpHost: form.host.trim(),
        smtpPort: Number(form.port),
        smtpUser: form.user.trim(),
        smtpPassword: form.password,
        mailpitEnabled: form.testing,
      })
      .then(
        () => toast.success('Saved'),
        (error) => toast.error(apiError(error, 'Could not save. Try again.')),
      )

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (goodPort) save()
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {field('fromName', 'From name')}
        {field('fromEmail', 'From email', 'email')}
      </div>
      <h3 className="border-t pt-4 font-semibold">Mail server</h3>
      <p className="text-sm text-muted-foreground">
        Used only when the server has no key for a mail service, like Brevo or SendGrid.
      </p>
      <div className="flex flex-wrap gap-2">
        {PRESETS.map((p) => (
          <Button
            key={p.name}
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setForm({ ...form, host: p.host, port: p.port, testing: p.testing, user: '', password: '' })}
          >
            Fill in: {p.name}
          </Button>
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {field('host', 'Address')}
        {field('port', 'Port', 'number')}
        {field('user', 'User name (optional)')}
        <PasswordField
          id="mail-password"
          label="Password (optional)"
          autoComplete="new-password"
          value={form.password}
          onChange={(password) => setForm({ ...form, password })}
        />
      </div>
      <Button type="submit" disabled={update.isPending || !goodPort || JSON.stringify(form) === JSON.stringify(saved)}>
        Save
      </Button>
    </form>
  )
}
