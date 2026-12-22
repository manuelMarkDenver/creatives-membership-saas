'use client'

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { usePlaceTypes } from '@/lib/place-types'

/** Pick the kind of place. The list comes from the server. */
export function KindSelect(props: { id: string; value: string; onChange: (key: string) => void }) {
  const { data, isError } = usePlaceTypes()
  const kind = data?.types.find((t) => t.key === props.value)
  return (
    <div className="space-y-1.5">
      <Select value={props.value} onValueChange={props.onChange}>
        <SelectTrigger id={props.id} className="w-full">
          <SelectValue placeholder={data ? 'Pick one' : 'Loading...'} />
        </SelectTrigger>
        <SelectContent className="max-h-80">
          {data?.groups.map((group) => (
            <SelectGroup key={group.key}>
              <SelectLabel>{group.label}</SelectLabel>
              {data.types
                .filter((t) => t.group === group.key)
                .map((t) => (
                  <SelectItem key={t.key} value={t.key}>
                    {t.label}
                  </SelectItem>
                ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
      {isError && <p className="text-sm text-destructive">Could not load the kinds of place. Refresh the page.</p>}
      {kind && (
        <p className="text-sm text-muted-foreground">
          The people are called {kind.words.people.toLowerCase()}.{' '}
          {kind.memberBilling === 'NONE' ? 'They don’t pay to come in.' : 'They can pay for passes.'}
        </p>
      )}
    </div>
  )
}
