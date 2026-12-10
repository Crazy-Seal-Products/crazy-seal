import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getAdminSections, getPortalAdmin } from '@/lib/portal/admin/auth'
import { homeFor } from '@/lib/portal/admin/permissions'
import { PortalLogin } from '@/components/portal/PortalLogin'
import { ADD_PARAM, appMetadata } from '@/lib/home-screen/apps'

// The staff sign-in belongs to the admin's home screen app (CS Admin), not the contractor portal's.
export const metadata: Metadata = { title: 'Sign in', ...appMetadata('admin') }

// Crazy Seal staff sign in to the admin here (admins skip straight to it).
// Contractors are sent on to the Pro Hub sign-in, which opens their portal.
// With ?home-screen=1 (the code the admin shows a computer, scanned with a phone): an admin goes on
// with it to the first admin page their role opens (Overview would send a role without it on, and
// lose it), and the sign-in notes it so the steps show once they're in.
export default async function PortalLoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const wantsSteps = (await searchParams)[ADD_PARAM] === '1'
  if (await getPortalAdmin()) {
    // The first admin page their role opens: the Dashboard for everyone who has it.
    const home = homeFor(await getAdminSections())
    redirect(wantsSteps ? `${home}?${ADD_PARAM}=1` : home)
  }
  return <PortalLogin wantsSteps={wantsSteps} />
}
