import { APP_NAME, APP_WORDMARK_DARK, APP_WORDMARK_LIGHT } from '@/lib/branding'

export function Logo({ className = 'h-10' }: { className?: string }) {
  return (
    <>
      <img src={APP_WORDMARK_LIGHT} alt={APP_NAME} className={`${className} w-auto dark:hidden`} />
      <img src={APP_WORDMARK_DARK} alt={APP_NAME} className={`${className} hidden w-auto dark:block`} />
    </>
  )
}

/** One box in the middle of the screen: the small pages around signing in, and the first-time steps. */
export function AuthCard({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-md space-y-6 py-6">
        <div className="flex justify-center">
          <Logo />
        </div>
        <div className="space-y-4 rounded-xl border bg-card p-5 sm:p-6">
          <h1 className="text-xl font-bold">{title}</h1>
          {children}
        </div>
      </div>
    </main>
  )
}
