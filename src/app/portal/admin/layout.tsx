import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { after } from 'next/server'
import { getAdminSections, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getActivity, type Activity } from '@/lib/portal/admin/activity'
import { deliverDue } from '@/lib/outbox'
import { refreshIfStale } from '@/lib/portal/admin/refresh'
import type { AdminSection } from '@/lib/portal/admin/sections'
import { countNewTickets } from '@/lib/support/admin'
import { countWaitingReviews } from '@/lib/portal/admin/warranty'
import { AdminShell } from '@/components/portal/admin/AdminShell'
import { NAV_COOKIE, RAIL_COOKIE, THEME_COOKIE } from '@/components/portal/admin/prefs'
import { appMetadata } from '@/lib/home-screen/apps'

export const metadata: Metadata = {
  title: { default: 'Admin', template: '%s | Crazy Seal Admin' },
  // Staff put the admin on their home screen as its own app (CS Admin), not the contractor portal.
  ...appMetadata('admin'),
}

/** The activity rail only carries what the admin's role can open. */
function visibleActivity(activity: Activity, sections: AdminSection[]): Activity {
  const orders = sections.includes('orders')
  const applications = sections.includes('applications')
  return {
    ...activity,
    toShip: orders ? activity.toShip : { count: 0, oldest: null },
    latest: orders ? activity.latest : [],
    applications: applications ? activity.applications : { count: 0, latest: [] },
  }
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await requirePortalAdmin()
  const [sections, activity, jar] = await Promise.all([getAdminSections(), getActivity(), cookies()])
  const shown = visibleActivity(activity, sections)
  const [newTickets, warrantiesToReview] = await Promise.all([
    sections.includes('support') ? countNewTickets() : 0,
    // Warranty registrations waiting for a reviewer (migration 060's review; 0 before it).
    sections.includes('warranties') ? countWaitingReviews() : 0,
  ])

  // Top up the Shopify copy after the response is sent (skips if fresh).
  after(() => refreshIfStale().catch((err) => console.error('[portal/admin] refresh', err)))
  // And deliver a few emails or CRM pushes that are due for another try (src/lib/outbox), so
  // retries move along while staff work, not only when the cron runs.
  after(() => deliverDue({ limit: 10 }).then(() => undefined))

  return (
    <AdminShell
      admin={admin}
      sections={sections}
      badges={{ openOrders: shown.toShip.count, newApplications: shown.applications.count, newTickets, warrantiesToReview }}
      sync={{ lastSyncedAt: shown.sync.lastSyncedAt, error: shown.sync.error }}
      activity={shown}
      railOpen={jar.get(RAIL_COOKIE)?.value !== '0'}
      // null until this browser picks: icons from 1024 to 1279px wide, the full sidebar above.
      navCollapsed={jar.has(NAV_COOKIE) ? jar.get(NAV_COOKIE)?.value === '1' : null}
      // Light unless this browser picked dark.
      theme={jar.get(THEME_COOKIE)?.value === 'dark' ? 'dark' : 'light'}
    >
      {children}
    </AdminShell>
  )
}
