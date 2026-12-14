import type { Metadata } from 'next'
import { loadAccountSummary } from '@/lib/contractor/account-summary'
import { getDashboard } from '@/lib/contractor/dashboard'
import { requireAccount } from '@/lib/contractor/guard'
import { loadPortalOrders } from '@/lib/contractor/orders'
import { getPortalView } from '@/lib/contractor/portal-view'
import { accessSummary, can, ROLE_INFO } from '@/lib/contractor/roles'
import { loadSimpleHome } from '@/lib/contractor/simple-home'
import { getPendingInvitation, getViewerState } from '@/lib/contractor/viewer'
import { SUPPORT_PHONE, SUPPORT_PHONE_TEL } from '@/lib/pro/config'
import { assistantOpen } from '@/lib/ai/config'
import { DashboardView, type MonthBar } from '@/components/contractor/dashboard/DashboardView'
import { InvitationBanner } from '@/components/contractor/dashboard/InvitationBanner'
import { SimpleHome } from '@/components/contractor/dashboard/SimpleHome'

export const metadata: Metadata = { title: 'Dashboard' }

/** The last 12 months of orders, oldest first, for the dashboard chart. */
function lastTwelveMonths(orders: { createdAt: string | null; total: number | null; cancelled: boolean }[]): MonthBar[] {
  const now = new Date()
  const months: (MonthBar & { key: string })[] = []
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    months.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: d.toLocaleDateString('en-US', { month: 'short' }), total: 0, count: 0 })
  }
  for (const o of orders) {
    if (!o.createdAt || o.cancelled) continue
    const d = new Date(o.createdAt)
    const m = months.find((x) => x.key === `${d.getFullYear()}-${d.getMonth()}`)
    if (!m) continue
    m.total += o.total ?? 0
    m.count += 1
  }
  return months.map(({ label, total, count }) => ({ label, total: Math.round(total), count }))
}

/**
 * The portal's home. In the simple portal (everyone's default): big buttons
 * for building a kit, quotes, orders, warranties and help (SimpleHome). With
 * View all: the dashboard, laid out like Thermo's dealer dashboard. On a
 * contractor's team: the company's numbers, projects, quotes and activity,
 * plus the person's own Pro Hub account (orders, warranties, rewards). For an
 * account on no team: everything Pro Hub's home showed, in the same design.
 */
export default async function PortalDashboardPage() {
  const { account, viewer } = await requireAccount('dashboard.view')
  const showOrders = !viewer || can(viewer, 'orders.view')
  const view = await getPortalView(account, viewer?.contractor.id ?? null)

  if (view === 'simple') {
    const [data, invitation, state] = await Promise.all([loadSimpleHome(account.user, viewer), viewer ? Promise.resolve(null) : getPendingInvitation(), getViewerState()])
    return (
      <SimpleHome
        firstName={account.firstName}
        companyName={viewer ? viewer.contractorName : account.user.business_name?.trim() || 'Crazy Seal Pro'}
        data={data}
        can={{
          buildKit: Boolean(viewer && can(viewer, 'quotes.create')),
          quotes: Boolean(viewer && can(viewer, 'quotes.view')),
          orders: showOrders,
          warranties: !viewer || can(viewer, 'warranties.view'),
          fileWarranty: !viewer || can(viewer, 'warranties.edit'),
          training: !viewer || can(viewer, 'training.view'),
        }}
        teamMember={viewer?.role === 'member'}
        accessOff={state.status === 'personal' && state.disabled}
        supportPhone={SUPPORT_PHONE}
        supportTel={SUPPORT_PHONE_TEL}
        // Until wave1/3's corner Curtis merges in, he is the support agent's switch. At that merge this must follow
        // his own status instead (curtisFor(...).status.available, src/lib/agent/dealer/status.ts), or Home would
        // offer the team only while he answers in the corner.
        curtisOn={assistantOpen('dealer')}
      >
        {invitation && (
          <InvitationBanner
            contractorName={invitation.contractorName}
            roleLabel={ROLE_INFO[invitation.role].label}
            accessSummary={invitation.access ? accessSummary(invitation.access) : null}
          />
        )}
      </SimpleHome>
    )
  }

  const [summary, company, orders, invitation] = await Promise.all([
    loadAccountSummary(account.user),
    viewer ? getDashboard(viewer) : Promise.resolve(null),
    showOrders ? loadPortalOrders(account.user, viewer?.contractor ?? null).catch(() => null) : Promise.resolve(null),
    viewer ? Promise.resolve(null) : getPendingInvitation(),
  ])

  const place = viewer ? [viewer.contractor.city, viewer.contractor.state].filter(Boolean).join(', ') : ''
  const kicker = viewer ? `${place ? `${place} · ` : ''}Crazy Seal contractor` : 'Crazy Seal Pro'
  const tagline = viewer?.contractor.tagline?.trim() || (viewer ? 'Your Crazy Seal business, all in one place.' : 'Your Crazy Seal orders, warranties and rewards in one place.')

  return (
    <div className="space-y-6">
      {invitation && (
        <InvitationBanner
          contractorName={invitation.contractorName}
          roleLabel={ROLE_INFO[invitation.role].label}
          accessSummary={invitation.access ? accessSummary(invitation.access) : null}
        />
      )}
      <DashboardView
        firstName={account.firstName}
        kicker={kicker}
        tagline={tagline}
        roleLabel={viewer ? ROLE_INFO[viewer.role].label : 'Pro account'}
        roleSummary={viewer ? ROLE_INFO[viewer.role].summary : 'Your orders, warranties and rewards with Crazy Seal.'}
        company={company}
        account={summary}
        months={orders ? lastTwelveMonths(orders.orders) : null}
        can={{
          newQuote: Boolean(viewer && can(viewer, 'quotes.create')),
          newProject: Boolean(viewer && can(viewer, 'projects.edit')),
          projects: Boolean(viewer && can(viewer, 'projects.view')),
          activity: Boolean(viewer && can(viewer, 'activity.view')),
          training: !viewer || can(viewer, 'training.view'),
          warranties: !viewer || can(viewer, 'warranties.view'),
          fileWarranty: !viewer || can(viewer, 'warranties.edit'),
          orders: showOrders,
        }}
      />
    </div>
  )
}
