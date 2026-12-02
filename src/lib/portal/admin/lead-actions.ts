'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import type { ActionResult } from '@/components/portal/admin/controls'
import { getAdminSections, requirePortalAdmin } from './auth'
import { clearAdminCache } from './cache'
import { LEAD_STATUSES } from './leads'

/**
 * Sets a lead's status. Used on Leads and on Applications (dealer inquiries
 * are leads of type 'business'). Someone whose role has Applications but not
 * Leads can only change an application: the write itself is limited to
 * business leads for them, so knowing another lead's id is not enough.
 */
export async function setLeadStatus(id: string, status: string): Promise<ActionResult> {
  await requirePortalAdmin(['leads', 'applications'])
  if (!LEAD_STATUSES.some((s) => s.key === status)) return { ok: false, error: 'Unknown status' }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id))) return { ok: false, error: 'Not found' }
  let update = createAdminClient().from('leads').update({ status }).eq('id', id)
  if (!(await getAdminSections()).includes('leads')) update = update.eq('lead_type', 'business')
  const { data, error } = await update.select('id')
  if (error) return { ok: false, error: 'Could not save' }
  if (!data?.length) return { ok: false, error: 'That lead isn’t one you can change.' }
  // The "new applications" badge counts business leads with status new.
  clearAdminCache()
  revalidatePath('/portal/admin', 'layout')
  return { ok: true }
}
