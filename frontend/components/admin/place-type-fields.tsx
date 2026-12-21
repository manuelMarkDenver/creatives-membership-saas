'use client'

import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  FEATURE_LABELS,
  MONEY_FEATURES,
  usePlaceTypes,
  type FeatureKey,
  type PlaceFeatures,
} from '@/lib/place-types'

interface Props {
  placeType: string
  /** Only the switches that differ from the type. */
  overrides: Partial<PlaceFeatures>
  onChange: (next: { placeType: string; overrides: Partial<PlaceFeatures> }) => void
}

/**
 * Super admin: the kind of place (grouped select) and its feature switches. Each switch starts at
 * the type's value; "Reset to type defaults" clears this place's own switches.
 */
export function PlaceTypeFields({ placeType, overrides, onChange }: Props) {
  const { data } = usePlaceTypes()
  const types = data?.types ?? []
  const type = types.find((t) => t.key === placeType)
  const featureKeys = (data?.featureKeys ?? Object.keys(FEATURE_LABELS)) as FeatureKey[]
  const noMoney = type?.memberBilling === 'NONE'

  const valueOf = (k: FeatureKey) => {
    if (noMoney && MONEY_FEATURES.includes(k)) return false
    return overrides[k] ?? type?.features[k] ?? false
  }
  const setFeature = (k: FeatureKey, v: boolean) => {
    const next = { ...overrides }
    if (type && type.features[k] === v) delete next[k]
    else next[k] = v
    onChange({ placeType, overrides: next })
  }
  const hasOverrides = Object.keys(overrides).length > 0

  return (
    <div className="grid gap-3 rounded-lg border p-4">
      <div className="grid gap-2">
        <Label htmlFor="edit-place-type">Kind of place</Label>
        <Select
          value={placeType}
          // A new type: start from its defaults.
          onValueChange={(value) => onChange({ placeType: value, overrides: {} })}
        >
          <SelectTrigger id="edit-place-type">
            <SelectValue placeholder="Select a kind of place" />
          </SelectTrigger>
          <SelectContent className="max-h-80">
            {(data?.groups ?? []).map((g) => (
              <SelectGroup key={g.key}>
                <SelectLabel>{g.label}</SelectLabel>
                {types
                  .filter((t) => t.group === g.key)
                  .map((t) => (
                    <SelectItem key={t.key} value={t.key}>
                      {t.label}
                    </SelectItem>
                  ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
        {type && (
          <p className="text-xs text-muted-foreground">
            People are called {type.words.people}.{' '}
            {noMoney ? 'No money: nobody pays at the place and nobody expires.' : 'People pay for passes.'}
            {type.notAvailable.length > 0 && <> Not available yet: {type.notAvailable.join(', ')}.</>}
          </p>
        )}
      </div>

      <div className="grid gap-2">
        <div className="flex items-center justify-between">
          <Label>Features for this place</Label>
          {hasOverrides && (
            <button
              type="button"
              className="text-xs text-blue-600 underline hover:text-blue-800"
              onClick={() => onChange({ placeType, overrides: {} })}
            >
              Reset to type defaults
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {featureKeys.map((k) => {
            const locked = noMoney && MONEY_FEATURES.includes(k)
            const changed = k in overrides
            return (
              <label key={k} className={`flex items-center gap-2 text-sm ${locked ? 'opacity-50' : ''}`}>
                <Checkbox
                  checked={valueOf(k)}
                  disabled={locked || !type}
                  onCheckedChange={(v) => setFeature(k, v === true)}
                />
                <span>
                  {FEATURE_LABELS[k]}
                  {changed && <span className="ml-1 text-xs text-amber-600">(changed)</span>}
                  {locked && <span className="ml-1 text-xs">(no money at this kind of place)</span>}
                </span>
              </label>
            )
          })}
        </div>
      </div>
    </div>
  )
}
