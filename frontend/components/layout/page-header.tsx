import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'

/** Title of a page: an optional way back, one line about it, and at most one main button. */
export function PageHeader(props: {
  title: string
  about?: string
  back?: { name: string; href: string }
  action?: React.ReactNode
}) {
  return (
    <div>
      {props.back && (
        <Link
          href={props.back.href}
          className="-ml-1 mb-1 inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="h-4 w-4" />
          {props.back.name}
        </Link>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">{props.title}</h1>
          {props.about && <p className="mt-1 text-muted-foreground">{props.about}</p>}
        </div>
        {props.action}
      </div>
    </div>
  )
}
