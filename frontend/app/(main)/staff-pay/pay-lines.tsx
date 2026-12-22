'use client'

import { ExternalLink } from 'lucide-react'
import { PayItem, PayLine, PayPeriodView, TAX } from '@/lib/api/staff-pay'
import { manilaDate } from '@/lib/utils/manila-day'
import { AmountEditor, Amounts, HOW, Row, stamp } from './amount-editor'
import { money, monthText, shortDay } from './format'
import { OvertimeList, Premium } from './premiums'
import { TaxQuestions } from './tax'

function Item(props: { view: PayPeriodView; person: PayLine; item: PayItem; onSaved?: () => void }) {
  const { view, person, item, onSaved } = props
  const { employeeCentavos: own, employerCentavos: employer, calculated, typed, rule } = item
  const isTaken = item.direction === 'TAKE'
  const canWork = item.short !== null || !!item.note
  const amount = own === null ? 'Type it' : money(isTaken ? -own || 0 : own)
  const now: Amounts = { employee: own, employer, typed }
  return (
    <Row name={item.name} amount={amount}>
      {item.missing.length > 0 && item.note && <p className="mt-0.5 text-sm text-amber-700 dark:text-amber-400">{item.note}</p>}
      {!item.missing.length && item.note && <p className={HOW}>{item.note}</p>}
      {item.short && (
        <p className={HOW}>
          {typed?.employee && calculated.employee !== null && `Calculated: ${money(calculated.employee)}. `}
          {item.short}.
          {item.official && rule && ` Rate from ${monthText(rule.from)}.`}
          {rule?.source && (
            <>
              {' '}
              <a
                href={rule.source}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-accent-foreground underline"
              >
                Official page
                <ExternalLink className="h-3 w-3" aria-hidden />
              </a>
            </>
          )}
        </p>
      )}
      {item.benefitId === TAX && item.how.length > 1 && (
        <details>
          <summary className="flex min-h-9 w-fit cursor-pointer items-center text-sm font-semibold text-muted-foreground" aria-label={`How: tax of ${person.name}`}>
            How
          </summary>
          <ul className="space-y-1 pb-1 text-sm text-muted-foreground">
            {item.how.map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
        </details>
      )}
      {item.benefitId === TAX && onSaved && <TaxQuestions view={view} person={person} onSaved={onSaved} />}
      {isTaken && !!employer && <p className={HOW}>Employer adds {money(employer)}, not taken from pay.</p>}
      {own !== null && own < 0 && <p className={HOW}>Given back: more was taken earlier this month.</p>}
      {onSaved && (
        <div className="mt-1">
          <AmountEditor
            key={stamp(now)}
            view={view}
            person={person}
            what={item.benefitId}
            name={item.name}
            now={now}
            allowMinus={item.benefitId === TAX}
            withEmployer={isTaken && (!!item.official || !!employer || !!calculated.employer)}
            mustType={item.missing.length > 0}
            resetText={calculated.employee === null || !canWork ? 'Remove the typed amount' : 'Go back to the calculated amount'}
            onSaved={onSaved}
          />
        </div>
      )}
      {!onSaved && typed && (
        <p className={HOW}>
          Typed by hand by {typed.by}, {manilaDate(typed.at)}
        </p>
      )}
    </Row>
  )
}

/** From the rate to net pay, line by line. Without `onSaved` it only shows. */
export function PayLines(props: { view: PayPeriodView; person: PayLine; onSaved?: () => void }) {
  const { view, person, onSaved } = props
  const { missed, premiums = [] } = person
  const added = person.items.filter((i) => i.direction === 'ADD')
  const taken = person.items.filter((i) => i.direction === 'TAKE')
  const item = (i: PayItem) => <Item key={i.benefitId} view={view} person={person} item={i} onSaved={onSaved} />
  const missedNow: Amounts = {
    employee: missed?.centavos ?? null,
    employer: null,
    typed: missed?.by && missed.at ? { employee: true, employer: false, by: missed.by, at: missed.at } : null,
  }
  if (person.netCentavos === null && !person.items.length && !premiums.length)
    return <p className="py-2 text-sm text-muted-foreground">{person.flexible ? 'Flexible hours, and no monthly rate: not paid here.' : 'No rate yet.'}</p>
  return (
    <>
      <OvertimeList person={person} onSaved={onSaved} />
      <ul className="divide-y text-sm" aria-label={`Pay of ${person.name}`}>
        {person.notes.map((n) => (
          <li key={n} className="py-2 text-amber-700 dark:text-amber-400">
            {n}
          </li>
        ))}
        <Row name="Pay" amount={person.basicCentavos === null ? '—' : money(person.basicCentavos)}>
          {person.basicHow.map((h) => (
            <p key={h} className={HOW}>
              {h}
            </p>
          ))}
        </Row>
        {missed && (missed.days.length > 0 || missed.centavos !== null) && (
          <Row name={`Days without taps: ${missed.days.length}`} amount={money(-(missed.centavos ?? 0) || 0)}>
            <p className={HOW}>{missed.days.map(shortDay).join(', ')}</p>
            {/* With absent days switched on, only days without a schedule are here */}
            <p className={HOW}>{!person.premiums && 'Rest days are in this list too. '}Nothing is taken off unless you type it.</p>
            {onSaved && (
              <div className="mt-1">
                <AmountEditor
                  key={stamp(missedNow)}
                  view={view}
                  person={person}
                  what="missed"
                  name="Taken off for days without taps"
                  now={missedNow}
                  withEmployer={false}
                  mustType={false}
                  resetText="Take nothing off"
                  onSaved={onSaved}
                />
              </div>
            )}
            {!onSaved && missed.by && <p className={HOW}>Typed by hand by {missed.by}</p>}
          </Row>
        )}
        {premiums.map((i) => (
          <Premium key={i.key} view={view} person={person} item={i} onSaved={onSaved} />
        ))}
        {(premiums.length > 0 || added.length > 0 || taken.length > 0 || !!missed?.centavos) && (
          <Row name="Gross pay" amount={person.grossCentavos === null ? '—' : money(person.grossCentavos)} strong />
        )}
        {added.map(item)}
        {taken.map(item)}
        <Row name="Net pay" amount={person.netCentavos === null ? '—' : money(person.netCentavos)} strong>
          <p className={HOW}>{view.notIncluded}</p>
          {person.employerCentavos > 0 && <p className={HOW}>On top of this the employer pays {money(person.employerCentavos)}.</p>}
        </Row>
      </ul>
    </>
  )
}
