import type { Metadata, Viewport } from 'next'
import { Geist, Geist_Mono } from 'next/font/google'
import { Analytics } from '@vercel/analytics/next'
import { ServiceWorkerRegistration } from '@/components/pwa/service-worker-registration'
import { RealtimeProvider } from '@/components/providers/realtime-provider'
import { AppProblemNotice } from '@/components/mobile/app-problem-notice'
import { GuardianDock } from '@/components/guardians/guardian-dock'
import { GuardianCameo } from '@/components/guardians/guardian-cameo'
import './globals.css'

const _geist = Geist({ subsets: ["latin"] })
const _geistMono = Geist_Mono({ subsets: ["latin"] })

export const metadata: Metadata = {
  // Google Search Console ownership of majhevents.com (needed to verify the Google Play developer account)
  verification: { google: 'd1fdVpVx84CZjCFnoF4CDcts_HuNqS2Qkx88Kw2CpQc' },
  title: {
    default: 'MAJH EVENTS | Esports, Entertainment & Events',
    template: '%s | MAJH EVENTS',
  },
  description: 'The ultimate esports and entertainment ecosystem. Gaming tournaments, bar & cafe, mobile events, equipment rentals - all in one platform.',
  generator: 'v0.app',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'MAJH EVENTS',
  },
  formatDetection: {
    telephone: true,
    date: true,
    email: true,
    address: true,
  },
  icons: {
    icon: [
      { url: '/icon-light-32x32.png', media: '(prefers-color-scheme: light)' },
      { url: '/icon-dark-32x32.png', media: '(prefers-color-scheme: dark)' },
      { url: '/icon.svg', type: 'image/svg+xml' },
    ],
    apple: [
      { url: '/icons/icon-192x192.png', sizes: '192x192' },
      { url: '/icons/icon-512x512.png', sizes: '512x512' },
    ],
  },
}

export const viewport: Viewport = {
  themeColor: '#1a0e2e',
  userScalable: true,
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en">
      <head>
        <link rel="serviceworker" href="/sw.js" />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              if ('serviceWorker' in navigator) {
                window.addEventListener('load', function() {
                  navigator.serviceWorker.register('/sw.js');
                });
              }
            `,
          }}
        />
      </head>
      <body className="font-sans antialiased">
        <RealtimeProvider>
          {children}
        </RealtimeProvider>
        <ServiceWorkerRegistration />
        <AppProblemNotice />
        <GuardianCameo />
        <GuardianDock />
        <Analytics />
      </body>
    </html>
  )
}
