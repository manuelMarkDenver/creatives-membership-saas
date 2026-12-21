import { Button } from '@/components/ui/button'

/** "1 to 25 of 60" with Back and Next. Shows nothing when everything fits on one page. */
export function Pager(props: { page: number; pageSize: number; total: number; onChange: (page: number) => void }) {
  const { page, pageSize, total, onChange } = props
  if (total <= pageSize && page === 1) return null
  const last = Math.min(page * pageSize, total)
  return (
    <div className="flex items-center justify-between gap-3">
      <Button variant="outline" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        Back
      </Button>
      <p className="text-sm text-muted-foreground">
        {(page - 1) * pageSize + 1} to {last} of {total}
      </p>
      <Button variant="outline" disabled={last >= total} onClick={() => onChange(page + 1)}>
        Next
      </Button>
    </div>
  )
}
