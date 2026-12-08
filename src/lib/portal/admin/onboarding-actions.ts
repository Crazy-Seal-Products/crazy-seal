'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import type { ActionResult } from '@/components/portal/admin/controls'
import { logContractorActivity } from '@/lib/contractor/activity'
import { savePricingChange } from '@/lib/pricing/audited'
import { getPricingSettings } from '@/lib/pricing/settings'
import { missingTable, readOnboarding } from '@/lib/onboarding/data'
import { INTRO_VIDEO_TITLE, normalizeQuestion, parseVideo, QUIZ_LIMITS, type QuizQuestion } from '@/lib/onboarding/content-shared'
import { GATED_DISCOUNT_INFO, normalizeGated } from '@/lib/onboarding/gate'
import { getAcceleratorAdmin } from './accelerator'
import { requirePortalAdmin, type PortalAdmin } from './auth'

/**
 * Staff's side of contractor onboarding (065):
 *   - Qualified on a contractor's admin page: mark them Qualified (their
 *     locked discounts apply at once), or take it away (their locked
 *     discounts stop, and they start getting started again);
 *   - the welcome video and the quiz, in Contractors > Training;
 *   - which contractor discounts need Qualified, in Pricing.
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
      note: reason,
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
  const saved = await savePricingChange({
    table: 'pricing_settings',
    id: true,
    patch: { qualified_discounts: next, updated_by: admin.email, updated_at: new Date().toISOString() },
    log: {
      actor_email: admin.email,
      actor_name: admin.name,
      subject: 'settings',
      subject_id: null,
      summary: `Needs Qualified: ${label(next)} (was ${label(was)})`,
      changes: { qualified_discounts: [was, next] },
    },
  })
  if (saved !== 'saved') return { ok: false, error: 'Could not save. Try again.' }
  revalidatePath('/portal', 'layout')
  return { ok: true, message: 'Saved' }
}

async function trainingEditor() {
  const admin = await requirePortalAdmin('accelerator')
  return { admin, by: staffName(admin), at: new Date().toISOString() }
}

/**
 * The portal's welcome video: a YouTube or Vimeo link, or a video file's
 * link (an upload). Saving it puts it at the start of getting started and on
 * Training at once; an empty link takes it away ("coming soon" again).
 */
export async function saveIntroVideo(input: { url?: unknown; title?: unknown; poster?: unknown } | null): Promise<ActionResult> {
  const { by, at } = await trainingEditor()
  const url = typeof input?.url === 'string' ? input.url.trim().slice(0, 600) : ''
  const posterRaw = typeof input?.poster === 'string' ? input.poster.trim().slice(0, 600) : ''
  if (url && !parseVideo(url)) return { ok: false, error: 'Use a YouTube or Vimeo link, or upload a video file (MP4 or WebM).' }
  if (posterRaw && !/^https:\/\/\S+$/.test(posterRaw)) return { ok: false, error: 'The picture needs a link that starts with https://, or leave it empty.' }
  const title = typeof input?.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 120) : INTRO_VIDEO_TITLE
  await getAcceleratorAdmin()
  const value = url ? { url, title, poster: posterRaw || null, updated_at: at, updated_by: by } : null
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

/** The quiz's questions. Null (or none) goes back to the built-in questions. */
export async function saveOnboardingQuiz(questions: unknown): Promise<ActionResult> {
  await trainingEditor()
  let value: QuizQuestion[] | null = null
  if (Array.isArray(questions) && questions.length) {
    if (questions.length > QUIZ_LIMITS.questions) return { ok: false, error: `Up to ${QUIZ_LIMITS.questions} questions.` }
    const cleaned = questions.map(normalizeQuestion)
    const bad = cleaned.findIndex((q) => !q)
    if (bad >= 0) return { ok: false, error: `Question ${bad + 1} needs the question, at least two answers, and the right answer picked.` }
    value = cleaned as QuizQuestion[]
  }
  await getAcceleratorAdmin()
  // Program details' "Saved" line stays about the program's own text (as for the video).
  const { data, error } = await createAdminClient().from('accelerator_program').update({ onboarding_quiz: value }).eq('id', 1).select('id')
  if (error) {
    console.error('[onboarding] quiz', error.message)
    return { ok: false, error: ['42703', 'PGRST204'].includes(error.code ?? '') ? NEEDS_065 : 'Could not save. Try again.' }
  }
  if (!data?.length) {
    console.error('[onboarding] quiz: no program row')
    return { ok: false, error: 'Could not save. Reload the page and try again.' }
  }
  revalidatePath('/portal', 'layout')
  return { ok: true, message: value ? 'Saved' : 'Back to the built-in questions' }
}
