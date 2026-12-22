import type { Metadata } from 'next'

/** Whoever has the address can open the page, so it is kept out of search and off other sites' logs. */
export const metadata: Metadata = {
  title: 'Ask for leave',
  description: 'Ask for leave at your workplace',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

export default function LeaveLayout({ children }: { children: React.ReactNode }) {
  return children
}
