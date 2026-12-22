'use client'

import { Label } from '@/components/ui/label'
import { SearchableDropdown } from '@/components/ui/searchable-dropdown'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useBranchesByTenant } from '@/lib/hooks/use-branches'
import { useTenants } from '@/lib/hooks/use-tenants'
import { useTenantContext } from '@/lib/providers/tenant-context'
import type { Branch, Tenant } from '@/types'

/** The place picked in the menu, for pages that work on one place. */
export function usePickedPlace() {
  const { currentTenant } = useTenantContext()
  const { data, isLoading, isError } = useBranchesByTenant(currentTenant?.id ?? '')
  return {
    place: currentTenant,
    branches: (currentTenant ? data ?? [] : []) as Branch[],
    isLoading: !!currentTenant && isLoading,
    isError: !!currentTenant && isError,
  }
}

/** Same choice as the one in the menu. */
export function PlacePicker() {
  const { currentTenant, setCurrentTenant } = useTenantContext()
  const { data, isLoading } = useTenants()
  const places = (data ?? []) as Tenant[]
  return (
    <div className="space-y-1.5">
      <Label>Place</Label>
      <SearchableDropdown
        value={currentTenant?.id ?? ''}
        onValueChange={(id) => setCurrentTenant(places.find((p) => p.id === id) ?? null)}
        items={places.map((p) => ({ value: p.id, label: p.name, description: p.placeConfig?.label }))}
        placeholder={isLoading ? 'Loading...' : 'Pick a place'}
        disabled={isLoading}
        searchPlaceholder="Search places"
        emptyText="No place matches."
      />
    </div>
  )
}

export function BranchPicker(props: { id: string; branches: Branch[]; value: string; onChange: (id: string) => void }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={props.id}>Branch</Label>
      <Select value={props.value} onValueChange={props.onChange} disabled={props.branches.length === 0}>
        <SelectTrigger id={props.id} className="w-full">
          <SelectValue placeholder="Pick a branch" />
        </SelectTrigger>
        <SelectContent>
          {props.branches.map((b) => (
            <SelectItem key={b.id} value={b.id}>
              {b.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
