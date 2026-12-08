import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getPortalAdmin } from '@/lib/portal/admin/auth'
import { PortalLogin } from '@/components/portal/PortalLogin'
import { appMetadata } from '@/lib/home-screen/apps'

// The staff sign-in belongs to the admin's home screen app (CS Admin), not the contractor portal's.
export const metadata: Metadata = { title: 'Sign in', ...appMetadata('admin') }

// Crazy Seal staff sign in to the admin here (admins skip straight to it).
// Contractors are sent on to the Pro Hub sign-in, which opens their portal.
export default async function PortalLoginPage() {
  if (await getPortalAdmin()) redirect('/portal/admin/')
  return <PortalLogin />
}
