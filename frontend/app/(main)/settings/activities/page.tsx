'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, Check, ListChecks, Pencil, Plus, X } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { activitiesApi, Activity } from '@/lib/api/activities'

const QUERY_KEY = ['activities']

function apiError(error: unknown, fallback: string): string {
  const message = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message
  return Array.isArray(message) ? message.join(', ') : message || fallback
}

export default function ActivitiesSettingsPage() {
  const queryClient = useQueryClient()
  const [newName, setNewName] = useState('')
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)

  const { data, isLoading, isError, error } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: activitiesApi.list,
    refetchOnWindowFocus: false,
  })
  const all = data ?? []
  const active = all.filter((a) => !a.archived)
  const archived = all.filter((a) => a.archived)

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

  const busy = create.isPending || update.isPending || reorder.isPending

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
                  onArchive={() => update.mutate({ id: a.id, patch: { archived: true } })}
                />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {archived.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Archived</CardTitle>
            <CardDescription>Hidden on the tablet. Their past time still shows on the Hours page.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y rounded-md border">
              {archived.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 px-4 py-3">
                  <span className="text-muted-foreground">{a.name}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => update.mutate({ id: a.id, patch: { archived: false } })}
                  >
                    <ArchiveRestore className="mr-2 h-4 w-4" />
                    Restore
                  </Button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

function ActivityRow(props: {
  activity: Activity
  position: number
  editing: string | null
  busy: boolean
  onEditStart: () => void
  onEditChange: (name: string) => void
  onEditSave: () => void
  onEditCancel: () => void
  onUp?: () => void
  onDown?: () => void
  onArchive: () => void
}) {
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
        <Badge variant="secondary">{props.position}</Badge>
        <span className="font-medium">{activity.name}</span>
      </div>
      <div className="flex items-center gap-1">
        <Button size="sm" variant="ghost" onClick={props.onUp} disabled={!props.onUp || busy} aria-label="Move up">
          <ArrowUp className="h-4 w-4" />
        </Button>
        <Button size="sm" variant="ghost" onClick={props.onDown} disabled={!props.onDown || busy} aria-label="Move down">
          <ArrowDown className="h-4 w-4" />
        </Button>
        <Button size="sm" variant="ghost" onClick={props.onEditStart} disabled={busy} aria-label="Rename">
          <Pencil className="h-4 w-4" />
        </Button>
        <Button size="sm" variant="ghost" onClick={props.onArchive} disabled={busy} aria-label="Archive">
          <Archive className="h-4 w-4" />
        </Button>
      </div>
    </li>
  )
}
