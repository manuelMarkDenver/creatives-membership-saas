import type { Metadata } from 'next'

/** Whoever has the address can open the page, so it is kept out of search and off other sites' logs. */
export const metadata: Metadata = {
  title: 'Pay Tap1k',
  description: 'Pay a Tap1k invoice',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

export default function PayLayout({ children }: { children: React.ReactNode }) {
  return children
}
