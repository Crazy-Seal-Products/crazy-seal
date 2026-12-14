'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { requirePortalAdmin, type PortalAdmin } from '@/lib/portal/admin/auth'
import { isMissingTable } from '@/lib/portal/admin/permissions'
import type { NextFilters } from './flow'
import { ago } from '@/lib/portal/admin/format'
import { CHECKED, cleanFindings, isNotFitReason, isStage, isVerdict, prospectId, stageLabel, verdictLabel, type ProspectStage } from './stages'

/**
 * Changes to prospects from Admin > Marketing > Prospects. Each checks on the server who is
 * signed in and that their role has Prospects (the pages only hide what someone can't do), then
 * makes the change in one database call (migration 069) that also writes the log line.
 */

export type ProspectResult = { ok: true; message?: string; stage?: ProspectStage } | { ok: false; error: string; stage?: ProspectStage; stale?: boolean }

const NOT_READY = 'The prospect list isn’t set up yet (database update 069).'
const actorOf = (admin: PortalAdmin) => ({ email: admin.email, name: admin.name })

function changed() {
  revalidatePath('/portal/admin/prospects', 'layout')
}

function failure(error: { code?: string; message: string } | null): ProspectResult {
  if (error && (isMissingTable(error) || error.code === 'PGRST202' || error.code === '42883')) return { ok: false, error: NOT_READY }
  return { ok: false, error: 'That didn’t save. Try again in a moment.' }
}

/** A web address worth keeping: http(s), at most 600 characters. */
function cleanUrl(raw: unknown, linkedinOnly = false): string | null | false {
  const text = String(raw ?? '').trim()
  if (!text) return null
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname.includes('.')) return false
    if (linkedinOnly && !/(^|\.)linkedin\.com$/i.test(url.hostname)) return false
    return url.href.slice(0, 600)
  } catch {
    return false
  }
}

export interface ResearchEntry {
  verdict: string
  notFitReason?: string
  checked?: string[]
  findings?: unknown
  employees?: string | number | null
  linkedinUrl?: string
  notes?: string
  proofUrl?: string
  checkAgainOn?: string
  /** When the company was last checked as the page showed it (null: never). A newer check refuses the save. */
  seenCheckedAt?: string | null
}

/** Saves a research entry: what was checked, what was found and the verdict. It may move the company's stage. */
export async function logResearch(id: number, entry: ResearchEntry): Promise<ProspectResult> {
  const admin = await requirePortalAdmin('prospects')
  const pid = prospectId(id)
  if (!pid) return { ok: false, error: 'Not found' }
  if (!isVerdict(entry.verdict)) return { ok: false, error: 'Pick a verdict: Good fit, Need more info or Not a fit.' }
  if (entry.verdict === 'not_fit' && !isNotFitReason(entry.notFitReason)) return { ok: false, error: 'Pick why it’s not a fit.' }
  const employeesText = String(entry.employees ?? '').replace(/[,\s]/g, '')
  const employees = employeesText ? Number(employeesText) : null
  if (employees != null && (!Number.isInteger(employees) || employees < 1 || employees > 1_000_000)) return { ok: false, error: 'Staff should be a whole number, like 25.' }
  const linkedin = cleanUrl(entry.linkedinUrl, true)
  if (linkedin === false) return { ok: false, error: 'The LinkedIn page should be a linkedin.com address.' }
  const proof = cleanUrl(entry.proofUrl)
  if (proof === false) return { ok: false, error: 'The link should be a web address (https://…).' }
  const again = String(entry.checkAgainOn ?? '').trim()
  if (again && !/^\d{4}-\d{2}-\d{2}$/.test(again)) return { ok: false, error: 'Pick the check-again day on the calendar.' }
  const notes = String(entry.notes ?? '').trim()
  if (notes.length > 2000) return { ok: false, error: 'The notes are too long (2,000 characters at most).' }
  const checked = [...new Set((entry.checked ?? []).filter((c) => CHECKED.some((x) => x.key === c)))]

  const { data, error } = await createAdminClient().rpc('prospect_log_research', {
    p_prospect: pid,
    p_entry: {
      verdict: entry.verdict,
      not_fit_reason: entry.verdict === 'not_fit' ? entry.notFitReason : null,
      checked,
      findings: cleanFindings(entry.findings),
      employees,
      linkedin_url: linkedin,
      notes: notes || null,
      proof_url: proof,
      check_again_on: entry.verdict === 'need_info' ? again || null : null,
      ...(entry.seenCheckedAt !== undefined ? { seen_checked_at: entry.seenCheckedAt } : {}),
    },
    p_actor: actorOf(admin),
  })
  if (error) return failure(error)
  const answer = data as { ok: boolean; reason?: string; stage?: ProspectStage; previous?: ProspectStage; by?: string; at?: string; verdict?: string }
  if (!answer?.ok) {
    if (answer?.reason === 'checked_since') {
      // The page refreshes with their check; saving again then adds this one after it.
      changed()
      const said = verdictLabel(answer.verdict)
      return {
        ok: false,
        stale: true,
        error: `${answer.by || 'Someone'} saved a check on this ${ago(answer.at)}${said ? ` (${said})` : ''}, after you opened it. Look at the Research log tab, then press Save again to add yours.`,
      }
    }
    return { ok: false, error: answer?.reason === 'not_found' ? 'That company isn’t on the list any more.' : 'That didn’t save. Check the form and try again.' }
  }
  changed()
  const moved = answer.stage && answer.previous && answer.stage !== answer.previous
  return { ok: true, stage: answer.stage, message: moved ? `Saved. Moved to ${stageLabel(answer.stage)}.` : 'Saved.' }
}

/** Moves a company to another stage, only if it is still where the person saw it (`expect`). */
export async function moveProspect(id: number, stage: string, reason: string | null, expect: string | null): Promise<ProspectResult> {
  const admin = await requirePortalAdmin('prospects')
  const pid = prospectId(id)
  if (!pid) return { ok: false, error: 'Not found' }
  if (!isStage(stage)) return { ok: false, error: 'Unknown stage' }
  if (stage === 'not_fit' && !isNotFitReason(reason)) return { ok: false, error: 'Pick why it’s not a fit.' }
  const { data, error } = await createAdminClient().rpc('prospect_set_stage', {
    p_prospect: pid,
    p_stage: stage,
    p_reason: stage === 'not_fit' ? reason : null,
    p_expect: expect && isStage(expect) ? expect : null,
    p_actor: actorOf(admin),
  })
  if (error) return failure(error)
  const answer = data as { ok: boolean; reason?: string; stage?: ProspectStage }
  if (!answer?.ok) {
    if (answer?.reason === 'moved') {
      changed()
      return { ok: false, stale: true, stage: answer.stage, error: `Someone just moved it to ${stageLabel(answer.stage)}. Look again.` }
    }
    if (answer?.reason === 'do_not_contact') return { ok: false, error: 'They asked not to be contacted. Turn off Do not contact on the company first, if they changed their mind.' }
    return { ok: false, error: answer?.reason === 'not_found' ? 'That company isn’t on the list any more.' : 'That didn’t save.' }
  }
  changed()
  return { ok: true, stage: answer.stage, message: `Moved to ${stageLabel(answer.stage)}.` }
}

/** Do not contact, on or off. A company marked so leaves the research queue. */
export async function setDoNotContact(id: number, on: boolean): Promise<ProspectResult> {
  const admin = await requirePortalAdmin('prospects')
  const pid = prospectId(id)
  if (!pid) return { ok: false, error: 'Not found' }
  const { data, error } = await createAdminClient().rpc('prospect_set_do_not_contact', { p_prospect: pid, p_on: on === true, p_actor: actorOf(admin) })
  if (error) return failure(error)
  if (!(data as { ok?: boolean })?.ok) return { ok: false, error: 'That company isn’t on the list any more.' }
  changed()
  return { ok: true, message: on ? 'Marked do not contact.' : 'Do not contact is off.' }
}

/**
 * "Research next": the best company not checked yet that matches the filters and nobody else has
 * open. It's held for this person for 20 minutes. `skip`: ids just passed over.
 */
export async function claimNextProspect(filters: NextFilters, skip: number[] = []): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  const admin = await requirePortalAdmin('prospects')
  const state = /^[A-Z]{2}$/.test(filters.state ?? '') ? filters.state : null
  const fit = ['strong', 'possible', 'unlikely'].includes(filters.fit ?? '') ? filters.fit : null
  const size = ['10', '25', '50'].includes(filters.size ?? '') ? filters.size : null
  const people = filters.people === 'decision' ? 'decision' : null
  const ids = skip.map((s) => prospectId(s)).filter((s): s is number => s != null).slice(-200)
  const { data, error } = await createAdminClient().rpc('prospect_claim_next', { p_actor: actorOf(admin), p_filters: { state, fit, size, people }, p_skip: ids })
  if (error) {
    const f = failure(error)
    return { ok: false, error: f.ok ? '' : f.error }
  }
  if (data == null) return { ok: false, error: 'Nothing left to check with these filters. Try another state or fit.' }
  return { ok: true, id: Number(data) }
}

/** Keeps the company held for this person another 20 minutes while they're still on it (the research flow renews it). */
export async function keepHold(id: number): Promise<{ ok: boolean }> {
  const admin = await requirePortalAdmin('prospects')
  const pid = prospectId(id)
  if (!pid) return { ok: false }
  const { data, error } = await createAdminClient()
    .from('prospects')
    .update({ claimed_until: new Date(Date.now() + 20 * 60_000).toISOString() })
    .eq('id', pid)
    .eq('claimed_by_email', admin.email.toLowerCase())
    .eq('stage', 'new')
    .select('id')
  return { ok: !error && (data?.length ?? 0) > 0 }
}

