'use client'

import { useState } from 'react'
import { toast } from 'react-toastify'
import { BranchPicker, PlacePicker, usePickedPlace } from '@/components/admin/place-picker'
import { SuperOnly } from '@/components/admin/super-only'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { apiClient } from '@/lib/api/client'
import { useRefreshPeople } from '@/lib/hooks/use-people'
import { apiError } from '@/lib/hooks/use-staff'
import { usePlaceConfig } from '@/lib/place-types'
import { readCsv } from '@/lib/utils/csv'

interface Row {
  externalMemberId: string
  firstName: string
  lastName: string
  email?: string
  phoneNumber?: string
}
interface Result {
  summary: { total: number; created: number; updated: number; failed: number }
  results: { externalMemberId: string; status: 'CREATED' | 'UPDATED' | 'FAILED'; error?: string }[]
}
const NEEDED = ['externalMemberId', 'firstName', 'lastName'] as const
const PREVIEW = 10

/** The people in a CSV file, or what is wrong with it. */
function readPeople(text: string): Row[] | string {
  const { columns, rows } = readCsv(text)
  const at = (name: string) => columns.indexOf(name.toLowerCase())
  const missing = NEEDED.filter((name) => at(name) < 0)
  if (missing.length > 0) return `The first line is missing: ${missing.join(', ')}.`
  if (rows.length === 0) return 'No people in this file.'
  const cell = (row: string[], name: string) => (at(name) < 0 ? '' : row[at(name)] ?? '')
  return rows.map((row) => ({
    externalMemberId: cell(row, 'externalMemberId'),
    firstName: cell(row, 'firstName'),
    lastName: cell(row, 'lastName'),
    ...(cell(row, 'email') ? { email: cell(row, 'email') } : {}),
    ...(cell(row, 'phoneNumber') ? { phoneNumber: cell(row, 'phoneNumber') } : {}),
  }))
}

export default function ImportPeoplePage() {
  return (
    <SuperOnly>
      <ImportPeople />
    </SuperOnly>
  )
}

function ImportPeople() {
  const { place, branches } = usePickedPlace()
  const { config } = usePlaceConfig()
  const refreshPeople = useRefreshPeople()
  const [picked, setPicked] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Result | null>(null)

  const branch = branches.find((b) => b.id === picked) ?? (branches.length === 1 ? branches[0] : undefined)
  const people = (place ? config.words.people : 'People').toLowerCase()
  const word = (n: number) => (n === 1 && place ? config.words.person.toLowerCase() : people)
  const failed = result?.results.filter((r) => r.status === 'FAILED') ?? []

  const read = async (file?: File) => {
    setResult(null)
    setRows([])
    setProblem('')
    if (!file) return
    const found = readPeople(await file.text())
    if (typeof found === 'string') setProblem(found)
    else setRows(found)
  }
  const send = async () => {
    if (!place || !branch) return
    setBusy(true)
    try {
      const { data } = await apiClient.post('/admin/members/import', {
        tenantId: place.id,
        branchId: branch.id,
        members: rows,
      })
      setResult(data)
      setRows([])
      refreshPeople()
    } catch (error) {
      toast.error(apiError(error, 'Could not import. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader title="Import people" about="Add many people at once from a file. Cards are given afterwards." />
      <div className="grid gap-4 sm:grid-cols-2">
        <PlacePicker />
        <BranchPicker id="import-branch" branches={branches} value={branch?.id ?? ''} onChange={setPicked} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="people-file">File</Label>
        {/* A new box after each import, so the same file can be picked again */}
        <Input
          key={result ? 'again' : 'first'}
          id="people-file"
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => read(e.target.files?.[0])}
        />
        <p className="text-sm text-muted-foreground">
          A CSV file. Its first line has these names: externalMemberId, firstName, lastName, and if you have them, email and
          phoneNumber. externalMemberId is the number they have now. Someone with the same number is updated, not added twice.
        </p>
        {problem && <p className="text-destructive">{problem}</p>}
      </div>

      {rows.length > 0 && (
        <section className="space-y-4">
          <div>
            <h2 className="mb-2 font-semibold">
              {rows.length} {word(rows.length)} in the file
            </h2>
            <ul className="divide-y rounded-xl border bg-card">
              {rows.slice(0, PREVIEW).map((r, i) => (
                <li key={i} className="px-4 py-2">
                  <p className="break-words font-semibold">
                    {r.firstName} {r.lastName}
                  </p>
                  <p className="break-words text-sm text-muted-foreground">
                    {[r.externalMemberId, r.email, r.phoneNumber].filter(Boolean).join(' · ')}
                  </p>
                </li>
              ))}
            </ul>
            {rows.length > PREVIEW && (
              <p className="mt-2 text-sm text-muted-foreground">and {rows.length - PREVIEW} more</p>
            )}
          </div>
          <Button onClick={send} disabled={busy || !branch}>
            {busy ? 'Importing...' : `Import ${rows.length} ${word(rows.length)}`}
          </Button>
          {!branch && (
            <p className="text-sm text-muted-foreground">Pick a {place ? 'branch' : 'place and a branch'} first.</p>
          )}
        </section>
      )}

      {result && (
        <section className="space-y-3 rounded-xl border bg-card p-4" aria-live="polite">
          <h2 className="font-semibold">Done</h2>
          <p>
            {result.summary.created} added, {result.summary.updated} updated, {result.summary.failed} not imported.
          </p>
          {failed.length > 0 && (
            <ul className="max-h-60 divide-y overflow-y-auto border-t">
              {failed.map((r, i) => (
                <li key={i} className="py-2 text-sm">
                  <span className="font-mono">{r.externalMemberId || 'No number'}</span>
                  <span className="text-muted-foreground">: {r.error || 'Could not add'}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}
