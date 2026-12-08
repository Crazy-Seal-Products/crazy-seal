'use server'

import { revalidatePath } from 'next/cache'
import { cookies } from 'next/headers'
import { after } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import type { ActionResult } from '@/components/portal/admin/controls'
import { assignedLeadJob } from '@/lib/leads/alerts'
import { flush, queue } from '@/lib/outbox'
import { getAdminSections, requirePortalAdmin, type PortalAdmin } from './auth'
import { forget } from './cache'
import { ago } from './format'
import { assignsLeads, claimsLeads, getMyStaffId } from './lead-owners'
import { isNotMigrated, LEAD_SETTINGS_KEY } from './lead-settings'
import { BOARD_GROUPS, LEAD_STATUSES, LEAD_VIEWS, SOURCE_LABEL, leadSource, statusLabel } from './lead-stages'
import { contractorLabel, LEADS_CACHE_KEY } from './leads'
import { LEAD_VIEW_COOKIE, LEAD_VIEW_PREF } from './lead-view'

/**
 * Changes to leads from the admin. Every one checks, here on the server, who
 * is signed in and what their role allows (the pages only hide what someone
 * can't do), and the database function behind it checks again in the same
 * transaction that writes the history line (migration 058):
 *
 *   - status: anyone with Leads (or Applications, for dealer leads only);
 *     a Sales rep only on their own leads and unclaimed ones;
 *   - claim and release: Sales reps, for themselves;
 *   - assign, reassign, unassign: Admins and Developers;
 *   - referred contractor: as status.
 *
 * Until 058 is applied, status saves as before (the five old statuses) and
 * the rest say the update is waiting.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Stands in for "a Sales rep without a staff login": owns nothing, so only unclaimed leads pass. */
const NOBODY = '00000000-0000-0000-0000-000000000000'
const WAITING = 'This needs the database update for lead owners (058), which hasn’t been applied yet.'

type OwnerJson = { id: string; name: string } | null
type OwnerAnswer = { ok: boolean; reason?: string; kind?: string; owner?: OwnerJson; previous?: OwnerJson; claimed_at?: string | null; event_id?: number }

const actorOf = (admin: PortalAdmin, staffId: string | null) => ({ email: admin.email, name: admin.name, staff_id: staffId })

/** Fresh data on the next page: the Leads lists and the sidebar badges. */
function changed(staffIds: (string | null | undefined)[] = []) {
  forget(LEADS_CACHE_KEY)
  for (const id of staffIds) if (id) forget(`lead-notices:${id}`)
  revalidatePath('/portal/admin', 'layout')
}

/** "This lead went to Mike Ward just now." Neutral: they claimed it, or an admin gave it to them. */
function takenMessage(owner: OwnerJson, at: string | null | undefined): string {
  if (!owner) return 'Someone else changed this lead a moment ago. Look again.'
  return `This lead went to ${owner.name} ${at ? ago(at) : 'a moment ago'}.`
}

function notYours(owner: OwnerJson): string {
  return owner ? `This is ${owner.name}’s lead. Ask them or an admin to change it.` : 'That lead isn’t one you can change.'
}

/**
 * Sets a lead's status. Used on Leads (the list, the board and a lead's
 * page) and on Applications (dealer inquiries are leads of type 'business').
 * Someone whose role has Applications but not Leads can only change an
 * application: the write itself is limited to business leads for them, so
 * knowing another lead's id is not enough.
 */
export async function setLeadStatus(id: string, status: string): Promise<ActionResult> {
  const admin = await requirePortalAdmin(['leads', 'applications'])
  if (!LEAD_STATUSES.some((s) => s.key === status)) return { ok: false, error: 'Unknown status' }
  if (!UUID_RE.test(String(id))) return { ok: false, error: 'Not found' }
  const onlyBusiness = !(await getAdminSections()).includes('leads')
  const me = await getMyStaffId().catch(() => null)
  const db = createAdminClient()

  const { data, error } = await db.rpc('lead_set_status', {
    p_lead: id,
    p_status: status,
    p_actor: actorOf(admin, me),
    // A Sales rep changes only their own leads and unclaimed ones.
    p_rep: claimsLeads(admin) ? (me ?? NOBODY) : null,
    p_only_business: onlyBusiness,
  })
  if (error && isNotMigrated(error)) return setLeadStatusBefore058(id, status, onlyBusiness)
  if (error) {
    console.error('[leads] status', error)
    return { ok: false, error: 'Could not save' }
  }
  const answer = data as OwnerAnswer | null
  if (!answer?.ok) {
    // Show the lead as it is now (someone else has it), in this same response.
    changed()
    return { ok: false, error: answer?.reason === 'not_yours' ? notYours(answer.owner ?? null) : 'That lead isn’t one you can change.' }
  }
  // The "new applications" badge and the activity rail count business leads with status new.
  forget('applications-new')
  forget('applications-latest')
  changed()
  return { ok: true, message: `Moved to ${statusLabel(status)}` }
}

/** Before migration 058: the plain update, as it was. */
async function setLeadStatusBefore058(id: string, status: string, onlyBusiness: boolean): Promise<ActionResult> {
  let update = createAdminClient().from('leads').update({ status }).eq('id', id)
  if (onlyBusiness) update = update.eq('lead_type', 'business')
  const { data, error } = await update.select('id')
  if (error?.code === '23514') return { ok: false, error: `${statusLabel(status)} can be used once the database update for lead stages (058) is applied.` }
  if (error) return { ok: false, error: 'Could not save' }
  if (!data?.length) return { ok: false, error: 'That lead isn’t one you can change.' }
  forget('applications-new')
  forget('applications-latest')
  changed()
  return { ok: true }
}

async function setOwner(id: string, action: 'claim' | 'release' | 'assign', to: string | null, expect: string | null, admin: PortalAdmin, me: string | null) {
  const { data, error } = await createAdminClient().rpc('lead_set_owner', { p_lead: id, p_action: action, p_to: to, p_expect: expect, p_actor: actorOf(admin, me) })
  if (error && isNotMigrated(error)) return { waiting: true as const }
  if (error) {
    console.error(`[leads] ${action}`, error)
    return { failed: true as const }
  }
  return { answer: (data ?? { ok: false, reason: 'not_found' }) as OwnerAnswer }
}

/** A Sales rep takes an unclaimed lead. Only one rep can: whoever is second is told who has it. */
export async function claimLead(id: string): Promise<ActionResult> {
  const admin = await requirePortalAdmin('leads')
  if (!claimsLeads(admin)) return { ok: false, error: 'Only Sales reps claim leads. An admin can assign one with the Owner menu.' }
  if (!UUID_RE.test(String(id))) return { ok: false, error: 'Not found' }
  const me = await getMyStaffId()
  if (!me) return { ok: false, error: 'Your login isn’t an active staff login, so it can’t own leads. Ask an admin.' }
  const r = await setOwner(id, 'claim', me, null, admin, me)
  if ('waiting' in r) return { ok: false, error: WAITING }
  if ('failed' in r) return { ok: false, error: 'Could not claim it. Try again.' }
  const a = r.answer
  if (!a.ok) {
    changed()
    if (a.reason === 'taken') return { ok: false, error: takenMessage(a.owner ?? null, a.claimed_at) }
    if (a.reason === 'not_rep') return { ok: false, error: 'Only active Sales reps can own leads. Ask an admin to check your role.' }
    return { ok: false, error: 'That lead is gone.' }
  }
  changed([me])
  return { ok: true, message: 'Claimed: it’s yours' }
}

/** A Sales rep gives back their own lead: it's unclaimed again. */
export async function releaseLead(id: string): Promise<ActionResult> {
  const admin = await requirePortalAdmin('leads')
  if (!claimsLeads(admin)) return { ok: false, error: 'Only the Sales rep who owns a lead can release it. An admin can unassign it with the Owner menu.' }
  if (!UUID_RE.test(String(id))) return { ok: false, error: 'Not found' }
  const me = await getMyStaffId()
  if (!me) return { ok: false, error: 'Your login isn’t an active staff login. Ask an admin.' }
  const r = await setOwner(id, 'release', null, me, admin, me)
  if ('waiting' in r) return { ok: false, error: WAITING }
  if ('failed' in r) return { ok: false, error: 'Could not release it. Try again.' }
  const a = r.answer
  if (!a.ok) {
    changed()
    if (a.reason === 'not_yours') return { ok: false, error: a.owner ? `It’s ${a.owner.name}’s lead now, so you can’t release it.` : 'Nobody owns this lead now.' }
    return { ok: false, error: 'That lead is gone.' }
  }
  changed([me])
  return { ok: true, message: 'Released: it’s unclaimed' }
}

/**
 * An Admin or Developer gives a lead to a Sales rep, moves it to another, or
 * takes it off them (`to` null). `expect` is the owner they saw: if someone
 * claimed or moved it since, nothing changes and they're told who has it.
 */
export async function assignLead(id: string, to: string | null, expect: string | null): Promise<ActionResult> {
  const admin = await requirePortalAdmin('leads')
  if (!assignsLeads(admin)) return { ok: false, error: 'Only admins assign leads. Sales reps claim their own.' }
  if (!UUID_RE.test(String(id))) return { ok: false, error: 'Not found' }
  if (to !== null && !UUID_RE.test(String(to))) return { ok: false, error: 'Pick a sales rep.' }
  if (expect !== null && !UUID_RE.test(String(expect))) return { ok: false, error: 'Not found' }
  const me = await getMyStaffId().catch(() => null)
  const r = await setOwner(id, 'assign', to, expect, admin, me)
  if ('waiting' in r) return { ok: false, error: WAITING }
  if ('failed' in r) return { ok: false, error: 'Could not save. Try again.' }
  const a = r.answer
  if (!a.ok) {
    changed()
    if (a.reason === 'changed') {
      return {
        ok: false,
        error: a.owner
          ? `${takenMessage(a.owner, a.claimed_at)} Look again, then pick again if you still want to move it.`
          : 'Someone unassigned this lead a moment ago. Look again, then pick again.',
      }
    }
    if (a.reason === 'not_rep') return { ok: false, error: 'Pick an active Sales rep.' }
    return { ok: false, error: 'That lead is gone.' }
  }
  changed([to, expect])
  if (a.kind === 'none') return { ok: true, message: 'No change' }

  // Tell the new owner by email too, when that's turned on (they always see it in the admin).
  if (to && to !== me && a.event_id) {
    const { data: lead } = await createAdminClient().from('leads').select('id, name, email, phone, lead_type, source_page, contractor_id').eq('id', id).maybeSingle()
    if (lead) {
      const job = await assignedLeadJob(
        to,
        { id, name: lead.name || lead.email || 'A lead', email: lead.email, phone: lead.phone, leadType: String(lead.lead_type ?? ''), source: SOURCE_LABEL[leadSource(lead)] },
        admin.name,
        a.event_id,
      )
      if (job) {
        const queued = await queue([job])
        after(() => flush(queued))
      }
    }
  }
  return { ok: true, message: to ? `Assigned to ${a.owner?.name ?? 'them'}` : 'Unassigned' }
}

/** The contractor staff handed this lead to (or none). Same rule as status for Sales reps. */
export async function setLeadReferral(id: string, contractorId: string | null): Promise<ActionResult> {
  const admin = await requirePortalAdmin('leads')
  if (!UUID_RE.test(String(id))) return { ok: false, error: 'Not found' }
  if (contractorId !== null && !UUID_RE.test(String(contractorId))) return { ok: false, error: 'Pick a contractor.' }
  const me = await getMyStaffId().catch(() => null)
  const { data, error } = await createAdminClient().rpc('lead_set_referral', {
    p_lead: id,
    p_contractor: contractorId,
    p_actor: actorOf(admin, me),
    p_rep: claimsLeads(admin) ? (me ?? NOBODY) : null,
  })
  if (error && isNotMigrated(error)) return { ok: false, error: WAITING }
  if (error) {
    console.error('[leads] referral', error)
    return { ok: false, error: 'Could not save' }
  }
  const a = data as (OwnerAnswer & { to_name?: string | null }) | null
  if (!a?.ok) {
    changed()
    if (a?.reason === 'not_yours') return { ok: false, error: notYours(a.owner ?? null) }
    if (a?.reason === 'no_contractor') return { ok: false, error: 'That contractor no longer exists.' }
    return { ok: false, error: 'That lead is gone.' }
  }
  changed()
  return { ok: true, message: contractorId ? `Referred to ${a.to_name ?? 'them'}` : 'Referral cleared' }
}

export type ContractorHit = { id: string; name: string; place: string | null }

/** Contractors whose company, name, email, city or state has every word typed, for "Referred to". */
export async function findContractors(q: string): Promise<ContractorHit[]> {
  await requirePortalAdmin('leads')
  // Only letters, digits, spaces and a few name characters: nothing PostgREST would read as syntax.
  const words = String(q ?? '')
    .replace(/[^\p{L}\p{N}@&' -]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .slice(0, 4)
  if (!words.length) return []
  // Each word in any of the columns; every word must match. One or= (a query takes it once), as in src/lib/quotes/data.ts.
  const anyColumn = (w: string) => ['company', 'first_name', 'last_name', 'email', 'city', 'state'].map((c) => `${c}.ilike.${JSON.stringify(`%${w}%`)}`).join(',')
  const filter = words.length === 1 ? anyColumn(words[0]) : `and(${words.map((w) => `or(${anyColumn(w)})`).join(',')})`
  const { data, error } = await createAdminClient()
    .from('contractors')
    .select('id, company, first_name, last_name, email, city, state')
    .or(filter)
    .order('company', { ascending: true, nullsFirst: false })
    .limit(8)
  if (error) {
    console.error('[leads] contractor search', error.message)
    return []
  }
  return (data ?? []).map((c) => ({
    id: String(c.id),
    name: contractorLabel(c),
    place: [c.city, c.state].filter(Boolean).join(', ') || null,
  }))
}

/**
 * "Called them": someone called the buyer back, which answers their request
 * for a call (the lead stops showing "Wants a call") without changing its
 * stage. Saved with a history line. Same rule as status for Sales reps.
 */
export async function markLeadCalled(id: string): Promise<ActionResult> {
  const admin = await requirePortalAdmin('leads')
  if (!UUID_RE.test(String(id))) return { ok: false, error: 'Not found' }
  const me = await getMyStaffId().catch(() => null)
  const { data, error } = await createAdminClient().rpc('lead_mark_called', { p_lead: id, p_actor: actorOf(admin, me), p_rep: claimsLeads(admin) ? (me ?? NOBODY) : null })
  if (error && isNotMigrated(error)) return { ok: false, error: WAITING }
  if (error) {
    console.error('[leads] called', error)
    return { ok: false, error: 'Could not save' }
  }
  const a = data as OwnerAnswer | null
  changed()
  if (!a?.ok) return { ok: false, error: a?.reason === 'not_yours' ? notYours(a.owner ?? null) : 'That lead is gone.' }
  return { ok: true, message: 'Marked as called back' }
}

/** The signed-in rep has seen a lead someone assigned them: its notice goes. */
export async function markLeadSeen(id: string): Promise<ActionResult> {
  await requirePortalAdmin('leads')
  if (!UUID_RE.test(String(id))) return { ok: false, error: 'Not found' }
  const me = await getMyStaffId().catch(() => null)
  if (!me) return { ok: true }
  const { error } = await createAdminClient().from('leads').update({ owner_notice_at: null }).eq('id', id).eq('owner_staff_id', me).not('owner_notice_at', 'is', null)
  if (error && !isNotMigrated(error)) return { ok: false, error: 'Could not save' }
  changed([me])
  return { ok: true }
}

/** Clears every "assigned to you" notice of the signed-in rep. */
export async function markAllLeadsSeen(): Promise<ActionResult> {
  await requirePortalAdmin('leads')
  const me = await getMyStaffId().catch(() => null)
  if (!me) return { ok: true }
  const { error } = await createAdminClient().from('leads').update({ owner_notice_at: null }).eq('owner_staff_id', me).not('owner_notice_at', 'is', null)
  if (error && !isNotMigrated(error)) return { ok: false, error: 'Could not save' }
  changed([me])
  return { ok: true, message: 'Marked as seen' }
}

/**
 * Remembers whether this person likes the board or the list, and how the
 * board is grouped: saved with their login (admin_preferences, 058), and in
 * a cookie on this browser as well (what counts before 058).
 */
export async function saveLeadView(view: string, group: string): Promise<ActionResult> {
  const admin = await requirePortalAdmin('leads')
  if (!LEAD_VIEWS.some((v) => v.key === view) || !BOARD_GROUPS.some((g) => g.key === group)) return { ok: false, error: 'Unknown view' }
  const value = { view, group }
  const { error } = await createAdminClient()
    .from('admin_preferences')
    .upsert({ email: admin.email.toLowerCase(), key: LEAD_VIEW_PREF, value, updated_at: new Date().toISOString() }, { onConflict: 'email,key' })
  if (error && !isNotMigrated(error)) console.error('[leads] view preference', error.message)
  ;(await cookies()).set(LEAD_VIEW_COOKIE, `${view}.${group}`, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/portal/admin', maxAge: 60 * 60 * 24 * 365 })
  return { ok: true }
}

/** On a refusal, what was typed comes back too, so the form can show it again. */
export type LeadSettingsState = { ok: true; message: string } | { ok: false; error: string; values?: Record<string, string> } | null

/** Leads > Settings: the hot-lead thresholds and the alerts. Admins and Developers. */
export async function saveLeadSettings(_prev: LeadSettingsState, form: FormData): Promise<LeadSettingsState> {
  const admin = await requirePortalAdmin('leads')
  if (!assignsLeads(admin)) return { ok: false, error: 'Only admins can change these settings.' }
  const values = Object.fromEntries([...form.entries()].filter(([k]) => !k.startsWith('$')).map(([k, v]) => [k, String(v)]))
  const overText = String(form.get('hot_quote_over') ?? '').replace(/[$,\s]/g, '')
  const hoursText = String(form.get('hot_expiring_hours') ?? '').trim()
  const over = Number(overText)
  const hours = Number(hoursText)
  // An empty box would read as 0 and quietly turn the rule off: 0 has to be typed.
  if (!overText || !Number.isFinite(over) || over < 0 || over > 10_000_000) return { ok: false, error: 'The quote amount has to be a number of dollars, 0 or more (0 turns it off).', values }
  if (!hoursText || !Number.isInteger(hours) || hours < 0 || hours > 720) return { ok: false, error: 'The hours have to be a whole number from 0 to 720 (0 turns it off).', values }
  const channel = form.get('alert_channel') === 'text' ? 'text' : 'email'
  if (channel === 'text') return { ok: false, error: 'Text messages aren’t built yet. Pick Email.', values }
  const row = {
    id: true,
    hot_wants_call: form.get('hot_wants_call') === 'on',
    hot_quote_over: Math.round(over * 100) / 100,
    hot_expiring_hours: hours,
    alerts_on: form.get('alerts_on') === 'on',
    alert_channel: channel,
    alert_leads: form.get('alert_leads') === 'all' ? 'all' : 'quote',
    assign_email: form.get('assign_email') === 'on',
    updated_by: admin.email,
    updated_at: new Date().toISOString(),
  }
  const { error } = await createAdminClient().from('lead_settings').upsert(row, { onConflict: 'id' })
  if (error && isNotMigrated(error)) return { ok: false, error: WAITING }
  if (error) {
    console.error('[leads] settings', error)
    return { ok: false, error: 'Could not save. Try again.' }
  }
  forget(LEAD_SETTINGS_KEY)
  forget('lead-quotes')
  changed()
  return { ok: true, message: 'Saved' }
}
