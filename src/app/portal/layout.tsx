import type { Metadata } from 'next'
import { appMetadata } from '@/lib/home-screen/apps'

export const metadata: Metadata = {
  title: { default: 'Pro Portal', template: '%s | Crazy Seal Pro Portal' },
  robots: { index: false, follow: false },
  // The portal's web app manifest and home screen icon (the admin's layout puts its own in their place).
  ...appMetadata('portal'),
}

export default function PortalRootLayout({ children }: { children: React.ReactNode }) {
  return children
}
