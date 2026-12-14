'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import type { ActionResult } from '@/components/portal/admin/controls'
import { logContractorActivity } from '@/lib/contractor/activity'
import { savePricingChange } from '@/lib/pricing/audited'
import { getPricingSettings } from '@/lib/pricing/settings'
import { KEPT_ALREADY_HAD, missingTable, readOnboarding } from '@/lib/onboarding/data'
import { keepExistingDiscounts } from '@/lib/onboarding/keep'
import { listTiers } from '@/lib/pricing/tiers'
import { INTRO_VIDEO_TITLE, introDuration, introVideoFile } from '@/lib/onboarding/content-shared'
import { GATED_DISCOUNT_INFO, normalizeGated } from '@/lib/onboarding/gate'
import { getAcceleratorAdmin } from './accelerator'
import { requirePortalAdmin, type PortalAdmin } from './auth'

/**
 * Staff's side of contractor onboarding (065):
 *   - Qualified on a contractor's admin page: mark them Qualified (their
 *     locked discounts apply at once), or take it away (their locked
 *     discounts stop, and they start getting started again);
 *   - the welcome video, in Contractors > Training;
 *   - which contractor discounts need Qualified, in Pricing (contractors
 *     who already get a discount when it's ticked keep their discounts);
 *   - keep one contractor's discounts while they get started, or stop.
 * Each change is logged: Qualified in the contractor's Activity (without
 * staff's reason, since the contractor reads it) and in the Pricing change
 * log (with it), the gate in the Pricing change log.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const NEEDS_065 =
  'This can’t be saved until our database gets an update, so ask a developer. (For the developer: apply supabase/migrations/065_contractor_onboarding.sql.)'

const staffName = (admin: PortalAdmin) => admin.name || admin.email

/** Staff marks a contractor Qualified, or takes it away. Taking it away also clears their steps, so they get started again. */
export async function setContractorQualified(contractorId: string, qualified: boolean, note?: string): Promise<ActionResult> {
  const admin = await requirePortalAdmin('contractors')
  if (!UUID.test(String(contractorId ?? ''))) return { ok: false, error: 'This contractor no longer exists.' }
  if (typeof qualified !== 'boolean') return { ok: false, error: 'Pick Mark Qualified or Take away Qualified.' }
  const reason = String(note ?? '').trim().slice(0, 300) || null

  // Qualified unlocks discounts the way a pricing tier does, so it follows the same "Admins only" rule.
  if (admin.role !== 'admin' && admin.role !== 'developer') {
    const settings = await getPricingSettings().catch(() => null)
    if (!settings) return { ok: false, error: 'Could not check who may change Qualified. Try again.' }
    if (settings.account_terms_admin_only) return { ok: false, error: 'Only an Admin can change Qualified (Pricing says only Admins change tiers and terms). Ask an Admin.' }
  }

  const db = createAdminClient()
  const { data: contractor } = await db.from('contractors').select('id, company, first_name, last_name').eq('id', contractorId).maybeSingle<{ id: string; company: string | null; first_name: string | null; last_name: string | null }>()
  if (!contractor) return { ok: false, error: 'This contractor no longer exists.' }
  const record = await readOnboarding(contractorId)
  if (!record.available) return { ok: false, error: NEEDS_065 }
  if (qualified === Boolean(record.qualifiedAt)) return { ok: true, message: qualified ? 'Already Qualified' : 'Not Qualified' }

  const at = new Date().toISOString()
  const by = staffName(admin)
  if (!qualified) {
    // They start again, so the portal's checklist matches: Qualified comes back only when they finish it again.
    // First, so a failure here leaves them Qualified (and says so) rather than one step from qualifying again.
    const { error: stepsError } = await db.from('contractor_onboarding_steps').delete().eq('contractor_id', contractorId)
    if (stepsError) {
      console.error('[onboarding] clear steps', stepsError.message)
      return { ok: false, error: 'Could not take Qualified away. Try again.' }
    }
  }
  const { error } = await db.from('contractor_onboarding').upsert(
    {
      contractor_id: contractorId,
      qualified_at: qualified ? at : null,
      qualified_by: qualified ? admin.email : null,
      // No new reason: the last one stays.
      ...(reason ? { note: reason } : {}),
      updated_at: at,
      updated_by: by,
    },
    { onConflict: 'contractor_id' },
  )
  if (error) {
    console.error('[onboarding] set qualified', error.message)
    return { ok: false, error: missingTable(error) ? NEEDS_065 : 'Could not save. Try again.' }
  }

  const who = contractor.company?.trim() || [contractor.first_name, contractor.last_name].filter(Boolean).join(' ') || 'a contractor'
  const staff = by.split(' ')[0] || by
  const summary = qualified ? `${staff} (Crazy Seal) marked ${who} Qualified` : `${staff} (Crazy Seal) took away ${who}’s Qualified; getting started starts again`
  await logContractorActivity(contractorId, {
    actorId: null,
    actorName: `${staff} (Crazy Seal)`,
    actorRole: 'crazy_seal',
    entity: 'onboarding',
    entityId: 'qualified',
    action: 'update',
    // The contractor reads their Activity, so staff's reason stays out of it (it's in the Pricing change log and on the admin panel).
    summary,
    changes: { qualified: [Boolean(record.qualifiedAt), qualified] },
  })
  // In the Pricing change log too: Qualified can unlock or lock discounts.
  const { error: logError } = await db.from('pricing_log').insert({
    actor_email: admin.email,
    actor_name: admin.name,
    subject: 'contractor',
    subject_id: contractorId,
    summary: `${who}: ${qualified ? 'marked Qualified' : 'Qualified taken away'}${reason ? ` (${reason})` : ''}`.slice(0, 500),
    changes: { qualified: [Boolean(record.qualifiedAt), qualified] },
  })
  if (logError) console.error('[pricing_log] qualified change not logged', logError.message)

  revalidatePath('/portal', 'layout')
  return { ok: true, message: qualified ? 'Marked Qualified' : 'Qualified taken away' }
}

/** Which contractor discounts need Qualified (Admin > Pricing). An empty list locks nothing. */
export async function saveQualifiedDiscounts(picked: unknown): Promise<ActionResult> {
  const admin = await requirePortalAdmin('pricing')
  const before = await getPricingSettings()
  if (!before.has_onboarding_gate) return { ok: false, error: NEEDS_065 }
  const next = normalizeGated(picked)
  const was = before.qualified_discounts
  if (next.length === was.length && next.every((d) => was.includes(d))) return { ok: true, message: 'No changes' }
  const label = (list: readonly string[]) => (list.length ? list.map((d) => GATED_DISCOUNT_INFO[d as keyof typeof GATED_DISCOUNT_INFO].label.toLowerCase()).join(' and ') : 'nothing')
  // Contractors who already get a newly ticked discount keep their discounts, marked before the tick is saved.
  const added = next.filter((d) => !was.includes(d))
  let kept = 0
  if (added.length) {
    try {
      kept = await keepExistingDiscounts(added, { jobLevels: before.job_discounts, tiers: await listTiers() })
    } catch (err) {
      console.error('[onboarding] keep existing discounts', err)
      return { ok: false, error: 'Could not check which contractors already get this discount, so nothing was changed. Try again.' }
    }
  }
  const keptLine = kept ? (kept === 1 ? ' 1 contractor who already gets it keeps their discounts.' : ` ${kept} contractors who already get it keep their discounts.`) : ''
  const saved = await savePricingChange({
    table: 'pricing_settings',
    id: true,
    patch: { qualified_discounts: next, updated_by: admin.email, updated_at: new Date().toISOString() },
    log: {
      actor_email: admin.email,
      actor_name: admin.name,
      subject: 'settings',
      subject_id: null,
      summary: `Needs Qualified: ${label(next)} (was ${label(was)}).${keptLine}`,
      changes: { qualified_discounts: [was, next], ...(kept ? { discounts_kept: [0, kept] } : {}) },
    },
  })
  if (saved !== 'saved') return { ok: false, error: 'Could not save. Try again.' }
  revalidatePath('/portal', 'layout')
  return { ok: true, message: `Saved.${keptLine}` }
}

/**
 * Keep one contractor's discounts while they get started (their discounts
 * that need Qualified apply now), or stop keeping them. Same "Admins only"
 * rule as Qualified. They still see getting started either way. Stopping only
 * undoes a keep staff made: a contractor who already had the discount when
 * Pricing ticked it keeps it ("no contractor should be held back").
 */
export async function setDiscountsKept(contractorId: string, keep: boolean, note?: string): Promise<ActionResult> {
  const admin = await requirePortalAdmin('contractors')
  if (!UUID.test(String(contractorId ?? ''))) return { ok: false, error: 'This contractor no longer exists.' }
  if (typeof keep !== 'boolean') return { ok: false, error: 'Pick Keep their discounts or Stop keeping them.' }
  const reason = String(note ?? '').trim().slice(0, 300) || null
  if (admin.role !== 'admin' && admin.role !== 'developer') {
    const settings = await getPricingSettings().catch(() => null)
    if (!settings) return { ok: false, error: 'Could not check who may change this. Try again.' }
    if (settings.account_terms_admin_only) return { ok: false, error: 'Only an Admin can change this (Pricing says only Admins change tiers and terms). Ask an Admin.' }
  }
  const db = createAdminClient()
  const { data: contractor } = await db.from('contractors').select('id, company, first_name, last_name').eq('id', contractorId).maybeSingle<{ id: string; company: string | null; first_name: string | null; last_name: string | null }>()
  if (!contractor) return { ok: false, error: 'This contractor no longer exists.' }
  const record = await readOnboarding(contractorId)
  if (!record.available) return { ok: false, error: NEEDS_065 }
  if (keep === Boolean(record.discountsKeptAt)) return { ok: true, message: keep ? 'Already keeping their discounts' : 'Not keeping their discounts' }
  if (!keep && record.discountsKeptBy === KEPT_ALREADY_HAD) return { ok: false, error: 'They already had this discount when Pricing started asking for Qualified, so they keep it.' }

  const at = new Date().toISOString()
  const by = staffName(admin)
  const { error } = await db.from('contractor_onboarding').upsert(
    { contractor_id: contractorId, discounts_kept_at: keep ? at : null, discounts_kept_by: keep ? admin.email : null, ...(reason ? { note: reason } : {}), updated_at: at, updated_by: by },
    { onConflict: 'contractor_id' },
  )
  if (error) {
    console.error('[onboarding] keep discounts', error.message)
    return { ok: false, error: missingTable(error) ? NEEDS_065 : 'Could not save. Try again.' }
  }
  const who = contractor.company?.trim() || [contractor.first_name, contractor.last_name].filter(Boolean).join(' ') || 'a contractor'
  const staff = by.split(' ')[0] || by
  await logContractorActivity(contractorId, {
    actorId: null,
    actorName: `${staff} (Crazy Seal)`,
    actorRole: 'crazy_seal',
    entity: 'onboarding',
    entityId: 'discounts',
    action: 'update',
    // As for Qualified, staff's reason stays out of what the contractor reads.
    summary: keep ? `${staff} (Crazy Seal): ${who}’s contractor discounts apply while getting started` : `${staff} (Crazy Seal): ${who}’s discounts that need Qualified wait until getting started is done`,
    changes: { discounts_kept: [Boolean(record.discountsKeptAt), keep] },
  })
  const { error: logError } = await db.from('pricing_log').insert({
    actor_email: admin.email,
    actor_name: admin.name,
    subject: 'contractor',
    subject_id: contractorId,
    summary: `${who}: ${keep ? 'keeps their discounts while getting started' : 'no longer keeps their discounts before Qualified'}${reason ? ` (${reason})` : ''}`.slice(0, 500),
    changes: { discounts_kept: [Boolean(record.discountsKeptAt), keep] },
  })
  if (logError) console.error('[pricing_log] kept discounts change not logged', logError.message)
  revalidatePath('/portal', 'layout')
  return { ok: true, message: keep ? 'Their discounts apply now' : 'Their discounts wait for Qualified' }
}

async function trainingEditor() {
  const admin = await requirePortalAdmin('accelerator')
  return { admin, by: staffName(admin), at: new Date().toISOString() }
}

/**
 * The portal's welcome video: an uploaded video file (its link), never a
 * YouTube or Vimeo link, because the portal has to see how much each person
 * played: a quarter of it opens their portal (src/lib/onboarding/intro.ts). Saving
 * it puts it on the welcome page, at the start of getting started and on
 * Training at once; an empty link takes it away ("coming soon" again, and
 * nobody is sent to the welcome page). `duration` is the file's length in
 * seconds, read in the browser.
 */
export async function saveIntroVideo(input: { url?: unknown; title?: unknown; poster?: unknown; duration?: unknown } | null): Promise<ActionResult> {
  const { by, at } = await trainingEditor()
  const url = typeof input?.url === 'string' ? input.url.trim().slice(0, 600) : ''
  const posterRaw = typeof input?.poster === 'string' ? input.poster.trim().slice(0, 600) : ''
  if (url && !introVideoFile(url)) return { ok: false, error: 'Upload a video file (MP4). YouTube and Vimeo links can’t be used here: the portal has to see how much of it each person watched.' }
  const duration = introDuration(input?.duration)
  // Without its length nobody's quarter could be checked, so the video isn't saved (contractors would be stuck).
  if (url && !duration) return { ok: false, error: 'The video’s length couldn’t be read. Export it as an MP4 (H.264) and upload it again.' }
  if (posterRaw && !/^https:\/\/\S+$/.test(posterRaw)) return { ok: false, error: 'The picture needs a link that starts with https://, or leave it empty.' }
  const title = typeof input?.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 120) : INTRO_VIDEO_TITLE
  await getAcceleratorAdmin()
  const value = url ? { url, title, poster: posterRaw || null, duration, updated_at: at, updated_by: by } : null
  // The video keeps its own saved-by line, so Program details' "Saved" stays about the program's text.
  const { data, error } = await createAdminClient().from('accelerator_program').update({ intro_video: value }).eq('id', 1).select('id')
  if (error) {
    console.error('[onboarding] intro video', error.message)
    return { ok: false, error: ['42703', 'PGRST204'].includes(error.code ?? '') ? NEEDS_065 : 'Could not save. Try again.' }
  }
  if (!data?.length) {
    console.error('[onboarding] intro video: no program row')
    return { ok: false, error: 'Could not save. Reload the page and try again.' }
  }
  revalidatePath('/portal', 'layout')
  return { ok: true, message: url ? 'Saved: contractors see the video now' : 'Removed: contractors see “coming soon”' }
}
