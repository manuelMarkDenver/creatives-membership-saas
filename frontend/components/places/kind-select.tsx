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
  // An older server only knows the headings from before the four groups.
  const sections = data?.templates
    ? data.templates.map((g) => ({ ...g, kinds: data.types.filter((t) => t.template === g.key) }))
    : data?.groups.map((g) => ({ ...g, kinds: data.types.filter((t) => t.group === g.key) }))
  return (
    <div className="space-y-1.5">
      <Select value={props.value} onValueChange={props.onChange}>
        <SelectTrigger id={props.id} className="w-full">
          <SelectValue placeholder={data ? 'Pick one' : 'Loading...'} />
        </SelectTrigger>
        <SelectContent className="max-h-80">
          {sections?.map((group) => (
            <SelectGroup key={group.key}>
              <SelectLabel>{group.label}</SelectLabel>
              {group.kinds.map((t) => (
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
