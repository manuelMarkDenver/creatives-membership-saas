'use client'

import { useCallback, useEffect, useState } from 'react'
import { LogOut, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { daysText, dayText } from '@/components/work-days/format'
import { LeavePageError, leavePageApi, type MyLeave, type MyRequest } from '@/lib/api/leave-page'
import { AskForLeave } from './ask'

const STATUS: Record<MyRequest['status'], { word: string; tone: string }> = {
  WAITING: { word: 'Waiting', tone: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-100' },
  APPROVED: { word: 'Approved', tone: 'bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-100' },
  DECLINED: { word: 'Declined', tone: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-100' },
  CANCELLED: { word: 'Cancelled', tone: 'bg-muted text-muted-foreground' },
  REMOVED: { word: 'Removed', tone: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-100' },
}

/** Their own requests and days left. */
export function MyLeavePage(props: {
  link: string
  token: string
  placeName: string
  onDone: () => void
  /** The sign-in is over, or the page is. */
  onEnded: (error: LeavePageError) => void
}) {
  const { link, token, onEnded } = props
  const [mine, setMine] = useState<MyLeave | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)

  /** True when it was about the sign-in, so there is nothing left to say here. */
  const ended = useCallback(
    (e: unknown) => {
      const over = e instanceof LeavePageError && (e.status === 401 || e.status === 404)
      if (over) onEnded(e)
      return over
    },
    [onEnded],
  )
  const load = useCallback(async () => {
    try {
      setMine(await leavePageApi.mine(link, token))
      setError(null)
    } catch (e) {
      if (!ended(e)) setError((e as Error).message)
    }
  }, [link, token, ended])
  // Once for each sign-in: onEnded is a new function each time the page draws
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void load(), [link, token])

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="break-words text-xl font-bold">{mine ? `Hi ${mine.firstName}` : 'Your leave'}</h1>
          <p className="break-words text-sm text-muted-foreground">{props.placeName}</p>
        </div>
        <Button variant="outline" className="min-h-11" onClick={props.onDone}>
          <LogOut />
          Done
        </Button>
      </div>
      {error && (
        <div className="space-y-2">
          <p role="alert" className="text-destructive">
            {error}
          </p>
          <Button variant="outline" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      )}
      {notice && !asking && (
        <p role="status" className="rounded-lg bg-green-50 p-3 text-green-900 dark:bg-green-950 dark:text-green-100">
          {notice}
        </p>
      )}
      {!mine ? (
        !error && <p className="text-muted-foreground">Loading...</p>
      ) : asking ? (
        <AskForLeave
          link={link}
          token={token}
          mine={mine}
          ended={ended}
          onClose={() => setAsking(false)}
          onAsked={() => {
            setAsking(false)
            setNotice('Sent. Look here again later for the answer.')
            window.scrollTo(0, 0)
            void load()
          }}
        />
      ) : (
        <>
          {mine.kinds.length === 0 ? (
            <p className="text-muted-foreground">There are no kinds of leave here yet. Ask your manager.</p>
          ) : (
            <>
              <Button
                className="min-h-12 w-full text-base"
                onClick={() => {
                  setNotice(null)
                  setAsking(true)
                }}
              >
                <Plus />
                Ask for leave
              </Button>
              <section aria-label="Days left" className="space-y-1">
                <h2 className="font-semibold">Days left in {mine.year}</h2>
                <dl>
                  {mine.kinds.map((k) => (
                    <div key={k.id} className="flex justify-between gap-3 py-0.5">
                      <dt className="min-w-0 break-words">{k.name}</dt>
                      <dd className="shrink-0 text-muted-foreground">
                        {k.left === null ? 'No limit' : k.left < 0 ? `${daysText(-k.left)} over` : daysText(k.left)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            </>
          )}
          <section aria-label="Your requests" className="space-y-1">
            <h2 className="font-semibold">Your requests</h2>
            {mine.requests.length === 0 ? (
              <p className="text-muted-foreground">None yet.</p>
            ) : (
              <ul className="divide-y">
                {mine.requests.map((r) => (
                  <Request
                    key={r.id}
                    request={r}
                    cancel={async () => {
                      setNotice(null)
                      try {
                        await leavePageApi.cancel(link, token, r.id)
                      } catch (e) {
                        if (ended(e)) return
                        setError((e as Error).message)
                        if ((e as LeavePageError).status !== 409) return
                      }
                      await load()
                    }}
                  />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  )
}

function Request({ request: r, cancel }: { request: MyRequest; cancel: () => Promise<void> }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const { word, tone } = STATUS[r.status]
  return (
    <li className="space-y-1.5 py-3">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 break-words font-medium">
          {dayText(r.from)}
          {r.to !== r.from && ` to ${dayText(r.to)}`}
        </p>
        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-sm font-semibold ${tone}`}>{word}</span>
      </div>
      <p className="break-words text-sm text-muted-foreground">
        {r.kind} · {daysText(r.days)}
        {r.half && (r.from === r.to ? ', half day' : ', half days')}
        {r.note && ` · ${r.note}`}
      </p>
      {r.reason && <p className="break-words text-sm">Why: {r.reason}</p>}
      {r.status === 'REMOVED' && <p className="text-sm">This was approved, but the leave was removed later. Ask your manager.</p>}
      {r.status === 'WAITING' &&
        (asking ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm" variant="destructive" disabled={busy}
              onClick={async () => {
                setBusy(true)
                await cancel()
                setBusy(false)
                setAsking(false)
              }}
            >
              Yes, cancel it
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsking(false)}>
              Keep it
            </Button>
          </div>
        ) : (
          <Button size="sm" variant="outline" aria-label={`Cancel the request for ${dayText(r.from)}`} onClick={() => setAsking(true)}>
            Cancel request
          </Button>
        ))}
    </li>
  )
}
