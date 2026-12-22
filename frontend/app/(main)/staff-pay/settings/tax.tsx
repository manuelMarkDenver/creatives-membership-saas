'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { AdditionTax, PayBenefit, staffPayApi, TaxPerson } from '@/lib/api/staff-pay'
import { usePlaceConfig } from '@/lib/place-types'
import { apiError } from '@/lib/hooks/use-staff'
import { manilaDay } from '@/lib/utils/manila-day'
import { fullDay } from '../format'
import { TaxDialog } from '../tax'

const LOOK = 'text-sm text-amber-700 dark:text-amber-400'

/** Withholding tax: the switch, and the answers about each person. */
export function Tax({ tenantId, isOn, readOnly, onSaved }: { tenantId: string; isOn: boolean; readOnly: boolean; onSaved: () => void }) {
  const queryClient = useQueryClient()
  const year = Number(manilaDay().slice(0, 4))
  const key = ['staff-pay', tenantId, 'tax', year]
  const { data } = useQuery({ queryKey: key, queryFn: () => staffPayApi.tax(year), enabled: isOn, staleTime: 0 })
  const [person, setPerson] = useState<TaxPerson | null>(null)
  const save = useMutation({
    mutationFn: staffPayApi.switchTax,
    onSuccess: (now) => queryClient.setQueryData(key, now),
    onError: (e) => toast.error(apiError(e, 'Could not save')),
    onSettled: onSaved,
  })
  return (
    <section aria-label="Withholding tax" className="rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <Label htmlFor="tax" className="block min-w-0 font-normal">
          <span className="block font-semibold">Withholding tax</span>
          <span className="text-sm text-muted-foreground">
            Works out the tax of each payday with the BIR table, after SSS, PhilHealth and Pag-IBIG. The last payday of the year settles the whole year.
          </span>
        </Label>
        <Switch id="tax" checked={isOn} disabled={readOnly || save.isPending} onCheckedChange={(on) => save.mutate(on)} />
      </div>
      {isOn && data && (
        <div className="mt-3 space-y-3 border-t pt-3">
          {data.ownTaxLines.length > 0 && (
            <p className={LOOK}>
              {data.ownTaxLines.join(' and ')} on your list below would be taken on top of this. Delete it if it is the same tax.
            </p>
          )}
          <p className={data.checkedThrough ? 'text-sm text-muted-foreground' : LOOK}>
            {data.checkedThrough
              ? `The BIR table is confirmed for pay days until ${fullDay(data.checkedThrough)}. After that you type the amounts until a new one is confirmed.`
              : `Tap1k has not confirmed the ${year} tax table yet. You type the amounts.`}
          </p>
          <div>
            <h3 className="text-sm font-semibold">Questions about each person</h3>
            <ul className="divide-y">
              {data.people.map((p) => (
                <li key={p.memberId} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block break-words font-medium">{p.name}</span>
                    <span className={p.wages.length ? 'text-muted-foreground' : LOOK}>{stateOf(p)}</span>
                  </span>
                  {!readOnly && (
                    <Button variant="outline" size="sm" aria-label={`Tax questions about ${p.name}`} onClick={() => setPerson(p)}>
                      {p.wages.length ? 'Change' : 'Answer'}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {person && <TaxDialog memberId={person.memberId} name={person.name} year={year} onSaved={onSaved} onClose={() => setPerson(null)} />}
    </section>
  )
}

function stateOf(p: TaxPerson): string {
  const last = p.wages.at(-1)
  if (!last) return 'Not answered yet, so the tax has to be typed'
  return [last.minimumWage ? 'Minimum wage, no tax' : 'Taxed', last.startsOn && `from ${fullDay(last.startsOn)}`, p.earlierEmployer && 'had another employer this year']
    .filter(Boolean)
    .join(', ')
}

const KINDS: Record<AdditionTax, string> = {
  REGULAR: 'Allowance, taxed',
  EXTRA: 'Commission or extra pay, taxed',
  BENEFIT: 'Bonus or gift, free up to ₱90,000 a year',
  FREE: 'Not taxed',
}

/** What an addition is for the tax. The place says so: it is never decided from the name. */
export function TaxKind({ benefit: b, disabled, onPick }: { benefit: PayBenefit; disabled: boolean; onPick: (tax: AdditionTax) => void }) {
  const { tenantId } = usePlaceConfig()
  const year = Number(manilaDay().slice(0, 4))
  const { data } = useQuery({ queryKey: ['staff-pay', tenantId, 'tax', year], queryFn: () => staffPayApi.tax(year) })
  return (
    <div className="space-y-1.5">
      <div className="grid gap-1.5 sm:grid-cols-[8rem_1fr] sm:items-center">
        <Label htmlFor={`tax-${b.id}`}>For the tax</Label>
        <Select value={b.tax ?? ''} disabled={disabled} onValueChange={(v) => onPick(v as AdditionTax)}>
          <SelectTrigger id={`tax-${b.id}`} className="w-full" aria-label={`For the tax, ${b.name}`}>
            <SelectValue placeholder="Pick what it is" />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(KINDS).map(([key, name]) => (
              <SelectItem key={key} value={key}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {!b.tax && <p className={LOOK}>Not answered yet, so the tax has to be typed for whoever gets it.</p>}
      {b.tax === 'FREE' && (
        <div className="text-sm text-muted-foreground">
          The BIR leaves only some benefits free, up to a limit. Tap1k doesn&apos;t check it.
          {!!data?.smallBenefits.length && (
            <details>
              <summary className="flex min-h-9 w-fit cursor-pointer items-center font-semibold">See the limits</summary>
              <ul className="space-y-0.5">
                {data.smallBenefits.map((s) => (
                  <li key={s.name}>
                    {s.name}: {s.limit}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  )
}
