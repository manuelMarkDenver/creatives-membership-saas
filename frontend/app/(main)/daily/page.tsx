'use client'

import { useState, useEffect, useRef } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Filter, Download, Check, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { toast } from 'react-toastify'
import apiClient from '@/lib/api/client'
import { useBranchesByTenant } from '@/lib/hooks/use-branches'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { addDays, manilaDate, manilaDay, manilaTime, manilaTime24 } from '@/lib/utils/manila-day'

const PAGE_SIZE = 50
const EXPORT_PAGE_SIZE = 500

const csvCell = (value: unknown) => {
  let text = String(value ?? '')
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}` // keep spreadsheets from running it as a formula
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

const errorText = (error: any, fallback: string) => {
  const message = error?.response?.data?.message
  return typeof message === 'string' && message ? message : fallback
}

interface DailyEntry {
  id: string
  cardUid: string
  occurredAt: string
  amount: number
  status: 'RECORDED' | 'VOIDED'
  voidedAt?: string
  voidReason?: string
  gym: {
    id: string
    name: string
  }
  terminal?: {
    id: string
    name: string
  }
}

interface DailySummary {
  recordedCount: number
  recordedAmountTotal: number
  voidedCount: number
  voidedAmountTotal: number
}

export default function DailyPage() {
  const { data: profile } = useProfile()
  const { data: branchesData, isLoading: isLoadingBranches } = useBranchesByTenant(
    profile?.tenantId || '',
    { includeDeleted: false }
  )
  const branches = branchesData || []
  
  const [dateRange, setDateRange] = useState<{ from?: string; to?: string }>({})
  const [branchFilter, setBranchFilter] = useState<string>('all')
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [entries, setEntries] = useState<DailyEntry[]>([])
  const [summary, setSummary] = useState<DailySummary>({
    recordedCount: 0,
    recordedAmountTotal: 0,
    voidedCount: 0,
    voidedAmountTotal: 0
  })
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [saving, setSaving] = useState(false)
  const latestRequest = useRef(0)
  const [selectedEntry, setSelectedEntry] = useState<DailyEntry | null>(null)
  const [voidReason, setVoidReason] = useState('')
  const [showVoidDialog, setShowVoidDialog] = useState(false)
  const [showUnvoidDialog, setShowUnvoidDialog] = useState(false)

  const filterParams = () => {
    const params: Record<string, string> = {}
    if (dateRange.from) params.startDate = dateRange.from
    if (dateRange.to) params.endDate = dateRange.to
    if (branchFilter !== 'all') params.branchId = branchFilter
    if (statusFilter !== 'all') params.status = statusFilter
    return params
  }

  const fetchEntries = async () => {
    const request = ++latestRequest.current
    try {
      setLoading(true)
      const { data } = await apiClient.get('/admin/daily-entries', {
        params: { ...filterParams(), page, limit: PAGE_SIZE },
      })
      if (request !== latestRequest.current) return
      const pages = data.pagination?.totalPages ?? 0
      setEntries(data.entries || [])
      setSummary(data.summary)
      setTotal(data.pagination?.total ?? 0)
      setTotalPages(pages)
      setLoadFailed(false)
      // The last row of the last page can go away (voided while showing only recorded ones).
      if (page > 1 && page > pages) setPage(Math.max(1, pages))
    } catch (error) {
      if (request !== latestRequest.current) return
      console.error('Error fetching daily entries:', error)
      setEntries([])
      setLoadFailed(true)
      toast.error('Failed to load daily entries')
    } finally {
      if (request === latestRequest.current) setLoading(false)
    }
  }

  useEffect(() => {
    fetchEntries()
  }, [dateRange, branchFilter, statusFilter, page])

  // A new filter starts again from the first page.
  const changeRange = (range: { from?: string; to?: string }) => {
    setDateRange(range)
    setPage(1)
  }

  const handleVoid = async () => {
    const reason = voidReason.trim()
    if (!selectedEntry || !reason) return

    try {
      setSaving(true)
      await apiClient.post(`/admin/daily-entries/${selectedEntry.id}/void`, { reason })
      toast.success('Entry voided successfully')
      setShowVoidDialog(false)
      fetchEntries()
    } catch (error) {
      console.error('Error voiding entry:', error)
      toast.error(errorText(error, 'Failed to void entry'))
    } finally {
      setSaving(false)
    }
  }

  const handleUnvoid = async () => {
    if (!selectedEntry) return

    try {
      setSaving(true)
      await apiClient.post(`/admin/daily-entries/${selectedEntry.id}/unvoid`, {
        reason: voidReason.trim() || undefined,
      })
      toast.success('Entry unvoided successfully')
      setShowUnvoidDialog(false)
      fetchEntries()
    } catch (error) {
      console.error('Error unvoiding entry:', error)
      toast.error(errorText(error, 'Failed to unvoid entry'))
    } finally {
      setSaving(false)
    }
  }

  // Every entry that matches the filters, not only the page on screen.
  const handleExport = async () => {
    try {
      setExporting(true)
      const params = filterParams()
      const all = new Map<string, DailyEntry>() // by id: a walk-in arriving meanwhile shifts the pages
      let pages = 1
      for (let current = 1; current <= pages; current++) {
        const { data } = await apiClient.get('/admin/daily-entries', {
          params: { ...params, page: current, limit: EXPORT_PAGE_SIZE },
        })
        for (const entry of data.entries as DailyEntry[]) all.set(entry.id, entry)
        pages = data.pagination.totalPages
      }

      const rows = [
        ['Date', 'Time', 'Card UID', 'Amount', 'Status', 'Void Reason'],
        ...[...all.values()].map((entry) => [
          manilaDay(entry.occurredAt),
          manilaTime24(entry.occurredAt),
          entry.cardUid,
          entry.amount,
          entry.status,
          entry.voidReason || '',
        ]),
      ]
      const csv = rows.map((row) => row.map(csvCell).join(',')).join('\n')

      const url = window.URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
      const a = document.createElement('a')
      a.href = url
      a.download = `daily-entries-${manilaDay()}.csv`
      a.click()
      window.URL.revokeObjectURL(url)
    } catch (error) {
      console.error('Error exporting daily entries:', error)
      toast.error('Export failed. Please try again.')
    } finally {
      setExporting(false)
    }
  }

  const presetRanges = {
    today: () => ({ from: manilaDay(), to: manilaDay() }),
    thisWeek: () => {
      const today = manilaDay()
      const weekday = new Date(`${today}T00:00:00Z`).getUTCDay()
      return { from: addDays(today, -weekday), to: today }
    },
    thisMonth: () => ({ from: `${manilaDay().slice(0, 7)}-01`, to: manilaDay() }),
    thisYear: () => ({ from: `${manilaDay().slice(0, 4)}-01-01`, to: manilaDay() }),
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Daily Walk-ins</h1>
          <p className="text-muted-foreground">
            Track and manage daily walk-in entries
          </p>
        </div>
        <Button onClick={handleExport} disabled={exporting}>
          <Download className="mr-2 h-4 w-4" />
          {exporting ? 'Exporting...' : 'Export CSV'}
        </Button>
      </div>

      {/* Filters */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Filters</CardTitle>
        </CardHeader>
        <CardContent>
           <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
             <div className="space-y-2">
               <Label>Branch</Label>
               <Select value={branchFilter} onValueChange={(value) => { setBranchFilter(value); setPage(1) }} disabled={isLoadingBranches}>
                 <SelectTrigger>
                   <SelectValue placeholder={isLoadingBranches ? "Loading branches..." : "Select branch"} />
                 </SelectTrigger>
                 <SelectContent>
                   <SelectItem value="all">All Branches</SelectItem>
                   {branches.map((branch: any) => (
                     <SelectItem key={branch.id} value={branch.id}>
                       {branch.name}
                     </SelectItem>
                   ))}
                 </SelectContent>
               </Select>
             </div>

             <div className="space-y-2">
               <Label>Date Range</Label>
               <div className="grid grid-cols-2 gap-2">
                 <div>
                   <Label htmlFor="date-from" className="text-sm">From</Label>
                   <Input
                     id="date-from"
                     type="date"
                     value={dateRange.from || ''}
                     onChange={(e) => changeRange({ ...dateRange, from: e.target.value || undefined })}
                   />
                 </div>
                 <div>
                   <Label htmlFor="date-to" className="text-sm">To</Label>
                   <Input
                     id="date-to"
                     type="date"
                     value={dateRange.to || ''}
                     onChange={(e) => changeRange({ ...dateRange, to: e.target.value || undefined })}
                   />
                 </div>
               </div>
               <div className="flex flex-wrap gap-2 mt-2">
                 <Button variant="outline" size="sm" onClick={() => changeRange(presetRanges.today())}>
                   Today
                 </Button>
                 <Button variant="outline" size="sm" onClick={() => changeRange(presetRanges.thisWeek())}>
                   This Week
                 </Button>
                 <Button variant="outline" size="sm" onClick={() => changeRange(presetRanges.thisMonth())}>
                   This Month
                 </Button>
                 <Button variant="outline" size="sm" onClick={() => changeRange(presetRanges.thisYear())}>
                   This Year
                 </Button>
                 <Button variant="outline" size="sm" onClick={() => changeRange({})}>
                   Clear
                 </Button>
               </div>
             </div>

            <div className="space-y-2">
              <Label>Status</Label>
              <Select value={statusFilter} onValueChange={(value) => { setStatusFilter(value); setPage(1) }}>
                <SelectTrigger>
                  <SelectValue placeholder="All statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="RECORDED">Recorded</SelectItem>
                  <SelectItem value="VOIDED">Voided</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-end">
              <Button onClick={fetchEntries} className="w-full">
                <Filter className="mr-2 h-4 w-4" />
                Apply Filters
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Walk-ins
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{loadFailed ? '—' : summary.recordedCount}</div>
            <p className="text-xs text-muted-foreground">
              Recorded entries
            </p>
          </CardContent>
        </Card>
        
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Revenue
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{loadFailed ? '—' : `₱${summary.recordedAmountTotal.toLocaleString()}`}</div>
            <p className="text-xs text-muted-foreground">
              Total recorded amount
            </p>
          </CardContent>
        </Card>
        
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Voided
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{loadFailed ? '—' : summary.voidedCount}</div>
            <p className="text-xs text-muted-foreground">
              Voided entries
            </p>
          </CardContent>
        </Card>
        
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Voided Amount
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{loadFailed ? '—' : `₱${summary.voidedAmountTotal.toLocaleString()}`}</div>
            <p className="text-xs text-muted-foreground">
              Total voided amount
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Entries Table */}
      <Card>
        <CardHeader>
          <CardTitle>Daily Entries</CardTitle>
          <CardDescription>
            {loadFailed ? 'Not loaded' : `${total.toLocaleString()} entries found`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center h-64">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-gray-900"></div>
            </div>
          ) : loadFailed ? (
            <div className="text-center py-12 space-y-3">
              <p className="text-muted-foreground">Couldn&apos;t load the walk-ins.</p>
              <Button variant="outline" onClick={fetchEntries}>Try again</Button>
            </div>
          ) : entries.length === 0 ? (
            <div className="text-center py-12">
              <p className="text-muted-foreground">No entries found for the selected filters</p>
            </div>
          ) : (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date & Time</TableHead>
                    <TableHead>Card UID</TableHead>
                    <TableHead>Amount</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {entries.map((entry) => (
                    <TableRow key={entry.id}>
                      <TableCell>
                        <div className="font-medium">{manilaDate(entry.occurredAt)}</div>
                        <div className="text-sm text-muted-foreground">
                          {manilaTime(entry.occurredAt)}
                        </div>
                      </TableCell>
                      <TableCell className="font-mono">{entry.cardUid}</TableCell>
                      <TableCell>₱{entry.amount.toLocaleString()}</TableCell>
                      <TableCell>
                        <Badge variant={entry.status === 'RECORDED' ? 'default' : 'destructive'}>
                          {entry.status === 'RECORDED' ? (
                            <>
                              <Check className="mr-1 h-3 w-3" />
                              Recorded
                            </>
                          ) : (
                            <>
                              <X className="mr-1 h-3 w-3" />
                              Voided
                            </>
                          )}
                        </Badge>
                        {entry.voidReason && (
                          <div className="text-xs text-muted-foreground mt-1">
                            {entry.voidReason}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        {entry.status === 'RECORDED' ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setSelectedEntry(entry)
                              setVoidReason('')
                              setShowVoidDialog(true)
                            }}
                          >
                            Void
                          </Button>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setSelectedEntry(entry)
                              setVoidReason('')
                              setShowUnvoidDialog(true)
                            }}
                          >
                            Unvoid
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {!loading && !loadFailed && totalPages > 1 && (
            <div className="flex items-center justify-between pt-4">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <span className="text-sm text-muted-foreground">Page {page} of {totalPages}</span>
              <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Void Dialog */}
      <Dialog open={showVoidDialog} onOpenChange={setShowVoidDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Void Entry</DialogTitle>
            <DialogDescription>
              It will no longer count as a sale.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {selectedEntry && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-sm">Date</Label>
                    <div className="text-sm">{manilaDate(selectedEntry.occurredAt)} {manilaTime(selectedEntry.occurredAt)}</div>
                  </div>
                  <div>
                    <Label className="text-sm">Amount</Label>
                    <div className="text-sm">₱{selectedEntry.amount.toLocaleString()}</div>
                  </div>
                  <div>
                    <Label className="text-sm">Card UID</Label>
                    <div className="text-sm font-mono">{selectedEntry.cardUid}</div>
                  </div>
                </div>
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="reason">Reason</Label>
              <Textarea
                id="reason"
                placeholder="Why is it being voided?"
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowVoidDialog(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleVoid} disabled={saving || !voidReason.trim()}>
              Void Entry
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Unvoid Dialog */}
      <Dialog open={showUnvoidDialog} onOpenChange={setShowUnvoidDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Unvoid Entry</DialogTitle>
            <DialogDescription>
              Are you sure you want to restore this entry?
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {selectedEntry && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-sm">Date</Label>
                    <div className="text-sm">{manilaDate(selectedEntry.occurredAt)} {manilaTime(selectedEntry.occurredAt)}</div>
                  </div>
                  <div>
                    <Label className="text-sm">Amount</Label>
                    <div className="text-sm">₱{selectedEntry.amount.toLocaleString()}</div>
                  </div>
                  <div>
                    <Label className="text-sm">Card UID</Label>
                    <div className="text-sm font-mono">{selectedEntry.cardUid}</div>
                  </div>
                  {selectedEntry.voidReason && (
                    <div className="col-span-2">
                      <Label className="text-sm">Void Reason</Label>
                      <div className="text-sm text-muted-foreground">{selectedEntry.voidReason}</div>
                    </div>
                  )}
                </div>
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="unvoid-reason">Reason (optional)</Label>
              <Textarea
                id="unvoid-reason"
                placeholder="Enter reason for unvoiding..."
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowUnvoidDialog(false)}>
              Cancel
            </Button>
            <Button onClick={handleUnvoid} disabled={saving}>
              Unvoid Entry
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}