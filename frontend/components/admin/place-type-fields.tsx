'use client'

import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { KindSelect } from '@/components/places/kind-select'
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
 * the type's value; "Back to the usual ones" clears this place's own switches.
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
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="edit-place-type">Kind of place</Label>
        {/* A new kind starts from its own features. */}
        <KindSelect id="edit-place-type" value={placeType} onChange={(key) => onChange({ placeType: key, overrides: {} })} />
        {type && type.notAvailable.length > 0 && (
          <p className="text-sm text-muted-foreground">Not available yet: {type.notAvailable.join(', ')}.</p>
        )}
      </div>

      <div className="grid gap-2">
        <div className="flex items-center justify-between">
          <Label>Features</Label>
          {hasOverrides && (
            <button
              type="button"
              className="min-h-9 text-sm font-semibold text-accent-foreground underline"
              onClick={() => onChange({ placeType, overrides: {} })}
            >
              Back to the usual ones
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
          {featureKeys.map((k) => {
            const locked = noMoney && MONEY_FEATURES.includes(k)
            const changed = k in overrides
            return (
              <label key={k} className={`flex min-h-11 items-center gap-3 ${locked ? 'opacity-50' : ''}`}>
                <Checkbox
                  checked={valueOf(k)}
                  disabled={locked || !type}
                  onCheckedChange={(v) => setFeature(k, v === true)}
                />
                <span>
                  {FEATURE_LABELS[k]}
                  {changed && <span className="text-sm text-muted-foreground"> (changed)</span>}
                  {locked && <span className="block text-sm">Nobody pays at this kind of place</span>}
                </span>
              </label>
            )
          })}
        </div>
      </div>
    </div>
  )
}
