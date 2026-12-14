import type { Metadata } from 'next'
import { requireAccount } from '@/lib/contractor/guard'
import { listCheckoutQuotes, loadPortalOrders, projectOptionsFor, withShipments, withVisibleProjects } from '@/lib/contractor/orders'
import { can } from '@/lib/contractor/roles'
import { loadPortalWarranties, registrationForOrder } from '@/lib/contractor/warranties'
import { OrdersView } from '@/components/contractor/orders/OrdersView'

export const metadata: Metadata = { title: 'Orders' }

/**
 * Orders: the contractor's Shopify orders and the signed-in account's own (as
 * the Pro Hub showed them, with Reorder), each with its warranty and its
 * boxes' tracking, plus quotes waiting at checkout.
 */
export default async function OrdersPage() {
  // viewer is null for an account on no contractor's team: just their own orders, as Pro Hub had.
  const { account, viewer } = await requireAccount('orders.view')
  const user = account.user
  const contractor = viewer?.contractor ?? null
  // Linking an order to a job is work on the job: it takes Jobs too, and only jobs this person can open.
  const canLink = Boolean(viewer && can(viewer, 'projects.view') && (can(viewer, 'orders.create') || can(viewer, 'projects.edit')))
  const [{ orders: allOrders, shopifyError }, allQuotes, visibleProjects] = await Promise.all([
    loadPortalOrders(user, contractor),
    // Quotes at checkout open on their own page, so only the ones this person may open (My quotes' rule).
    contractor && viewer ? listCheckoutQuotes(contractor.id, { createdBy: can(viewer, 'sales.view_all') ? null : viewer.proUserId }) : Promise.resolve([]),
    viewer ? projectOptionsFor(viewer) : Promise.resolve([]),
  ])
  // An order (or a quote at checkout) names only the jobs this person can open.
  const orders = viewer ? withVisibleProjects(allOrders, visibleProjects) : allOrders
  const seen = new Set(visibleProjects.map((p) => p.id))
  const quotes = viewer ? allQuotes.map((q) => (q.project && !seen.has(q.project.id) ? { ...q, project: null } : q)) : allQuotes
  const projects = canLink ? visibleProjects : []
  const [{ registrations }, tracked] = await Promise.all([
    loadPortalWarranties(user, contractor, { orders, canAddInfo: !viewer || can(viewer, 'warranties.edit') }),
    withShipments(orders).catch((err) => {
      console.error('[portal-orders] tracking', err)
      return orders.map((o) => ({ ...o, tracking: null }))
    }),
  ])

  return (
    <OrdersView
      orders={tracked.map((o) => {
        const reg = registrationForOrder(o.name, registrations)
        // Under the warranty review a registered order has no certificate yet: it shows where it stands.
        return {
          ...o,
          hasWarranty: Boolean(reg),
          certificateUrl: reg?.certificateUrl ?? null,
          moreInfoUrl: reg?.moreInfoUrl ?? null,
          warrantyNotApproved: !reg?.certificateUrl && reg?.status === 'not_approved',
        }
      })}
      quotes={quotes}
      projects={projects}
      canLink={canLink}
      canRegister={!viewer || can(viewer, 'warranties.edit')}
      shopifyError={shopifyError}
    />
  )
}
