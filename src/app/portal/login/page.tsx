import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getPortalAdmin } from '@/lib/portal/admin/auth'
import { PortalLogin } from '@/components/portal/PortalLogin'
import { ADD_PARAM, appMetadata } from '@/lib/home-screen/apps'

// The staff sign-in belongs to the admin's home screen app (CS Admin), not the contractor portal's.
export const metadata: Metadata = { title: 'Sign in', ...appMetadata('admin') }

// Crazy Seal staff sign in to the admin here (admins skip straight to it).
// Contractors are sent on to the Pro Hub sign-in, which opens their portal.
// With ?home-screen=1 (the code the admin shows a computer, scanned with a phone): an admin goes on
// to the admin with it, and the sign-in notes it so the steps show once they're in.
export default async function PortalLoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const wantsSteps = (await searchParams)[ADD_PARAM] === '1'
  if (await getPortalAdmin()) redirect(wantsSteps ? `/portal/admin/?${ADD_PARAM}=1` : '/portal/admin/')
  return <PortalLogin wantsSteps={wantsSteps} />
}
