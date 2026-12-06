'use server'

import { revalidatePath } from 'next/cache'
import type { ActionResult } from '@/components/portal/admin/controls'
import { deliverDue, dismiss, queue, requeue } from '@/lib/outbox'
import { createAdminClient } from '@/lib/supabase/admin'
import { LEAD_COLUMNS_FOR_ZOHO, zohoLeadFromRow, type LeadRowForZoho } from '@/lib/zoho/lead'
import { logAccess } from './access-log'
import { requirePortalAdmin } from './auth'
import { clearAdminCache } from './cache'

/**
 * What staff can do about deliveries that didn't go (the admin's Deliveries
 * page, and "Send to Zoho" on a lead): try one again, try them all again,
 * dismiss one that needs no further try, and send a lead to Zoho CRM. Each
 * checks the signed-in admin's role and is written to the access log.
 */

const PATH = '/portal/admin/deliveries/'

function refresh() {
  clearAdminCache()
  revalidatePath(PATH)
  revalidatePath('/portal/admin/leads', 'layout')
}

const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)

/** Puts one failed or waiting delivery back in the queue and tries it now. */
export async function retryDelivery(id: string): Promise<ActionResult> {
  const admin = await requirePortalAdmin('deliveries')
  if (!isUuid(id)) return { ok: false, error: 'Not found' }
  try {
    if (!(await requeue([id]))) return { ok: false, error: 'That one already went, or was dismissed. Refresh the page.' }
    const run = await deliverDue({ ids: [id] })
    await logAccess(admin, 'delivery_retried', id, { sent: run.sent })
    refresh()
    if (run.sent) return { ok: true, message: 'Sent' }
    const { data } = await createAdminClient().from('outbox').select('last_error').eq('id', id).maybeSingle<{ last_error: string | null }>()
    return { ok: false, error: `It failed again: ${data?.last_error ?? 'no reason given'}` }
  } catch (err) {
    console.error('[deliveries] retry', err)
    return { ok: false, error: 'Could not try it again.' }
  }
}

/** Tries every delivery that gave up, up to 50 at a time. */
export async function retryAllFailed(): Promise<ActionResult> {
  const admin = await requirePortalAdmin('deliveries')
  try {
    const { data, error } = await createAdminClient().from('outbox').select('id').eq('status', 'dead').order('created_at', { ascending: true }).limit(50)
    if (error) throw new Error(error.message)
    const ids = ((data ?? []) as { id: string }[]).map((r) => r.id)
    if (!ids.length) return { ok: true, message: 'Nothing to try again' }
    await requeue(ids)
    const run = await deliverDue({ ids, limit: ids.length })
    await logAccess(admin, 'deliveries_retried', `${ids.length} deliveries`, { ...run })
    refresh()
    const failed = run.retrying + run.dead
    return { ok: true, message: `${run.sent} sent${failed ? `, ${failed} failed again` : ''}` }
  } catch (err) {
    console.error('[deliveries] retry all', err)
    return { ok: false, error: 'Could not try them again.' }
  }
}

/** Marks a delivery that gave up as needing no further try. */
export async function dismissDelivery(id: string): Promise<ActionResult> {
  const admin = await requirePortalAdmin('deliveries')
  if (!isUuid(id)) return { ok: false, error: 'Not found' }
  try {
    if (!(await dismiss([id], admin.email))) return { ok: false, error: 'Only a delivery that has given up can be dismissed. Refresh the page.' }
    await logAccess(admin, 'delivery_dismissed', id)
    refresh()
    return { ok: true, message: 'Dismissed' }
  } catch (err) {
    console.error('[deliveries] dismiss', err)
    return { ok: false, error: 'Could not dismiss it.' }
  }
}

async function pushLeadToZoho(lead: LeadRowForZoho & { zoho_lead_id: string | null }): Promise<{ ok: boolean; message: string }> {
  const db = createAdminClient()
  // The delivery queued when the lead came in has everything the form sent (the street address
  // too), so that one is tried again when it exists; otherwise the lead is rebuilt from its row.
  const { data: earlier } = await db
    .from('outbox')
    .select('id, status')
    .eq('kind', 'zoho_lead')
    .eq('subject_table', 'leads')
    .eq('subject_id', lead.id)
    .in('status', ['dead', 'pending', 'sending'])
    .order('created_at', { ascending: false })
    .limit(1)
  const last = ((earlier ?? []) as { id: string; status: string }[])[0]
  // Already on its way: a second push would make a second Zoho lead or note.
  if (last?.status === 'sending') return { ok: false, message: 'It is being sent to Zoho right now. Refresh in a minute to see how it went.' }
  // In Zoho, and nothing about it still waiting (a repeat enquiry's note that has not gone yet).
  if (lead.zoho_lead_id && !last) return { ok: true, message: 'Already in Zoho' }
  let ids: string[] = []
  if (last) {
    ids = (await requeue([last.id])) ? [last.id] : []
    if (!ids.length) return { ok: false, message: 'It is being sent to Zoho right now. Refresh in a minute to see how it went.' }
  } else {
    // One key per staff push (the number of pushes so far): two clicks at once make one job.
    const { count } = await db.from('outbox').select('id', { count: 'exact', head: true }).eq('kind', 'zoho_lead').eq('subject_table', 'leads').eq('subject_id', lead.id)
    const queued = await queue([
      {
        kind: 'zoho_lead',
        topic: 'lead.zoho',
        dedupeKey: `lead:${lead.id}:zoho:again:${count ?? 0}`,
        subject: { table: 'leads', id: lead.id },
        payload: { leadId: lead.id, noteTitle: 'Enquiry from crazyseal.com (sent again by staff)', lead: zohoLeadFromRow(lead) },
      },
    ])
    if (!queued.queued) return { ok: false, message: 'The delivery queue isn’t available (is migration 039 applied?).' }
    if (!queued.ids.length) return { ok: false, message: 'It is being sent to Zoho right now. Refresh in a minute to see how it went.' }
    ids = queued.ids
  }
  await deliverDue({ ids })
  const { data: after } = await db.from('leads').select('zoho_lead_id, zoho_sync_error').eq('id', lead.id).maybeSingle<{ zoho_lead_id: string | null; zoho_sync_error: string | null }>()
  if (after?.zoho_lead_id) return { ok: true, message: after.zoho_sync_error ? `In Zoho, with a note: ${after.zoho_sync_error}` : 'Now in Zoho' }
  return { ok: false, message: after?.zoho_sync_error ? `Zoho said: ${after.zoho_sync_error}` : 'Zoho did not take it. It will be tried again automatically.' }
}

/** Sends one lead to Zoho CRM (again). A repeat enquiry is linked to the lead Zoho already has, with a note. */
export async function sendLeadToZoho(leadId: string): Promise<ActionResult> {
  const admin = await requirePortalAdmin(['leads', 'deliveries'])
  if (!isUuid(leadId)) return { ok: false, error: 'Not found' }
  try {
    const { data, error } = await createAdminClient().from('leads').select(`${LEAD_COLUMNS_FOR_ZOHO}, zoho_lead_id`).eq('id', leadId).maybeSingle()
    if (error || !data) return { ok: false, error: 'Lead not found' }
    const result = await pushLeadToZoho(data as unknown as LeadRowForZoho & { zoho_lead_id: string | null })
    await logAccess(admin, 'lead_sent_to_zoho', leadId, { ok: result.ok })
    refresh()
    return result.ok ? { ok: true, message: result.message } : { ok: false, error: result.message }
  } catch (err) {
    console.error('[deliveries] zoho', err)
    return { ok: false, error: 'Could not send it to Zoho.' }
  }
}

/**
 * Sends the site leads from the last `days` days that aren't in Zoho, oldest
 * first, up to 25 a click. Contractor-page quote requests are left out: they
 * were never sent to Zoho.
 */
export async function sendMissingLeadsToZoho(days = 14): Promise<ActionResult> {
  const admin = await requirePortalAdmin('deliveries')
  try {
    const since = new Date(Date.now() - Math.min(Math.max(days, 1), 365) * 86_400_000).toISOString()
    const { data, error } = await createAdminClient()
      .from('leads')
      .select(`${LEAD_COLUMNS_FOR_ZOHO}, zoho_lead_id`)
      .is('zoho_lead_id', null)
      .is('contractor_id', null)
      .gte('created_at', since)
      .order('created_at', { ascending: true })
      .limit(25)
    if (error) throw new Error(error.message)
    const leads = (data ?? []) as unknown as (LeadRowForZoho & { zoho_lead_id: string | null })[]
    if (!leads.length) return { ok: true, message: 'Every lead in that period is already in Zoho' }
    let sent = 0
    for (const lead of leads) if ((await pushLeadToZoho(lead)).ok) sent++
    await logAccess(admin, 'leads_sent_to_zoho', `${leads.length} leads`, { sent, days })
    refresh()
    return { ok: true, message: `${sent} of ${leads.length} now in Zoho${leads.length === 25 ? '. Press again for the next 25' : ''}` }
  } catch (err) {
    console.error('[deliveries] zoho batch', err)
    return { ok: false, error: 'Could not send them to Zoho.' }
  }
}
