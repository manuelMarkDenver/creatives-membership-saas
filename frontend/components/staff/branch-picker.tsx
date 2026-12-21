'use client'

import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'

export interface BranchOption {
  id: string
  name: string
  address?: string
  isMainBranch?: boolean
}

/** The server sends branches as a plain list, or inside { branches }. */
export function branchList(data: unknown): BranchOption[] {
  if (Array.isArray(data)) return data
  return (data as { branches?: BranchOption[] } | undefined)?.branches ?? []
}

export function BranchPicker(props: {
  branches: BranchOption[]
  picked: string[]
  onChange: (ids: string[]) => void
  /** Branches that can't be unticked. */
  locked?: string[]
}) {
  return (
    <ul className="max-h-60 divide-y overflow-y-auto rounded-lg border">
      {props.branches.map((branch) => (
        <li key={branch.id}>
          <Label
            htmlFor={`branch-${branch.id}`}
            className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 font-normal"
          >
            <Checkbox
              id={`branch-${branch.id}`}
              disabled={props.locked?.includes(branch.id)}
              checked={props.picked.includes(branch.id)}
              onCheckedChange={(on) =>
                props.onChange(on ? [...props.picked, branch.id] : props.picked.filter((id) => id !== branch.id))
              }
            />
            <span className="min-w-0">
              <span className="block font-semibold">{branch.name}</span>
              {branch.address && <span className="block text-sm text-muted-foreground">{branch.address}</span>}
            </span>
          </Label>
        </li>
      ))}
    </ul>
  )
}
