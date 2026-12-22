export function apiError(error: unknown, fallback: string): string {
  const message = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message
  return Array.isArray(message) ? message.join(', ') : message || fallback
}

export function Section(props: { title?: string; about: string; children: React.ReactNode }) {
  return (
    <section>
      {props.title && <h2 className="font-semibold">{props.title}</h2>}
      <p className="mb-3 text-sm text-muted-foreground">{props.about}</p>
      {props.children}
    </section>
  )
}
