'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { activitiesApi, BreakRules, isNameTaken, StaffBreak } from '@/lib/api/activities'
import { apiError, Section } from './shared'

/** The most the server takes: 12 hours. */
const MAX_MINUTES = 720

function rulesText({ paid, minMinutes, maxMinutes }: BreakRules): string {
  return [
    paid ? 'Paid' : 'Not paid',
    minMinutes && `at least ${minMinutes} min`,
    maxMinutes && `at most ${maxMinutes} min`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** What people who work here can pick on the tablet when they tap again: lunch, coffee break... */
export function StaffBreaks({ tenantId, alone }: { tenantId: string; /** The page has nothing else, and its title says it already. */ alone: boolean }) {
  const QUERY_KEY = ['staff-breaks', tenantId]
  const queryClient = useQueryClient()
  /** 'new', or the one being changed. `restore`: it comes back under a new name, the old one is taken. */
  const [form, setForm] = useState<{ item: StaffBreak | 'new'; restore?: boolean } | null>(null)
  const { data, isLoading, isError, error } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: activitiesApi.listStaff,
    refetchOnWindowFocus: false,
  })
  const active = (data ?? []).filter((b) => !b.archived)
  const removed = (data ?? []).filter((b) => b.archived)

  const saved = () => {
    queryClient.invalidateQueries({ queryKey: QUERY_KEY })
    // Paid or not, and how long: earlier days follow.
    queryClient.invalidateQueries({ queryKey: ['hours'] })
  }
  const save = useMutation({
    mutationFn: ({ name, ...rules }: { name: string } & BreakRules) =>
      form?.item === 'new' || !form
        ? activitiesApi.createStaff({ name, ...rules })
        : activitiesApi.update(form.item.id, { name, ...rules, ...(form.restore && { archived: false }) }),
    onSuccess: (b) => {
      setForm(null)
      toast.success(`Saved "${b.name}"`)
      saved()
    },
    onError: (e) => toast.error(apiError(e, 'Could not save the break')),
  })
  const show = useMutation({
    mutationFn: ({ item, archived }: { item: StaffBreak; archived: boolean }) => activitiesApi.update(item.id, { archived }),
    onSuccess: saved,
    onError: (e, { item }) => {
      if (isNameTaken(e)) setForm({ item, restore: true })
      else toast.error(apiError(e, 'Could not save the break'))
    },
  })
  const busy = save.isPending || show.isPending

  return (
    <Section
      title={alone ? undefined : 'Staff breaks'}
      about={`${alone ? '' : 'Only for people who work here, when they tap again while in. '}Unpaid ones are taken out of their paid hours. Too short or too long is marked on Hours, never cut.`}
    >
      {isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <p className="text-destructive">{apiError(error, 'Could not load staff breaks. Refresh the page to try again.')}</p>
      ) : (
        <div className="space-y-3">
          {active.length === 0 ? (
            <p className="text-muted-foreground">None on the tablet yet. Bring one back below, or add your own.</p>
          ) : (
            <ul className="divide-y rounded-xl border bg-card">
              {active.map((b) => (
                <li key={b.id} className="flex items-center justify-between gap-2 px-4 py-2">
                  <span className="min-w-0">
                    <span className="block break-words font-semibold">{b.name}</span>
                    <span className="block text-sm text-muted-foreground">{rulesText(b)}</span>
                  </span>
                  <span className="flex shrink-0">
                    <Button
                      size="icon"
                      variant="ghost"
                      disabled={busy}
                      aria-label={`Change ${b.name}`}
                      title={`Change ${b.name}`}
                      onClick={() => setForm({ item: b })}
                    >
                      <Pencil />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      disabled={busy}
                      aria-label={`Remove ${b.name}`}
                      title={`Remove ${b.name}`}
                      onClick={() => show.mutate({ item: b, archived: true })}
                    >
                      <Trash2 />
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <Button variant="outline" disabled={busy} onClick={() => setForm({ item: 'new' })}>
            <Plus />
            Add a break
          </Button>
          {removed.length > 0 && (
            <details open={active.length === 0 || undefined}>
              <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-muted-foreground">
                Removed breaks ({removed.length})
              </summary>
              <ul className="divide-y rounded-xl border bg-card">
                {removed.map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-2 px-4 py-2">
                    <span className="min-w-0">
                      <span className="block break-words">{b.name}</span>
                      <span className="block text-sm text-muted-foreground">{rulesText(b)}</span>
                    </span>
                    <Button
                      variant="outline"
                      disabled={busy}
                      aria-label={`Bring back ${b.name}`}
                      onClick={() => show.mutate({ item: b, archived: false })}
                    >
                      Bring back
                    </Button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {form && (
        <BreakDialog
          item={form.item === 'new' ? null : form.item}
          nameTaken={!!form.restore}
          busy={busy}
          onSave={(b) => save.mutate(b)}
          onClose={() => setForm(null)}
        />
      )}
    </Section>
  )
}

function BreakDialog(props: {
  item: StaffBreak | null
  /** It is being brought back and needs another name. */
  nameTaken: boolean
  busy: boolean
  onSave: (b: { name: string } & BreakRules) => void
  onClose: () => void
}) {
  const { item, nameTaken } = props
  const [name, setName] = useState(item?.name ?? '')
  const [paid, setPaid] = useState(item?.paid ?? true)
  const [min, setMin] = useState(String(item?.minMinutes ?? ''))
  const [max, setMax] = useState(String(item?.maxMinutes ?? ''))
  const wrong = !!min && !!max && Number(min) > Number(max)
  const minutes = (id: string, label: string, value: string, onChange: (value: string) => void) => (
    <div>
      <Label htmlFor={id} className="mb-1.5">
        {label}
      </Label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={1}
        max={MAX_MINUTES}
        step={1}
        placeholder="No limit"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{nameTaken ? 'Pick a new name to bring it back' : item ? `Change ${item.name}` : 'Add a break'}</DialogTitle>
          <DialogDescription>
            {nameTaken
              ? `Something else is already called "${item?.name}".`
              : item
                ? 'Earlier days on Hours follow the change too.'
                : 'Tablets get it at their next sync.'}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim() || wrong || props.busy) return
            props.onSave({ name: name.trim(), paid, minMinutes: Number(min) || null, maxMinutes: Number(max) || null })
          }}
        >
          <div>
            <Label htmlFor="break-name" className="mb-1.5">
              Name
            </Label>
            <Input id="break-name" value={name} maxLength={40} required onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="flex min-h-11 items-center justify-between gap-3">
            <Label htmlFor="break-paid">Paid</Label>
            <Switch id="break-paid" checked={paid} onCheckedChange={setPaid} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            {minutes('break-min', 'Shortest (minutes)', min, setMin)}
            {minutes('break-max', 'Longest (minutes)', max, setMax)}
          </div>
          {wrong && <p className="text-sm text-destructive">The shortest can&apos;t be longer than the longest.</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={props.onClose}>
              Close
            </Button>
            <Button type="submit" disabled={!name.trim() || wrong || props.busy}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
