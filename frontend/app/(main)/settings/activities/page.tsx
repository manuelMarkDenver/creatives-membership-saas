'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { ArchiveRestore, ArrowDown, ArrowUp, Check, EyeOff, ListChecks, Pencil, Plus, RotateCcw, X } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { activitiesApi, Activity, isNameTaken } from '@/lib/api/activities'

const QUERY_KEY = ['activities']

function apiError(error: unknown, fallback: string): string {
  const message = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message
  return Array.isArray(message) ? message.join(', ') : message || fallback
}

export default function ActivitiesSettingsPage() {
  const queryClient = useQueryClient()
  const [newName, setNewName] = useState('')
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  /** A removed activity whose name is taken now: ask for a new one, then restore with it. */
  const [renameRestore, setRenameRestore] = useState<{ activity: Activity; name: string } | null>(null)

  const { data, isLoading, isError, error } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: activitiesApi.list,
    refetchOnWindowFocus: false,
  })
  const all = data ?? []
  const defaults = all.filter((a) => a.kind === 'DEFAULT')
  const custom = all.filter((a) => a.kind !== 'DEFAULT')
  const active = custom.filter((a) => !a.archived)
  const archived = custom.filter((a) => a.archived)

  const refresh = () => queryClient.invalidateQueries({ queryKey: QUERY_KEY })

  const create = useMutation({
    mutationFn: (name: string) => activitiesApi.create(name),
    onSuccess: (a) => {
      setNewName('')
      toast.success(`Added "${a.name}"`)
      refresh()
    },
    onError: (e) => toast.error(apiError(e, 'Could not add the activity')),
  })

  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { name?: string; archived?: boolean } }) =>
      activitiesApi.update(id, patch),
    onSuccess: () => {
      setEditing(null)
      refresh()
    },
    onError: (e) => toast.error(apiError(e, 'Could not save the activity')),
  })

  const restore = useMutation({
    mutationFn: ({ activity, name }: { activity: Activity; name?: string }) =>
      activitiesApi.update(activity.id, { archived: false, ...(name ? { name } : {}) }),
    onSuccess: (a) => {
      setRenameRestore(null)
      toast.success(`Restored "${a.name}"`)
      refresh()
    },
    onError: (e, { activity, name }) => {
      if (isNameTaken(e)) {
        setRenameRestore({ activity, name: name ?? activity.name })
        return
      }
      toast.error(apiError(e, 'Could not restore the activity'))
    },
  })

  const revert = useMutation({
    mutationFn: (id: string) => activitiesApi.revert(id),
    onSuccess: (a) => {
      toast.success(`Back to "${a.name}"`)
      refresh()
    },
    onError: (e) => toast.error(apiError(e, 'Could not revert the name')),
  })

  const reorder = useMutation({
    mutationFn: (ids: string[]) => activitiesApi.reorder(ids),
    onSuccess: (list) => queryClient.setQueryData(QUERY_KEY, list),
    onError: (e) => {
      toast.error(apiError(e, 'Could not change the order'))
      refresh()
    },
  })

  const move = (index: number, delta: -1 | 1) => {
    const ids = active.map((a) => a.id)
    const target = index + delta
    if (target < 0 || target >= ids.length) return
    ;[ids[index], ids[target]] = [ids[target], ids[index]]
    reorder.mutate([...ids, ...archived.map((a) => a.id)])
  }

  const submitNew = (e: React.FormEvent) => {
    e.preventDefault()
    const name = newName.trim()
    if (name) create.mutate(name)
  }

  const saveEdit = () => {
    if (!editing) return
    const name = editing.name.trim()
    if (!name) return
    update.mutate({ id: editing.id, patch: { name } })
  }

  const submitRenameRestore = (e: React.FormEvent) => {
    e.preventDefault()
    const name = renameRestore?.name.trim()
    if (renameRestore && name) restore.mutate({ activity: renameRestore.activity, name })
  }

  const busy = create.isPending || update.isPending || reorder.isPending || restore.isPending || revert.isPending

  return (
    <div className="container mx-auto p-6 max-w-3xl space-y-6">
      <div>
        <h1 className="text-3xl font-bold flex items-center gap-2">
          <ListChecks className="h-8 w-8 text-primary" />
          Activities
        </h1>
        <p className="text-muted-foreground mt-2">
          When someone who is IN taps their card, the tablet shows these as big buttons next to Out. Picking one
          starts it (they stay IN); their next tap ends it. No activities = taps work as plain IN and OUT.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Defaults</CardTitle>
          <CardDescription>
            What a plain tap in and tap out are called, on the tablet and on the Hours page. Rename them to fit your
            place (for example Time in / Time out). They can&apos;t be removed.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? null : (
            <ul className="divide-y rounded-md border">
              {defaults.map((a) => (
                <ActivityRow
                  key={a.id}
                  activity={a}
                  editing={editing?.id === a.id ? editing.name : null}
                  busy={busy}
                  onEditStart={() => setEditing({ id: a.id, name: a.name })}
                  onEditChange={(name) => setEditing({ id: a.id, name })}
                  onEditSave={saveEdit}
                  onEditCancel={() => setEditing(null)}
                  onRevert={a.defaultName && a.name !== a.defaultName ? () => revert.mutate(a.id) : undefined}
                />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Add an activity</CardTitle>
          <CardDescription>For example: Sleep, Meeting, Coffee break, Field work.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submitNew} className="flex gap-2">
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Activity name"
              maxLength={40}
              aria-label="Activity name"
            />
            <Button type="submit" disabled={!newName.trim() || busy}>
              <Plus className="mr-2 h-4 w-4" />
              Add
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">On the tablet</CardTitle>
          <CardDescription>
            In this order. Tablets pick up changes on their next sync.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex items-center justify-center h-24">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
            </div>
          ) : isError ? (
            <p className="text-destructive">{apiError(error, 'Failed to load activities')}</p>
          ) : active.length === 0 ? (
            <p className="text-muted-foreground">No activities yet. Taps switch people between IN and OUT only.</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {active.map((a, i) => (
                <ActivityRow
                  key={a.id}
                  activity={a}
                  position={i + 1}
                  editing={editing?.id === a.id ? editing.name : null}
                  busy={busy}
                  onEditStart={() => setEditing({ id: a.id, name: a.name })}
                  onEditChange={(name) => setEditing({ id: a.id, name })}
                  onEditSave={saveEdit}
                  onEditCancel={() => setEditing(null)}
                  onUp={i > 0 ? () => move(i, -1) : undefined}
                  onDown={i < active.length - 1 ? () => move(i, 1) : undefined}
                  onRemove={() => update.mutate({ id: a.id, patch: { archived: true } })}
                />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {archived.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Removed</CardTitle>
            <CardDescription>
              Hidden on the tablet, never deleted: their past time still shows on the Hours page. Restore brings one
              back as it was.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y rounded-md border">
              {archived.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 px-4 py-3">
                  <span className="text-muted-foreground">
                    {a.name} <Code code={a.code} />
                  </span>
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => restore.mutate({ activity: a })}>
                    <ArchiveRestore className="mr-2 h-4 w-4" />
                    Restore
                  </Button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Dialog open={!!renameRestore} onOpenChange={(open) => !open && setRenameRestore(null)}>
        <DialogContent>
          <form onSubmit={submitRenameRestore} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Pick a new name to restore it</DialogTitle>
              <DialogDescription>
                Another activity (or IN / OUT) is already called &quot;{renameRestore?.activity.name}&quot;. Restore
                this one under a new name. Its past time on the Hours page moves to the new name.
              </DialogDescription>
            </DialogHeader>
            <Input
              value={renameRestore?.name ?? ''}
              onChange={(e) => renameRestore && setRenameRestore({ ...renameRestore, name: e.target.value })}
              maxLength={40}
              autoFocus
              aria-label="New name"
            />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setRenameRestore(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!renameRestore?.name.trim() || busy}>
                <ArchiveRestore className="mr-2 h-4 w-4" />
                Restore
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** The activity's stable code: small and grey. */
function Code({ code }: { code: string }) {
  return <span className="ml-1 font-mono text-xs text-muted-foreground">{code}</span>
}

function ActivityRow(props: {
  activity: Activity
  /** Custom ones only: their place in the menu. */
  position?: number
  editing: string | null
  busy: boolean
  onEditStart: () => void
  onEditChange: (name: string) => void
  onEditSave: () => void
  onEditCancel: () => void
  onUp?: () => void
  onDown?: () => void
  /** Custom ones only. */
  onRemove?: () => void
  /** Defaults only, when renamed. */
  onRevert?: () => void
}) {
  const isDefault = props.activity.kind === 'DEFAULT'
  const { activity, editing, busy } = props
  if (editing !== null) {
    return (
      <li className="flex items-center gap-2 px-4 py-3">
        <Input
          value={editing}
          onChange={(e) => props.onEditChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') props.onEditSave()
            if (e.key === 'Escape') props.onEditCancel()
          }}
          maxLength={40}
          autoFocus
          aria-label="New name"
        />
        <Button size="sm" onClick={props.onEditSave} disabled={!editing.trim() || busy} aria-label="Save">
          <Check className="h-4 w-4" />
        </Button>
        <Button size="sm" variant="ghost" onClick={props.onEditCancel} aria-label="Cancel">
          <X className="h-4 w-4" />
        </Button>
      </li>
    )
  }
  return (
    <li className="flex items-center justify-between gap-2 px-4 py-3">
      <div className="flex items-center gap-2">
        {props.position !== undefined && <Badge variant="secondary">{props.position}</Badge>}
        <span className="font-medium">{activity.name}</span>
        <Code code={activity.code} />
        {isDefault && activity.defaultName && activity.name !== activity.defaultName && (
          <span className="text-xs text-muted-foreground">(default: {activity.defaultName})</span>
        )}
      </div>
      <div className="flex items-center gap-1">
        {!isDefault && (
          <>
            <Button size="sm" variant="ghost" onClick={props.onUp} disabled={!props.onUp || busy} aria-label="Move up">
              <ArrowUp className="h-4 w-4" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={props.onDown}
              disabled={!props.onDown || busy}
              aria-label="Move down"
            >
              <ArrowDown className="h-4 w-4" />
            </Button>
          </>
        )}
        <Button size="sm" variant="ghost" onClick={props.onEditStart} disabled={busy} aria-label="Rename">
          <Pencil className="h-4 w-4" />
        </Button>
        {isDefault ? (
          <Button size="sm" variant="ghost" onClick={props.onRevert} disabled={!props.onRevert || busy}>
            <RotateCcw className="mr-1 h-4 w-4" />
            Revert to default
          </Button>
        ) : (
          <Button size="sm" variant="ghost" onClick={props.onRemove} disabled={busy}>
            <EyeOff className="mr-1 h-4 w-4" />
            Remove
          </Button>
        )}
      </div>
    </li>
  )
}
