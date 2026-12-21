import { Badge } from '@/components/ui/badge'
import type { BillingListRow } from '@/lib/api/billing'
import { formatDay, pesos } from '@/lib/utils/billing-format'

/** One place's billing in a few words, for super admin lists. */
export function BillingPill({ row }: { row?: BillingListRow }) {
  if (!row) return <span className="text-xs text-muted-foreground">-</span>
  if (row.complimentary) return <Badge variant="secondary">Free</Badge>
  const over = row.state === 'grace' || row.state === 'ended'
  const label = over ? 'Ended' : row.onTrial ? 'Trial until' : 'Paid until'
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant={over ? 'destructive' : 'outline'} className="whitespace-nowrap">
        {label} {formatDay(row.lastDay)}
      </Badge>
      {row.unpaid !== null && (
        <Badge variant="secondary" className="whitespace-nowrap">
          {pesos(row.unpaid)} to pay
        </Badge>
      )}
    </div>
  )
}
