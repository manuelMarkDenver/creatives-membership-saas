import type { Metadata } from 'next'
import { Geist, Geist_Mono } from 'next/font/google'
import './globals.css'
import { APP_LOGO, APP_NAME } from '@/lib/branding'
import ReactQueryProvider from '@/lib/providers/react-query'
import { TenantProvider } from '@/lib/providers/tenant-context'
import { ThemeProvider } from '@/lib/providers/theme-provider'
import 'react-toastify/dist/ReactToastify.css'
import { ClientToastContainer } from '@/components/ui/toast-container'
import { GlobalErrorHandler } from '@/components/global-error-handler'

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
})

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
})

export const metadata: Metadata = {
  title: `${APP_NAME} - Tap-card access and memberships`,
  description: 'One tap at the door: card access, renewals and payments for gyms, studios, study hubs and any place that charges for access.',
  icons: {
    icon: [{ url: '/favicon.ico', sizes: 'any' }, { url: APP_LOGO, type: 'image/png' }],
    shortcut: '/favicon.ico',
    apple: '/apple-touch-icon.png',
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
        suppressHydrationWarning
      >
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <ReactQueryProvider>
            <GlobalErrorHandler>
              <TenantProvider>
                {children}
                <ClientToastContainer />
              </TenantProvider>
            </GlobalErrorHandler>
          </ReactQueryProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
