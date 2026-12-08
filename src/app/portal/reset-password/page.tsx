import type { Metadata } from 'next'
import { PortalResetPassword } from '@/components/portal/PortalResetPassword'
import { appMetadata } from '@/lib/home-screen/apps'

// A staff page (Supabase recovery links): its home screen app is the admin's, not the contractor portal's.
export const metadata: Metadata = { title: 'Reset password', ...appMetadata('admin') }

export default function PortalResetPasswordPage() {
  return <PortalResetPassword />
}
