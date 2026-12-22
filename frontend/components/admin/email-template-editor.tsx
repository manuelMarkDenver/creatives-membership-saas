'use client'

import { useRef, useState } from 'react'
import { Copy, MoreVertical, Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import type { EmailTemplate } from '@/lib/api/email'
import {
  useCreateEmailTemplate,
  useDeleteEmailTemplate,
  useEmailTemplates,
  useUpdateEmailTemplate,
} from '@/lib/hooks/use-email'
import { apiError } from '@/lib/hooks/use-staff'

const KINDS = [
  { value: 'welcome', label: 'Welcome to a person' },
  { value: 'tenant_welcome', label: 'Welcome to a new place' },
  { value: 'membership_renewal', label: 'Pass renewed' },
  { value: 'admin_alert', label: 'Notice to Tap1k' },
  { value: 'tenant_notification', label: 'Notice to the place' },
]
const kindName = (kind: string) => KINDS.find((k) => k.value === kind)?.label ?? kind

const BLANKS = [
  { text: '{{memberName}}', name: 'Person' },
  { text: '{{memberEmail}}', name: 'Their email' },
  { text: '{{tenantName}}', name: 'Place' },
  { text: '{{membershipPlanName}}', name: 'Plan' },
  { text: '{{ownerName}}', name: 'Owner' },
  { text: '{{ownerEmail}}', name: 'Owner\'s email' },
]

const TAGS = [
  { name: 'Bold', open: '<strong>', close: '</strong>' },
  { name: 'Italic', open: '<em>', close: '</em>' },
  { name: 'Underline', open: '<u>', close: '</u>' },
  { name: 'Big title', open: '<h1>', close: '</h1>' },
  { name: 'Title', open: '<h2>', close: '</h2>' },
  { name: 'Small title', open: '<h3>', close: '</h3>' },
  { name: 'List', open: '<ul><li>', close: '</li></ul>' },
  { name: 'Numbers', open: '<ol><li>', close: '</li></ol>' },
]

const getDefaultSubject = (templateType: string): string => {
  switch (templateType) {
    case 'welcome':
      return 'Welcome to {{tenantName}}!'
    case 'admin_alert':
      return 'Someone new at {{tenantName}}'
    case 'tenant_notification':
      return 'Someone new at {{tenantName}}'
    default:
      return 'Email from {{tenantName}}'
  }
}

const getDefaultContent = (templateType: string): string => {
  switch (templateType) {
    case 'welcome':
      return `<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
  <div style="text-align: center; margin-bottom: 30px;">
    <h1 style="background: linear-gradient(135deg, #0E9F63 0%, #059669 50%, #0D9488 100%); -webkit-background-clip: text; -webkit-text-fill-color: transparent; background-clip: text; font-size: 32px; margin: 0;">{{tenantName}}</h1>
  </div>

  <div style="background: #ffffff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 30px;">
    <h2 style="color: #1f2937; margin-top: 0;">Welcome to {{tenantName}}!</h2>

    <p>Hi {{memberName}},</p>

    <p>You're in. You can come any time from now on.</p>

    <div style="background: #f3f4f6; padding: 20px; border-radius: 8px; margin: 20px 0;">
      <h3 style="margin-top: 0; color: #374151;">Your details</h3>
      <p><strong>Name:</strong> {{memberName}}</p>
      <p><strong>Email:</strong> {{memberEmail}}</p>
      <p><strong>Plan:</strong> {{membershipPlanName}}</p>
    </div>

    <p>Questions? Just ask us.</p>

    <p>Best regards,<br>The {{tenantName}} Team</p>
  </div>

  <div style="text-align: center; margin-top: 30px; color: #9ca3af; font-size: 13px;">
    <p>This email was sent to {{memberEmail}}</p>
  </div>
</div>`
    case 'admin_alert':
      return `<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
  <div style="background: #ffffff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 30px;">
    <h2 style="color: #1f2937; margin-top: 0;">Someone new</h2>

    <p>Someone new was added at {{tenantName}}.</p>

    <div style="background: #f3f4f6; padding: 20px; border-radius: 8px; margin: 20px 0;">
      <h3 style="margin-top: 0; color: #374151;">Details</h3>
      <p><strong>Name:</strong> {{memberName}}</p>
      <p><strong>Email:</strong> {{memberEmail}}</p>
      <p><strong>Plan:</strong> {{membershipPlanName}}</p>
    </div>
  </div>
</div>`
    case 'tenant_notification':
      return `<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
  <div style="background: #ffffff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 30px;">
    <h2 style="color: #1f2937; margin-top: 0;">Someone new</h2>

    <p>Someone new was added at {{tenantName}}.</p>

    <div style="background: #f3f4f6; padding: 20px; border-radius: 8px; margin: 20px 0;">
      <h3 style="margin-top: 0; color: #374151;">Details</h3>
      <p><strong>Name:</strong> {{memberName}}</p>
      <p><strong>Email:</strong> {{memberEmail}}</p>
      <p><strong>Plan:</strong> {{membershipPlanName}}</p>
    </div>

  </div>
</div>`
    default:
      return `<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
  <div style="background: #ffffff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 30px;">
    <h2 style="color: #1f2937; margin-top: 0;">Message from {{tenantName}}</h2>
    <p>Hi {{memberName}},</p>
    <p>Your message content here.</p>
  </div>
</div>`
  }
}

type Draft = Pick<EmailTemplate, 'templateType' | 'name' | 'subject' | 'htmlContent'> & { id?: string }

const newDraft = (kind: string): Draft => ({
  templateType: kind,
  name: kindName(kind),
  subject: getDefaultSubject(kind),
  htmlContent: getDefaultContent(kind),
})

/** The emails Tap1k sends. Without one of a kind, the server uses its own text. */
export function EmailTemplateEditor() {
  const { data, isLoading, isError } = useEmailTemplates()
  const remove = useDeleteEmailTemplate()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [deleting, setDeleting] = useState<EmailTemplate | null>(null)
  // Deleting only switches one off on the server
  const templates = (data ?? []).filter((t) => t.isActive)

  return (
    <div className="space-y-4">
      {isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <p className="text-destructive">Could not load the email texts. Refresh the page to try again.</p>
      ) : templates.length === 0 ? (
        <p className="text-muted-foreground">None written yet, so the usual texts go out.</p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {templates.map((t) => (
            <li key={t.id} className="flex items-center gap-2 pr-2">
              <button type="button" className="min-w-0 flex-1 px-4 py-3 text-left hover:bg-muted" onClick={() => setDraft(t)}>
                <span className="block break-words font-semibold">{t.name}</span>
                <span className="block break-words text-sm text-muted-foreground">
                  {kindName(t.templateType)} · {t.subject}
                </span>
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label={`More for ${t.name}`}>
                    <MoreVertical />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setDraft(t)}>
                    <Pencil />
                    Edit
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setDraft({ ...t, id: undefined, name: `${t.name} (copy)` })}>
                    <Copy />
                    Copy
                  </DropdownMenuItem>
                  <DropdownMenuItem className="text-destructive" onSelect={() => setDeleting(t)}>
                    <Trash2 />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      )}
      <Button variant="outline" onClick={() => setDraft(newDraft('welcome'))}>
        <Plus />
        Add email text
      </Button>

      {draft && <EditText start={draft} onClose={() => setDraft(null)} />}
      {deleting && (
        <Dialog open onOpenChange={(open) => !open && setDeleting(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete {deleting.name}?</DialogTitle>
              <DialogDescription>The usual text goes out instead.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setDeleting(null)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={remove.isPending}
                onClick={() =>
                  remove.mutateAsync(deleting.id).then(
                    () => {
                      toast.success(`Deleted ${deleting.name}`)
                      setDeleting(null)
                    },
                    (error) => toast.error(apiError(error, 'Could not delete it')),
                  )
                }
              >
                Delete
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

function EditText({ start, onClose }: { start: Draft; onClose: () => void }) {
  const box = useRef<HTMLTextAreaElement>(null)
  const [draft, setDraft] = useState(start)
  const create = useCreateEmailTemplate()
  const update = useUpdateEmailTemplate()
  const ready = !!draft.name.trim() && !!draft.subject.trim() && !!draft.htmlContent.trim()

  /** Puts something where the cursor is, around what is selected. */
  const put = (open: string, close = '') => {
    const at = box.current
    if (!at) return
    const { selectionStart: from, selectionEnd: to, value } = at
    const inside = value.slice(from, to) || (close ? 'text' : '')
    setDraft({ ...draft, htmlContent: value.slice(0, from) + open + inside + close + value.slice(to) })
    const cursor = from + open.length + inside.length + close.length
    requestAnimationFrame(() => {
      at.focus()
      at.setSelectionRange(cursor, cursor)
    })
  }

  const save = () => {
    const data = {
      tenantId: null,
      templateType: draft.templateType,
      name: draft.name.trim(),
      subject: draft.subject.trim(),
      htmlContent: draft.htmlContent,
      textContent: null,
      variables: null,
      isActive: true,
    }
    const saving: Promise<unknown> = draft.id ? update.mutateAsync({ id: draft.id, data }) : create.mutateAsync(data)
    saving.then(
      () => {
        toast.success('Saved')
        onClose()
      },
      (error) => toast.error(apiError(error, 'Could not save. Try again.')),
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{draft.id ? `Edit ${start.name}` : 'Add email text'}</DialogTitle>
          <DialogDescription>Words in {'{{ }}'} are filled in when the email is sent.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="text-kind">Which email</Label>
            <Select
              value={draft.templateType}
              // A new one starts from that kind's usual text; an existing one keeps what was written
              onValueChange={(kind) => setDraft(draft.id ? { ...draft, templateType: kind } : newDraft(kind))}
            >
              <SelectTrigger id="text-kind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {KINDS.map((k) => (
                  <SelectItem key={k.value} value={k.value}>
                    {k.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="text-name">Name</Label>
            <Input id="text-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="text-subject">Subject</Label>
          <Input id="text-subject" value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="text-body">Text (HTML)</Label>
          <div className="flex flex-wrap gap-1.5">
            {BLANKS.map((b) => (
              <Button key={b.text} type="button" variant="secondary" size="sm" onClick={() => put(b.text)}>
                {b.name}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {TAGS.map((t) => (
              <Button key={t.name} type="button" variant="outline" size="sm" onClick={() => put(t.open, t.close)}>
                {t.name}
              </Button>
            ))}
          </div>
          <Textarea
            id="text-body"
            ref={box}
            rows={12}
            className="font-mono text-sm"
            value={draft.htmlContent}
            onChange={(e) => setDraft({ ...draft, htmlContent: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <p className="text-sm font-medium">How it looks</p>
          {/* Its own closed frame: nothing in the email can touch this page */}
          <iframe title="How it looks" sandbox="" srcDoc={draft.htmlContent} className="h-96 w-full rounded-lg border bg-white" />
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!ready || create.isPending || update.isPending} onClick={save}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
