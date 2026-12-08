'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { isMissingTable } from '@/lib/portal/admin/permissions'
import { clearAdminCache } from '@/lib/portal/admin/cache'
import { logAccess } from '@/lib/portal/admin/access-log'
import type { ActionResult } from '@/components/portal/admin/controls'
import { DEFAULT_LIMITS, forgetAgentSettings, LIMIT_LABELS, LIMIT_MAX, type AgentLimits } from './limits'

/**
 * The usage page's controls (developers only, like AI review): the switch
 * that turns Crazy Curtis off for everyone, and limit overrides. Both apply
 * on the next message, on every server (each server re-reads them within 15
 * seconds).
 */

const NEEDS_059 = 'Apply migration 059_agent_support.sql first.'

function done(message: string): ActionResult {
  forgetAgentSettings()
  clearAdminCache()
  revalidatePath('/portal/admin', 'layout')
  return { ok: true, message }
}

export async function setCurtisOn(on: boolean): Promise<ActionResult> {
  const admin = await requirePortalAdmin('ai_review')
  const { error } = await createAdminClient()
    .from('agent_settings')
    .upsert({ id: true, curtis_on: Boolean(on), updated_by: admin.email, updated_at: new Date().toISOString() }, { onConflict: 'id' })
  if (error) return { ok: false, error: isMissingTable(error) ? NEEDS_059 : 'Could not save' }
  await logAccess(admin, 'curtis_settings', null, { curtis_on: Boolean(on) })
  return done(on ? 'Crazy Curtis is on' : 'Crazy Curtis is off: everyone gets the ticket form')
}

/** Saves the limit boxes: a number replaces the default, an empty box goes back to it. */
export async function saveAgentLimits(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const admin = await requirePortalAdmin('ai_review')
  const limits: Partial<AgentLimits> = {}
  for (const key of Object.keys(DEFAULT_LIMITS) as (keyof AgentLimits)[]) {
    const raw = String(form.get(key) ?? '').trim()
    if (!raw) continue
    const n = Number(raw)
    if (!Number.isFinite(n) || n <= 0) return { ok: false, error: `“${raw}” isn’t a number above 0.` }
    const max = LIMIT_MAX[key]
    if (max !== undefined && n > max) return { ok: false, error: `${LIMIT_LABELS[key]}: ${max.toLocaleString('en-US')} at most.` }
    limits[key] = n
  }
  const { error } = await createAdminClient()
    .from('agent_settings')
    .upsert({ id: true, limits, updated_by: admin.email, updated_at: new Date().toISOString() }, { onConflict: 'id' })
  if (error) return { ok: false, error: isMissingTable(error) ? NEEDS_059 : 'Could not save' }
  await logAccess(admin, 'curtis_settings', null, { limits })
  return done('Limits saved')
}
