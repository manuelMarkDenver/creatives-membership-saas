'use client'

import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { ScanLine, Upload } from 'lucide-react'
import { BranchPicker, PlacePicker, usePickedPlace } from '@/components/admin/place-picker'
import { SuperOnly } from '@/components/admin/super-only'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { apiClient } from '@/lib/api/client'
import { apiError } from '@/lib/hooks/use-staff'
import { normalizeCardUid } from '@/lib/utils/card-uid'
import { readCsv } from '@/lib/utils/csv'
import { manilaDate } from '@/lib/utils/manila-day'
import type { Branch } from '@/types'

const LIMIT = 200
const STATUSES = [
  { value: 'AVAILABLE', label: 'Left' },
  { value: 'ASSIGNED', label: 'In use' },
  { value: 'DISABLED', label: 'Turned off' },
] as const
type Status = (typeof STATUSES)[number]['value']

interface StockCard {
  uid: string
  status: Status
  batchId: string | null
  createdAt: string
}
interface Outcome {
  uid: string
  action: 'CREATED' | 'ATTEMPTED_CREATE' | 'SKIPPED'
  reason: string
  inventory?: { status: Status; allocatedGymId: string }
  card?: { gymId: string; memberId: string | null; active: boolean }
}
interface AddResult {
  unique: number
  created: number
  outcomes: Outcome[]
}
interface Target {
  tenantId: string
  branch: Branch
  branches: Branch[]
}

const addCards = async ({ tenantId, branch }: Target, uids: string[], batchId: string): Promise<AddResult> =>
  (
    await apiClient.post('/admin/inventory-cards/bulk', {
      tenantId,
      branchId: branch.id,
      uids,
      ...(batchId.trim() ? { batchId: batchId.trim() } : {}),
    })
  ).data

/** What happened to one card, in words. */
function said({ action, inventory, card, reason }: Outcome, { branch, branches }: Target): string {
  if (action !== 'SKIPPED') return 'Added'
  const at = inventory?.allocatedGymId ?? card?.gymId
  if (card) return card.memberId ? 'Someone already has it' : 'Already used before'
  if (reason === 'ALREADY_IN_INVENTORY_TARGET_BRANCH' || at === branch.id) return 'Already here'
  const other = branches.find((b) => b.id === at)
  return other ? `Already at ${other.name}` : 'Already at another place'
}

export default function CardStockPage() {
  return (
    <SuperOnly>
      <CardStock />
    </SuperOnly>
  )
}

function CardStock() {
  const queryClient = useQueryClient()
  const { place, branches } = usePickedPlace()
  const [picked, setPicked] = useState('')
  const [status, setStatus] = useState<Status>('AVAILABLE')
  const [search, setSearch] = useState('')
  const [batch, setBatch] = useState('')
  const [adding, setAdding] = useState<'scan' | 'file' | null>(null)

  const branch = branches.find((b) => b.id === picked) ?? (branches.length === 1 ? branches[0] : undefined)
  const target = place && branch ? { tenantId: place.id, branch, branches } : null

  const { data, isLoading, isError } = useQuery({
    queryKey: ['card-stock', branch?.id, status, search.trim(), batch.trim()],
    queryFn: async (): Promise<StockCard[]> =>
      (
        await apiClient.get('/admin/inventory-cards', {
          params: {
            tenantId: place!.id,
            branchId: branch!.id,
            status,
            limit: LIMIT,
            q: search.trim() || undefined,
            batchId: batch.trim() || undefined,
          },
        })
      ).data,
    enabled: !!target,
  })
  const cards = data ?? []
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['card-stock'] })

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Card stock"
        about="Add new cards to a branch, so it can give them out."
        action={
          target && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setAdding('file')}>
                <Upload />
                Add from a file
              </Button>
              <Button onClick={() => setAdding('scan')}>
                <ScanLine />
                Scan cards
              </Button>
            </div>
          )
        }
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <PlacePicker />
        <BranchPicker id="stock-branch" branches={branches} value={branch?.id ?? ''} onChange={setPicked} />
      </div>

      {!target ? (
        <p className="text-muted-foreground">Pick a {place ? 'branch' : 'place'} to see its cards.</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Select value={status} onValueChange={(v) => setStatus(v as Status)}>
              <SelectTrigger className="w-full" aria-label="Which cards">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STATUSES.map((s) => (
                  <SelectItem key={s.value} value={s.value}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search card number"
              aria-label="Search card number"
            />
            <Input value={batch} onChange={(e) => setBatch(e.target.value)} placeholder="Batch" aria-label="Batch" />
          </div>
          {isLoading ? (
            <p className="text-muted-foreground">Loading...</p>
          ) : isError ? (
            <p className="text-destructive">Could not load the cards. Refresh the page to try again.</p>
          ) : cards.length === 0 ? (
            <p className="text-muted-foreground">No cards here.</p>
          ) : (
            <section>
              <h2 className="mb-2 font-semibold">
                {cards.length === LIMIT ? `Newest ${LIMIT} cards` : `${cards.length} ${cards.length === 1 ? 'card' : 'cards'}`}
              </h2>
              <ul className="divide-y rounded-xl border bg-card">
                {cards.map((card) => (
                  <li key={card.uid} className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 px-4 py-2">
                    <span className="break-all font-mono">{card.uid}</span>
                    <span className="text-sm text-muted-foreground">
                      {card.batchId && `Batch ${card.batchId} · `}Added {manilaDate(card.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {target && adding === 'scan' && <ScanDialog target={target} onAdded={refresh} onClose={() => setAdding(null)} />}
      {target && adding === 'file' && <FileDialog target={target} onAdded={refresh} onClose={() => setAdding(null)} />}
    </div>
  )
}

function BatchField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="add-batch">Batch (optional)</Label>
      <Input id="add-batch" value={value} placeholder="2026-12 first box" onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}

/** A USB card reader types the number and presses Enter, so the number box keeps the cursor. */
function ScanDialog({ target, onAdded, onClose }: { target: Target; onAdded: () => void; onClose: () => void }) {
  const box = useRef<HTMLInputElement>(null)
  const [batch, setBatch] = useState('')
  const [typed, setTyped] = useState('')
  const [now, setNow] = useState(true)
  const [busy, setBusy] = useState(false)
  const [scans, setScans] = useState<{ uid: string; result: string | null }[]>([])
  const waiting = scans.filter((s) => s.result === null).map((s) => s.uid)

  const save = async (uids: string[]) => {
    setBusy(true)
    try {
      const { outcomes } = await addCards(target, uids, batch)
      const results = new Map(outcomes.map((o) => [o.uid, said(o, target)]))
      setScans((all) => all.map((s) => (results.has(s.uid) ? { ...s, result: results.get(s.uid)! } : s)))
      onAdded()
    } catch (error) {
      toast.error(apiError(error, 'Could not save. The cards are still in the list below.'))
    } finally {
      setBusy(false)
      box.current?.focus()
    }
  }

  const scan = () => {
    const uid = normalizeCardUid(typed)
    setTyped('')
    if (!uid) return
    if (scans.some((s) => s.uid === uid && s.result)) return
    setScans((all) => [{ uid, result: null }, ...all.filter((s) => s.uid !== uid)])
    if (now) save([uid])
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto"
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          box.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>Scan cards for {target.branch.name}</DialogTitle>
          <DialogDescription>Tap each card on the reader, one after the other. No reader? Type the number.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            scan()
          }}
        >
          <Label htmlFor="scan-uid">Card number</Label>
          <div className="flex gap-2">
            <Input
              id="scan-uid"
              ref={box}
              value={typed}
              autoComplete="off"
              className="font-mono"
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                // Some readers end with Tab
                if (e.key === 'Tab' && typed.trim()) {
                  e.preventDefault()
                  scan()
                }
              }}
            />
            <Button type="submit" variant="outline" disabled={!typed.trim()}>
              Add
            </Button>
          </div>
        </form>
        <BatchField value={batch} onChange={setBatch} />
        <Label htmlFor="scan-now" className="flex min-h-11 cursor-pointer items-center justify-between gap-4 font-normal">
          Save each card right away
          <Switch id="scan-now" checked={now} onCheckedChange={setNow} />
        </Label>
        {scans.length > 0 && (
          <section>
            <h3 className="mb-2 font-semibold" aria-live="polite">
              {scans.length} scanned
            </h3>
            <ul className="max-h-60 divide-y overflow-y-auto rounded-xl border">
              {scans.map((s) => (
                <li key={s.uid} className="flex flex-wrap items-center justify-between gap-x-3 px-4 py-2">
                  <span className="break-all font-mono">{s.uid}</span>
                  <span className="text-sm text-muted-foreground">{s.result ?? 'Not saved yet'}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <DialogFooter>
          {waiting.length > 0 && (
            <Button disabled={busy} onClick={() => save(waiting)}>
              Save {waiting.length} {waiting.length === 1 ? 'card' : 'cards'}
            </Button>
          )}
          <Button variant={waiting.length > 0 ? 'ghost' : 'default'} onClick={onClose}>
            {waiting.length > 0 ? 'Close without saving' : 'Done'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function FileDialog({ target, onAdded, onClose }: { target: Target; onAdded: () => void; onClose: () => void }) {
  const [batch, setBatch] = useState('')
  const [uids, setUids] = useState<string[]>([])
  const [problem, setProblem] = useState('')
  const [result, setResult] = useState<AddResult | null>(null)
  const [busy, setBusy] = useState(false)

  const read = async (file?: File) => {
    setUids([])
    setProblem('')
    if (!file) return
    const { columns, rows } = readCsv(await file.text())
    const at = ['uid', 'carduid'].map((name) => columns.indexOf(name)).find((i) => i >= 0)
    if (at === undefined) return setProblem('The first line needs a column named uid.')
    const found = [...new Set(rows.map((r) => r[at]).filter(Boolean))]
    if (found.length === 0) return setProblem('No card numbers in this file.')
    setUids(found)
  }
  const add = async () => {
    setBusy(true)
    try {
      setResult(await addCards(target, uids, batch))
      onAdded()
    } catch (error) {
      toast.error(apiError(error, 'Could not add the cards. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  const skipped = result?.outcomes.filter((o) => o.action === 'SKIPPED') ?? []
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add cards to {target.branch.name}</DialogTitle>
          <DialogDescription>
            {result
              ? `${result.created} of ${result.unique} added.`
              : 'Use a CSV file with one card number per line, under a column named uid.'}
          </DialogDescription>
        </DialogHeader>
        {result ? (
          skipped.length > 0 && (
            <ul className="max-h-60 divide-y overflow-y-auto rounded-xl border">
              {skipped.map((o) => (
                <li key={o.uid} className="flex flex-wrap items-center justify-between gap-x-3 px-4 py-2">
                  <span className="break-all font-mono">{o.uid}</span>
                  <span className="text-sm text-muted-foreground">{said(o, target)}</span>
                </li>
              ))}
            </ul>
          )
        ) : (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="card-file">File</Label>
              <Input id="card-file" type="file" accept=".csv,text/csv" onChange={(e) => read(e.target.files?.[0])} />
              {problem && <p className="text-sm text-destructive">{problem}</p>}
              {uids.length > 0 && (
                <p className="break-words text-sm text-muted-foreground">
                  Starts with {uids.slice(0, 3).join(', ')}.
                </p>
              )}
            </div>
            <BatchField value={batch} onChange={setBatch} />
          </>
        )}
        <DialogFooter>
          {result ? (
            <Button onClick={onClose}>Done</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button disabled={busy || uids.length === 0} onClick={add}>
                {uids.length > 0 ? `Add ${uids.length} ${uids.length === 1 ? 'card' : 'cards'}` : 'Add cards'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
