import type { Metadata } from 'next'
import { loadAccountSummary } from '@/lib/contractor/account-summary'
import { getDashboard } from '@/lib/contractor/dashboard'
import { requireAccount } from '@/lib/contractor/guard'
import { loadPortalOrders } from '@/lib/contractor/orders'
import { getPortalView } from '@/lib/contractor/portal-view'
import { accessSummary, can, ROLE_INFO } from '@/lib/contractor/roles'
import { loadSimpleHome } from '@/lib/contractor/simple-home'
import { getPendingInvitation, getViewerState } from '@/lib/contractor/viewer'
import { DashboardView, type MonthBar } from '@/components/contractor/dashboard/DashboardView'
import { InvitationBanner } from '@/components/contractor/dashboard/InvitationBanner'
import { SimpleHome } from '@/components/contractor/dashboard/SimpleHome'
import { curtisFor } from '@/lib/agent/dealer/status'
import { OnboardingCard } from '@/components/contractor/onboarding/OnboardingCard'
import { loadOnboardingView } from '@/lib/onboarding/view'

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

/** Getting started's card (wave2/10): on a contractor's team, until the company is Qualified. Never blocks the page. */
function loadOnboarding(viewer: Awaited<ReturnType<typeof requireAccount>>['viewer']) {
  if (!viewer) return Promise.resolve(null)
  return loadOnboardingView(viewer).catch((err) => {
    console.error('[portal] onboarding', err)
    return null
  })
}

/**
 * The portal's home. In the simple portal (everyone's default): big buttons
 * for building a kit, quotes, orders, warranties and help (SimpleHome). With
 * View all: the dashboard, laid out like Thermo's dealer dashboard. On a
 * contractor's team: the company's numbers, projects, quotes and activity,
 * plus the person's own Pro Hub account (orders, warranties, rewards), with
 * getting started's next step on top until the company is Qualified (then a
 * Qualified badge). For an account on no team: everything Pro Hub's home
 * showed, in the same design.
 */
export default async function PortalDashboardPage() {
  const { account, viewer } = await requireAccount('dashboard.view')
  const showOrders = !viewer || can(viewer, 'orders.view')
  const view = await getPortalView(account, viewer?.contractor.id ?? null)

  if (view === 'simple') {
    const [data, invitation, state, onboarding] = await Promise.all([
      loadSimpleHome(account.user, viewer),
      viewer ? Promise.resolve(null) : getPendingInvitation(),
      getViewerState(),
      loadOnboarding(viewer),
    ])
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
        // The corner Curtis's own switch (src/lib/agent/dealer/status.ts): the same one his panel follows.
        curtisOn={(await curtisFor(account)).status.available}
      >
        {invitation && (
          <InvitationBanner
            contractorName={invitation.contractorName}
            roleLabel={ROLE_INFO[invitation.role].label}
            accessSummary={invitation.access ? accessSummary(invitation.access) : null}
          />
        )}
        {onboarding && <OnboardingCard view={onboarding} />}
      </SimpleHome>
    )
  }

  const [summary, company, orders, invitation, onboarding] = await Promise.all([
    loadAccountSummary(account.user),
    viewer ? getDashboard(viewer) : Promise.resolve(null),
    showOrders ? loadPortalOrders(account.user, viewer?.contractor ?? null).catch(() => null) : Promise.resolve(null),
    viewer ? Promise.resolve(null) : getPendingInvitation(),
    loadOnboarding(viewer),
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
      {onboarding && <OnboardingCard view={onboarding} />}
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
