'use client'

import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useEmailLogs } from '@/lib/hooks/use-email'
import { manilaDate, manilaTime } from '@/lib/utils/manila-day'

const STATUSES = [
  { value: 'all', label: 'All emails' },
  { value: 'sent', label: 'Sent' },
  { value: 'failed', label: 'Not sent' },
  { value: 'pending', label: 'Waiting' },
]
const MORE = 25

export function EmailLogsViewer() {
  const [status, setStatus] = useState('all')
  const [limit, setLimit] = useState(MORE)
  const { data, isLoading, isError } = useEmailLogs({ status: status === 'all' ? undefined : status, limit })
  const logs = data ?? []

  return (
    <div className="space-y-4">
      <Select
        value={status}
        onValueChange={(next) => {
          setStatus(next)
          setLimit(MORE)
        }}
      >
        <SelectTrigger className="sm:w-56" aria-label="Which emails">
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
      {isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <p className="text-destructive">Could not load the emails. Refresh the page to try again.</p>
      ) : logs.length === 0 ? (
        <p className="text-muted-foreground">No emails here.</p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {logs.map((log) => (
            <li key={log.id} className="space-y-0.5 px-4 py-3">
              <p className="flex flex-wrap items-center gap-2">
                <span className="break-all font-semibold">{log.recipientName || log.recipientEmail}</span>
                {log.status !== 'sent' && (
                  <Badge variant={log.status === 'failed' ? 'destructive' : 'secondary'}>
                    {STATUSES.find((s) => s.value === log.status)?.label ?? log.status}
                  </Badge>
                )}
              </p>
              <p className="break-words text-sm text-muted-foreground">
                {log.subject} · {manilaDate(log.sentAt ?? log.createdAt)}, {manilaTime(log.sentAt ?? log.createdAt)}
              </p>
              {log.errorMessage && <p className="break-words text-sm text-destructive">{log.errorMessage}</p>}
            </li>
          ))}
        </ul>
      )}
      {logs.length === limit && (
        <Button variant="outline" onClick={() => setLimit(limit + MORE)}>
          Show more
        </Button>
      )}
    </div>
  )
}
