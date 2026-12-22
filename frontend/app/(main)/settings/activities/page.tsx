'use client'

import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { ArrowDown, ArrowUp, Check, ImagePlus, Pencil, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { activitiesPageName, hasStaffBreaks, usePlaceConfig } from '@/lib/place-types'
import { activitiesApi, Activity, isNameTaken } from '@/lib/api/activities'
import { shrinkPhoto } from '@/lib/utils/shrink-photo'
import { apiError, Section } from './shared'
import { StaffBreaks } from './staff-breaks'

/** Big enough for a button on the tablet. */
const PICTURE_SIDE = 256
/** From this many on, there is a search box. */
const SEARCH_FROM = 8

export default function ActivitiesSettingsPage() {
  const { tenantId, config: place, isLoaded } = usePlaceConfig()
  const isSuper = (useProfile().data?.role as string) === 'SUPER_ADMIN'
  // A super admin picks the place in the menu
  if (!tenantId) return <p className="text-muted-foreground">Pick a place first.</p>
  if (!isLoaded) return <p className="text-muted-foreground">Loading...</p>
  const { activities } = place.features
  return (
    <div key={tenantId} className="max-w-2xl space-y-6">
      <PageHeader
        title={activitiesPageName(place)}
        about={
          activities
            ? 'Big buttons on the tablet for someone who is already in. One tap starts an activity, the next tap ends it.'
            : 'Big buttons on the tablet for staff who are already in. One tap starts a break, the next tap ends it.'
        }
        back={isSuper ? { name: 'Place', href: `/tenants/${tenantId}` } : { name: 'Settings', href: '/settings' }}
      />
      {activities && <Activities tenantId={tenantId} />}
      {hasStaffBreaks(place) && <StaffBreaks tenantId={tenantId} alone={!activities} />}
    </div>
  )
}

function Activities({ tenantId }: { tenantId: string }) {
  const QUERY_KEY = ['activities', tenantId]
  const queryClient = useQueryClient()
  const [newName, setNewName] = useState('')
  const [search, setSearch] = useState('')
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
  const canSearch = custom.length >= SEARCH_FROM
  const wanted = canSearch ? search.trim().toLowerCase() : ''
  const found = (list: Activity[]) => list.filter((a) => a.name.toLowerCase().includes(wanted))
  const shown = found(active)
  const shownArchived = found(archived)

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

  const picture = useMutation({
    mutationFn: async ({ id, file }: { id: string; file: File | null }) =>
      file ? activitiesApi.setPicture(id, await shrinkPhoto(file, PICTURE_SIDE)) : activitiesApi.removePicture(id),
    onSuccess: refresh,
    onError: (e) => toast.error(apiError(e, 'Could not save the picture')),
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

  const busy = create.isPending || update.isPending || reorder.isPending || restore.isPending || revert.isPending || picture.isPending

  const row = (a: Activity) => ({
    activity: a,
    editing: editing?.id === a.id ? editing.name : null,
    busy,
    onEditStart: () => setEditing({ id: a.id, name: a.name }),
    onEditChange: (name: string) => setEditing({ id: a.id, name }),
    onEditSave: saveEdit,
    onEditCancel: () => setEditing(null),
  })

  return (
    <div className="space-y-6">
      {isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <p className="text-destructive">{apiError(error, 'Could not load activities. Refresh the page to try again.')}</p>
      ) : (
        <>
          <Section title="On the tablet" about="In this order. Tablets get changes at their next sync.">
            <form onSubmit={submitNew} className="mb-3 flex gap-2">
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Lunch, Meeting, Field work..."
                maxLength={40}
                aria-label="New activity"
              />
              <Button type="submit" disabled={!newName.trim() || busy}>
                <Plus />
                Add
              </Button>
            </form>
            {canSearch && (
              <div className="relative mb-3">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  className="pl-9"
                  placeholder="Search activities"
                  aria-label="Search activities"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            )}
            {active.length > 0 && shown.length === 0 ? (
              <p className="text-muted-foreground">No activity with that name.</p>
            ) : active.length === 0 ? (
              <p className="text-muted-foreground">None yet. A tap just switches between in and out.</p>
            ) : (
              <ul className="divide-y rounded-xl border bg-card">
                {shown.map((a, i) => (
                  <ActivityRow
                    key={a.id}
                    {...row(a)}
                    canMove={!wanted}
                    onPicture={(file) => picture.mutate({ id: a.id, file })}
                    onUp={i > 0 ? () => move(i, -1) : undefined}
                    onDown={i < active.length - 1 ? () => move(i, 1) : undefined}
                    onRemove={() => update.mutate({ id: a.id, patch: { archived: true } })}
                  />
                ))}
              </ul>
            )}
          </Section>

          <Section title="Names for in and out" about="What a plain tap is called, on the tablet and on the Hours page.">
            <ul className="divide-y rounded-xl border bg-card">
              {defaults.map((a) => (
                <ActivityRow
                  key={a.id}
                  {...row(a)}
                  onRevert={a.defaultName && a.name !== a.defaultName ? () => revert.mutate(a.id) : undefined}
                />
              ))}
            </ul>
          </Section>

          {shownArchived.length > 0 && (
            <details open={!!wanted || undefined}>
              <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-muted-foreground">
                Removed ({shownArchived.length})
              </summary>
              <p className="mb-2 text-sm text-muted-foreground">Their past time still shows on the Hours page.</p>
              <ul className="divide-y rounded-xl border bg-card">
                {shownArchived.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-2 px-4 py-2">
                    <span className="min-w-0 break-words">
                      {a.name} <Code code={a.code} />
                    </span>
                    <Button variant="outline" disabled={busy} onClick={() => restore.mutate({ activity: a })}>
                      Restore
                    </Button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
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
  return <span className="ml-1 font-mono text-xs font-normal text-muted-foreground max-sm:ml-0 max-sm:block">{code}</span>
}

function ActivityRow(props: {
  activity: Activity
  editing: string | null
  busy: boolean
  onEditStart: () => void
  onEditChange: (name: string) => void
  onEditSave: () => void
  onEditCancel: () => void
  /** Custom ones only. null takes the picture away. */
  onPicture?: (file: File | null) => void
  /** Not while only some of them are shown. */
  canMove?: boolean
  onUp?: () => void
  onDown?: () => void
  /** Custom ones only. */
  onRemove?: () => void
  /** Defaults only, when renamed. */
  onRevert?: () => void
}) {
  const { activity, editing, busy } = props
  const isDefault = activity.kind === 'DEFAULT'
  if (editing !== null) {
    return (
      <li className="flex items-center gap-2 px-4 py-2">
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
        <Button size="icon" onClick={props.onEditSave} disabled={!editing.trim() || busy} aria-label="Save">
          <Check />
        </Button>
        <Button size="icon" variant="ghost" onClick={props.onEditCancel} aria-label="Cancel">
          <X />
        </Button>
      </li>
    )
  }
  const action = (label: string, icon: React.ReactNode, onClick?: () => void) => (
    <Button size="icon" variant="ghost" onClick={onClick} disabled={!onClick || busy} aria-label={label} title={label}>
      {icon}
    </Button>
  )
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-2 px-4 py-2">
      {props.onPicture && <Picture activity={activity} busy={busy} onChange={props.onPicture} />}
      <span className="min-w-0 flex-1 break-words font-semibold">
        {activity.name}
        <Code code={activity.code} />
        {props.onRevert && (
          <span className="block text-sm font-normal text-muted-foreground">Was: {activity.defaultName}</span>
        )}
      </span>
      <span className="ml-auto flex items-center">
        {props.canMove && action(`Move ${activity.name} up`, <ArrowUp />, props.onUp)}
        {props.canMove && action(`Move ${activity.name} down`, <ArrowDown />, props.onDown)}
        {action(`Rename ${activity.name}`, <Pencil />, props.onEditStart)}
        {isDefault
          ? props.onRevert && action(`Back to ${activity.defaultName}`, <RotateCcw />, props.onRevert)
          : action(`Remove ${activity.name}`, <Trash2 />, props.onRemove)}
      </span>
    </li>
  )
}

/** The picture on its button on the tablet. Without one, a click asks for a file. */
function Picture(props: { activity: Activity; busy: boolean; onChange: (file: File | null) => void }) {
  const { activity, busy } = props
  const input = useRef<HTMLInputElement>(null)
  const choose = () => input.current?.click()
  const look = 'flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted text-muted-foreground hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'
  return (
    <>
      {activity.pictureUrl ? (
        <DropdownMenu>
          <DropdownMenuTrigger disabled={busy} className={look} aria-label={`Picture of ${activity.name}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={activity.pictureUrl} alt="" className="h-full w-full object-cover" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onSelect={choose}>Change picture</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => props.onChange(null)}>Remove picture</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={choose}
          className={look}
          aria-label={`Add a picture to ${activity.name}`}
          title="Add picture"
        >
          <ImagePlus className="h-5 w-5" />
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        aria-label={`Picture file for ${activity.name}`}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) props.onChange(file)
          e.target.value = ''
        }}
      />
    </>
  )
}
