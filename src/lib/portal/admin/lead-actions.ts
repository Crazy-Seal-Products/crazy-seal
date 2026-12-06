'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import type { ActionResult } from '@/components/portal/admin/controls'
import { adminCan, requirePortalAdmin } from './auth'
import { clearAdminCache } from './cache'
import { LEAD_STATUSES } from './leads'

/**
 * Sets a lead's status. The Leads page lists every lead (dealer applications
 * too); Applications lists only dealer applications (lead_type business). So
 * someone with Applications but not Leads can change only applications.
 */
export async function setLeadStatus(id: string, status: string): Promise<ActionResult> {
  await requirePortalAdmin(['leads', 'applications'])
  if (!LEAD_STATUSES.some((s) => s.key === status)) return { ok: false, error: 'Unknown status' }
  const db = createAdminClient()
  let update = db.from('leads').update({ status }).eq('id', id)
  if (!(await adminCan('leads'))) update = update.eq('lead_type', 'business')
  const { data, error } = await update.select('id')
  if (error) return { ok: false, error: 'Could not save' }
  if (!data?.length) return { ok: false, error: 'That isn’t a dealer application.' }
  // The "new applications" badge counts business leads with status new.
  clearAdminCache()
  revalidatePath('/portal/admin', 'layout')
  return { ok: true }
}
