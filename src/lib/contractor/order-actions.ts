'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { logActivity } from './activity'
import { portalAction, type GuardResult, type PortalResult } from './guard'
import { contractorOwnsOrder } from './orders'
import { can, seesRecord } from './roles'

/**
 * Orders page writes: link one of the contractor's Shopify orders to one of
 * their projects (contractor_project_orders, linked_by = the person's email).
 * Needs orders.create or projects.edit, and access that sees both orders and
 * jobs; the project must be one this person can open.
 */

async function linker(): Promise<GuardResult> {
  const viaOrders = await portalAction('orders.create')
  const g = viaOrders.ok ? viaOrders : await portalAction('projects.edit')
  if (!g.ok) return viaOrders
  if (!can(g.viewer, 'orders.view')) return { ok: false, error: 'You don’t have access to orders. Ask your company’s owner or admin.' }
  if (!can(g.viewer, 'projects.view')) return { ok: false, error: 'You don’t have access to jobs. Ask your company’s owner or admin.' }
  return g
}

export async function linkOrderToProject(shopifyOrderId: string, projectId: string): Promise<PortalResult> {
  const g = await linker()
  if (!g.ok) return g
  const viewer = g.viewer
  if (!/^[0-9a-f-]{36}$/i.test(String(projectId ?? ''))) return { ok: false, error: 'Pick a project.' }

  const db = createAdminClient()
  const [{ data: project }, order] = await Promise.all([
    db
      .from('contractor_projects')
      .select('id, name, assigned_to, created_by, ops_lead_id')
      .eq('id', projectId)
      .eq('contractor_id', viewer.contractor.id)
      .maybeSingle<{ id: string; name: string; assigned_to: string | null; created_by: string | null; ops_lead_id: string | null }>(),
    contractorOwnsOrder(viewer.contractor, String(shopifyOrderId ?? '')),
  ])
  if (!project || !seesRecord(viewer, [project.assigned_to, project.created_by, project.ops_lead_id])) return { ok: false, error: 'That project isn’t one of yours. Refresh the page.' }
  if (!order) return { ok: false, error: 'That order isn’t one of your company’s.' }

  const { data: inserted, error } = await db
    .from('contractor_project_orders')
    .upsert({ project_id: project.id, shopify_order_id: shopifyOrderId, linked_by: viewer.email || viewer.name }, { onConflict: 'project_id,shopify_order_id', ignoreDuplicates: true })
    .select('project_id')
  if (error) {
    console.error('[contractor-orders] link', error.message)
    return { ok: false, error: 'Could not link the order. Try again.' }
  }
  if (!inserted?.length) return { ok: true, message: `${order.name} is already on ${project.name}` }

  await logActivity(viewer, {
    entity: 'projects',
    entityId: project.id,
    action: 'update',
    summary: `${viewer.firstName} linked order ${order.name} to ${project.name}`,
  })
  revalidatePath('/portal/orders/')
  revalidatePath(`/portal/projects/${project.id}/`)
  return { ok: true, message: `Linked ${order.name} to ${project.name}` }
}
