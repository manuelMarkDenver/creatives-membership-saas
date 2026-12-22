'use client'

import { useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { Download } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { branchList } from '@/components/staff/branch-picker'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Pager } from '@/components/ui/pager'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { apiClient } from '@/lib/api/client'
import { useBranchesByTenant } from '@/lib/hooks/use-branches'
import { apiError } from '@/lib/hooks/use-staff'
import { usePlaceConfig } from '@/lib/place-types'
import { addDays, manilaDate, manilaDay, manilaTime, manilaTime24 } from '@/lib/utils/manila-day'
import { peso } from '@/lib/utils/peso'

const PAGE_SIZE = 50
const EXPORT_PAGE_SIZE = 500

interface WalkIn {
  id: string
  cardUid: string
  occurredAt: string
  amount: number
  status: 'RECORDED' | 'VOIDED'
  voidReason?: string
  gym?: { id: string; name: string }
}

interface WalkInPage {
  entries: WalkIn[]
  summary: { recordedCount: number; recordedAmountTotal: number; voidedCount: number; voidedAmountTotal: number }
  pagination: { total: number; totalPages: number }
}

type Range = { from?: string; to?: string }
const PERIODS: { value: string; label: string; range: () => Range }[] = [
  { value: 'today', label: 'Today', range: () => ({ from: manilaDay(), to: manilaDay() }) },
  {
    value: 'week',
    label: 'This week',
    range: () => {
      const today = manilaDay()
      return { from: addDays(today, -new Date(`${today}T00:00:00Z`).getUTCDay()), to: today }
    },
  },
  { value: 'month', label: 'This month', range: () => ({ from: `${manilaDay().slice(0, 7)}-01`, to: manilaDay() }) },
  { value: 'year', label: 'This year', range: () => ({ from: `${manilaDay().slice(0, 4)}-01-01`, to: manilaDay() }) },
  { value: 'all', label: 'All time', range: () => ({}) },
]

const csvCell = (value: unknown) => {
  let text = String(value ?? '')
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}` // keep spreadsheets from running it as a formula
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

const load = async (params: Record<string, string | number | undefined>): Promise<WalkInPage> =>
  (await apiClient.get('/admin/daily-entries', { params })).data

export default function WalkInsPage() {
  const queryClient = useQueryClient()
  const { tenantId } = usePlaceConfig()
  const { data: branchData } = useBranchesByTenant(tenantId ?? '', { includeDeleted: false })
  const branches = branchList(branchData)

  const [period, setPeriod] = useState('today')
  const [dates, setDates] = useState<Range>({})
  const [branch, setBranch] = useState('all')
  const [status, setStatus] = useState('all')
  const [page, setPage] = useState(1)
  const [changing, setChanging] = useState<WalkIn | null>(null)
  const [reason, setReason] = useState('')

  const range = PERIODS.find((p) => p.value === period)?.range() ?? dates
  const filters = {
    startDate: range.from,
    endDate: range.to,
    branchId: branch === 'all' ? undefined : branch,
    status: status === 'all' ? undefined : status,
  }
  const { data, isError, isLoading, refetch } = useQuery({
    queryKey: ['daily-entries', tenantId, filters, page],
    queryFn: () => load({ ...filters, page, limit: PAGE_SIZE }),
    placeholderData: keepPreviousData,
    staleTime: 0,
  })

  const change = <T,>(set: (v: T) => void) => (v: T) => {
    set(v)
    setPage(1)
  }

  const save = useMutation({
    mutationFn: (entry: WalkIn) =>
      apiClient.post(`/admin/daily-entries/${entry.id}/${entry.status === 'RECORDED' ? 'void' : 'unvoid'}`, {
        reason: reason.trim() || undefined,
      }),
    onSuccess: (_, entry) => {
      toast.success(entry.status === 'RECORDED' ? 'Voided. It no longer counts.' : 'It counts again')
      // The last row of the last page can go away.
      if (status !== 'all' && data?.entries.length === 1 && page > 1) setPage(page - 1)
      close()
    },
    onError: (error) => toast.error(apiError(error, 'That did not work. Try again.')),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['daily-entries'] })
      queryClient.invalidateQueries({ queryKey: ['analytics'] })
    },
  })
  const close = () => {
    setChanging(null)
    setReason('')
  }

  // Every walk-in that matches, not only the page on screen.
  const download = useMutation({
    mutationFn: async () => {
      const all = new Map<string, WalkIn>() // by id: a walk-in arriving meanwhile shifts the pages
      let pages = 1
      for (let current = 1; current <= pages; current++) {
        const part = await load({ ...filters, page: current, limit: EXPORT_PAGE_SIZE })
        for (const entry of part.entries) all.set(entry.id, entry)
        pages = part.pagination.totalPages
      }
      const rows = [
        ['Date', 'Time', 'Card UID', 'Amount', 'Status', 'Void Reason'],
        ...[...all.values()].map((e) => [
          manilaDay(e.occurredAt),
          manilaTime24(e.occurredAt),
          e.cardUid,
          e.amount,
          e.status,
          e.voidReason || '',
        ]),
      ]
      const csv = rows.map((row) => row.map(csvCell).join(',')).join('\n')
      const url = window.URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
      const a = document.createElement('a')
      a.href = url
      a.download = `walk-ins-${manilaDay()}.csv`
      a.click()
      window.URL.revokeObjectURL(url)
    },
    onError: () => toast.error('Could not make the file. Try again.'),
  })

  const summary = isError ? undefined : data?.summary
  const voiding = changing?.status === 'RECORDED'

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Walk-ins"
        about="People who paid for one day at the device."
        action={
          <Button variant="outline" disabled={download.isPending} onClick={() => download.mutate()}>
            <Download />
            {download.isPending ? 'Making the file...' : 'Download CSV'}
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <Select value={period} onValueChange={change(setPeriod)}>
          <SelectTrigger aria-label="Period" className="max-sm:flex-1">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PERIODS.map((p) => (
              <SelectItem key={p.value} value={p.value}>
                {p.label}
              </SelectItem>
            ))}
            <SelectItem value="dates">Pick dates</SelectItem>
          </SelectContent>
        </Select>
        {branches.length > 1 && (
          <Select value={branch} onValueChange={change(setBranch)}>
            <SelectTrigger aria-label="Branch" className="max-sm:flex-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All branches</SelectItem>
              {branches.map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Select value={status} onValueChange={change(setStatus)}>
          <SelectTrigger aria-label="Show" className="max-sm:flex-1">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All walk-ins</SelectItem>
            <SelectItem value="RECORDED">Counted</SelectItem>
            <SelectItem value="VOIDED">Voided</SelectItem>
          </SelectContent>
        </Select>
        {period === 'dates' && (
          <div className="flex w-full items-center gap-2">
            <Input
              type="date"
              aria-label="From"
              className="sm:w-44"
              value={dates.from ?? ''}
              max={dates.to}
              onChange={(e) => change(setDates)({ ...dates, from: e.target.value || undefined })}
            />
            <span className="text-sm text-muted-foreground">to</span>
            <Input
              type="date"
              aria-label="To"
              className="sm:w-44"
              value={dates.to ?? ''}
              min={dates.from}
              onChange={(e) => change(setDates)({ ...dates, to: e.target.value || undefined })}
            />
          </div>
        )}
      </div>

      <dl className="grid grid-cols-2 gap-3">
        <Figure
          label="Walk-ins"
          value={summary ? summary.recordedCount.toLocaleString() : '—'}
          note={summary?.voidedCount ? `${summary.voidedCount} voided` : undefined}
        />
        <Figure
          label="Paid"
          value={summary ? peso(summary.recordedAmountTotal) : '—'}
          note={summary?.voidedCount ? `${peso(summary.voidedAmountTotal)} voided` : undefined}
        />
      </dl>

      {isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <div className="space-y-3">
          <p className="text-destructive">Could not load the walk-ins.</p>
          <Button variant="outline" onClick={() => refetch()}>
            Try again
          </Button>
        </div>
      ) : !data?.entries.length ? (
        <p className="text-muted-foreground">No walk-ins here.</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {data.entries.map((e) => (
            <li key={e.id} className="flex items-center gap-3 px-4 py-2">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {manilaTime(e.occurredAt)}{' '}
                  <span className="font-normal text-muted-foreground">{manilaDate(e.occurredAt)}</span>
                </p>
                <p className="break-words text-sm text-muted-foreground">
                  Card {e.cardUid}
                  {branches.length > 1 && e.gym?.name ? ` · ${e.gym.name}` : ''}
                </p>
                {e.status === 'VOIDED' && (
                  <p className="break-words text-sm text-destructive">Voided{e.voidReason ? `: ${e.voidReason}` : ''}</p>
                )}
              </div>
              <p className={`font-semibold tabular-nums ${e.status === 'VOIDED' ? 'text-muted-foreground line-through' : ''}`}>
                {peso(e.amount)}
              </p>
              <Button variant="ghost" onClick={() => setChanging(e)}>
                {e.status === 'RECORDED' ? 'Void' : 'Undo void'}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Pager page={page} pageSize={PAGE_SIZE} total={data?.pagination.total ?? 0} onChange={setPage} />

      <Dialog open={!!changing} onOpenChange={(open) => !open && close()}>
        <DialogContent>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              if (changing && (!voiding || reason.trim())) save.mutate(changing)
            }}
          >
            <DialogHeader>
              <DialogTitle>{voiding ? 'Void this walk-in?' : 'Count this walk-in again?'}</DialogTitle>
              <DialogDescription>
                {changing && `${peso(changing.amount)}, ${manilaDate(changing.occurredAt)} at ${manilaTime(changing.occurredAt)}. `}
                {voiding ? 'It will no longer count as a sale.' : 'It will count as a sale again.'}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="void-reason">{voiding ? 'Why?' : 'Why? (optional)'}</Label>
              <Input id="void-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={close}>
                Go back
              </Button>
              <Button
                type="submit"
                variant={voiding ? 'destructive' : 'default'}
                disabled={save.isPending || (voiding && !reason.trim())}
              >
                {voiding ? 'Void' : 'Count again'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-2xl font-bold tabular-nums">{value}</dd>
      {note && <dd className="text-sm text-muted-foreground">{note}</dd>}
    </div>
  )
}
