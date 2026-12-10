import { cookies } from 'next/headers'
import { createAdminClient } from '@/lib/supabase/admin'
import type { PortalAdmin } from './auth'
import { isNotMigrated } from './lead-settings'
import type { BoardGroup, LeadView } from './lead-stages'

/**
 * Each person's choice of board or list on Leads, and how the board is
 * grouped. Saved with their login (admin_preferences, migration 058) so it
 * follows them to another computer, and in a cookie on this browser (all
 * there is before 058). saveLeadView in ./lead-actions writes both.
 */

export const LEAD_VIEW_PREF = 'leads.view'
export const LEAD_VIEW_COOKIE = 'cs_admin_leads_view'

export interface LeadViewPref {
  view: LeadView
  group: BoardGroup
}

function parse(view: unknown, group: unknown): Partial<LeadViewPref> {
  return {
    view: view === 'board' || view === 'list' ? view : undefined,
    group: group === 'status' || group === 'owner' ? group : undefined,
  }
}

/** Their saved choice, or `fallback` (a Sales rep starts on the board, everyone else on the list). */
export async function getLeadViewPref(admin: PortalAdmin, fallback: LeadViewPref): Promise<LeadViewPref> {
  const { data, error } = await createAdminClient()
    .from('admin_preferences')
    .select('value')
    .eq('email', admin.email.toLowerCase())
    .eq('key', LEAD_VIEW_PREF)
    .maybeSingle<{ value: { view?: unknown; group?: unknown } | null }>()
  if (error && !isNotMigrated(error)) console.error('[leads] view preference', error.message)
  const stored = data?.value ? parse(data.value.view, data.value.group) : {}
  const [cv, cg] = ((await cookies()).get(LEAD_VIEW_COOKIE)?.value ?? '').split('.')
  const cookie = parse(cv, cg)
  return { view: stored.view ?? cookie.view ?? fallback.view, group: stored.group ?? cookie.group ?? fallback.group }
}
