import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { after } from 'next/server'
import { getAdminSections, getStaffView, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getActivity, getActivityLeads, type Activity } from '@/lib/portal/admin/activity'
import { countLeadNotices } from '@/lib/portal/admin/leads'
import { getMyStaffId } from '@/lib/portal/admin/lead-owners'
import { deliverDue } from '@/lib/outbox'
import { refreshIfStale } from '@/lib/portal/admin/refresh'
import { roleLabel, type AdminSection } from '@/lib/portal/admin/sections'
import { hasEndedStaffView } from '@/lib/portal/admin/staff-view'
import { countNewTickets } from '@/lib/support/admin'
import { countMyUnread } from '@/lib/support/staff'
import { LIVE_NAME, liveSettings } from '@/lib/agent/live/config'
import { isConfigured } from '@/lib/ai/config'
import { curtisStatus } from '@/lib/agent/limits'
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
  const [sections, activity, jar, view, ended] = await Promise.all([getAdminSections(), getActivity(), cookies(), getStaffView(), hasEndedStaffView()])
  const shown = visibleActivity(activity, sections)
  const mine = admin.role === 'sales_rep'
  const myStaffId = mine && sections.includes('leads') ? await getMyStaffId().catch(() => null) : null
  const [newTickets, myTickets, curtis, myLeads, leads, warrantiesToReview] = await Promise.all([
    sections.includes('support') ? countNewTickets() : 0,
    countMyUnread(admin.email),
    curtisStatus(),
    myStaffId ? countLeadNotices(myStaffId) : 0,
    sections.includes('leads') ? getActivityLeads(mine, myStaffId) : undefined,
    // Warranty registrations waiting for a reviewer (To review and Resubmitted).
    sections.includes('warranties') ? countWaitingReviews() : 0,
  ])

  // Top up the Shopify copy after the response is sent (skips if fresh).
  after(() => refreshIfStale().catch((err) => console.error('[portal/admin] refresh', err)))
  // And deliver a few emails or CRM pushes that are due for another try (src/lib/outbox), so
  // retries move along while staff work, not only when the cron runs.
  after(() => deliverDue({ limit: 10 }).then(() => undefined))

  return (
    <AdminShell
      key={JSON.stringify([admin.email, admin.role, sections, view?.admin.email])}
      admin={admin}
      liveUnavailable={!curtis.available
        ? `${LIVE_NAME} is switched off for now. You can still file a support ticket here.`
        : !isConfigured(liveSettings().model)
          ? `${LIVE_NAME} can’t answer right now. You can still file a support ticket here.`
          : null}
      sections={sections}
      badges={{ openOrders: shown.toShip.count, newApplications: shown.applications.count, newTickets, myTickets, myLeads, warrantiesToReview }}
      sync={{ lastSyncedAt: shown.sync.lastSyncedAt, error: shown.sync.error }}
      activity={{ ...shown, leads }}
      railOpen={jar.get(RAIL_COOKIE)?.value !== '0'}
      // null until this browser picks: icons from 1024 to 1279px wide, the full sidebar above.
      navCollapsed={jar.has(NAV_COOKIE) ? jar.get(NAV_COOKIE)?.value === '1' : null}
      // Light unless this browser picked dark.
      theme={jar.get(THEME_COOKIE)?.value === 'dark' ? 'dark' : 'light'}
      curtis={{ available: curtis.available, message: curtis.message }}
      // A Developer looking at the admin as a staff member (Users & roles → View as), or a view
      // that has ended but still sits in this browser (src/proxy.ts refuses API changes until cleared).
      viewing={view ? { name: view.admin.name, role: roleLabel(view.admin.role) } : ended ? { ended: true } : null}
    >
      {children}
    </AdminShell>
  )
}
