'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { daysText } from '@/components/work-days/format'
import { leavePageApi, type AskPreview, type MyLeave } from '@/lib/api/leave-page'
import { addDays } from '@/lib/utils/manila-day'

/** Which leave and which days. What it takes and what is left comes from the server before anything is sent. */
export function AskForLeave(props: {
  link: string
  token: string
  mine: MyLeave
  ended: (e: unknown) => boolean
  onClose: () => void
  onAsked: () => void
}) {
  const { link, token, mine, ended } = props
  const [kindId, setKindId] = useState(mine.kinds.length === 1 ? mine.kinds[0].id : '')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [half, setHalf] = useState(false)
  const [note, setNote] = useState('')
  const [look, setLook] = useState<AskPreview | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const kind = mine.kinds.find((k) => k.id === kindId)
  const earliest = kind?.askAfterwards ? addDays(mine.today, -mine.daysAfterwards) : mine.today
  const filled = !!kindId && !!from && !!to
  const wrongOrder = filled && to < from

  useEffect(() => {
    setLook(null)
    setProblem(null)
    if (!filled || wrongOrder) return
    let isOld = false
    // A date typed by hand changes with every key
    const wait = setTimeout(() => {
      leavePageApi.preview(link, token, { kindId, from, to, half }).then(
        (p) => !isOld && setLook(p),
        (e) => !isOld && !ended(e) && setProblem((e as Error).message),
      )
    }, 300)
    return () => {
      isOld = true
      clearTimeout(wait)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link, token, kindId, from, to, half])

  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!look || busy) return
    setBusy(true)
    try {
      await leavePageApi.ask(link, token, { kindId, from, to, half, ...(note.trim() && { note: note.trim() }) })
      props.onAsked()
    } catch (e) {
      if (ended(e)) return
      setProblem((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <form className="space-y-4" onSubmit={send}>
      <h2 className="text-lg font-semibold">Ask for leave</h2>
      <div className="space-y-1.5">
        <Label htmlFor="ask-kind">Kind of leave</Label>
        <Select value={kindId} onValueChange={setKindId}>
          <SelectTrigger id="ask-kind" className="h-12 w-full text-base">
            <SelectValue placeholder="Pick one" />
          </SelectTrigger>
          <SelectContent>
            {mine.kinds.map((k) => (
              <SelectItem key={k.id} value={k.id} className="min-h-11">
                {k.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {kind?.askAfterwards && <p className="text-sm text-muted-foreground">You can also ask for the last {mine.daysAfterwards} days.</p>}
      </div>
      <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="ask-from">First day</Label>
          <Input
            id="ask-from" type="date" className="h-12" min={earliest} value={from}
            onChange={(e) => {
              const day = e.target.value
              setFrom(day)
              if (day && (!to || to < day)) setTo(day)
            }}
          />
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="ask-to">Last day</Label>
          <Input id="ask-to" type="date" className="h-12" min={from || earliest} value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
      </div>
      <div className="flex gap-2" role="group" aria-label="Whole or half day">
        {[false, true].map((h) => (
          <Button key={String(h)} type="button" className="min-h-11 flex-1" variant={half === h ? 'secondary' : 'outline'} aria-pressed={half === h} onClick={() => setHalf(h)}>
            {h ? 'Half day' : 'Whole day'}
          </Button>
        ))}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="ask-note">Note (optional)</Label>
        <Textarea id="ask-note" rows={2} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div aria-live="polite" className="space-y-2">
        {wrongOrder ? (
          <p className="text-destructive">The last day is before the first.</p>
        ) : problem ? (
          <p className="text-destructive">{problem}</p>
        ) : filled && !look ? (
          <p className="text-muted-foreground">Checking...</p>
        ) : (
          look && (
            <>
              <p>
                Takes <span className="font-semibold">{daysText(look.days)}</span>.
                {look.balances.map((b) => (b.left !== null && b.left >= 0 ? ` You have ${daysText(b.left)} left in ${b.year} after this.` : ''))}
              </p>
              {look.warnings.map((w) => (
                <p key={w} className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
                  {w} You can still ask.
                </p>
              ))}
            </>
          )
        )}
      </div>
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="min-h-12 flex-1" disabled={busy} onClick={props.onClose}>
          Go back
        </Button>
        <Button type="submit" className="min-h-12 flex-1" disabled={!look || busy}>
          {busy ? 'Sending...' : 'Send'}
        </Button>
      </div>
    </form>
  )
}
