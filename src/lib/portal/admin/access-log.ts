import { createAdminClient } from '@/lib/supabase/admin'

/**
 * `admin_access_log`: admin sign-ins, every change to who can do what in the
 * admin, what staff did about failed deliveries, and Developers' View as of
 * staff. Writing never throws, so
 * a logging hiccup can't block a sign-in or a role change.
 */

export type AccessAction =
  | 'sign_in'
  | 'role_change'
  | 'access_on'
  | 'access_off'
  | 'staff_added'
  | 'password_reset'
  | 'permissions'
  | 'password_changed'
  | 'profile_updated'
  | 'password_setup_sent'
  | 'password_set_link'
  | 'sales_rep_link'
  // Deliveries page: emails and CRM pushes staff sent again or dismissed.
  | 'delivery_retried'
  | 'deliveries_retried'
  | 'delivery_dismissed'
  | 'lead_sent_to_zoho'
  | 'leads_sent_to_zoho'
  // Scheduled jobs page: a Developer ran a job by hand.
  | 'job_run'
  // Crazy Curtis usage page: switched on or off, or limits changed.
  | 'curtis_settings'
  // Users & roles: a Developer started or ended a View as of a staff member (target: that person).
  | 'staff_view'
  | 'staff_view_end'

export interface AccessLogRow {
  id: string
  actor_email: string
  actor_name: string | null
  target_email: string | null
  action: AccessAction
  detail: Record<string, unknown> | null
  created_at: string
}

export async function logAccess(
  actor: { email: string; name?: string | null },
  action: AccessAction,
  target: string | null,
  detail?: Record<string, unknown>,
): Promise<void> {
  try {
    const { error } = await createAdminClient()
      .from('admin_access_log')
      .insert({ actor_email: actor.email, actor_name: actor.name ?? null, target_email: target, action, detail: detail ?? null })
    if (error) console.error('[access-log]', error.message)
  } catch (err) {
    console.error('[access-log]', err)
  }
}

/**
 * The same line, for an action that must not happen unrecorded: true once it
 * is written, false (and logged) when it couldn't be. The caller then doesn't
 * act. Returns the line's id, to add the outcome to it afterwards.
 */
export async function logAccessFirst(
  actor: { email: string; name?: string | null },
  action: AccessAction,
  target: string | null,
  detail?: Record<string, unknown>,
): Promise<string | null> {
  try {
    const { data, error } = await createAdminClient()
      .from('admin_access_log')
      .insert({ actor_email: actor.email, actor_name: actor.name ?? null, target_email: target, action, detail: detail ?? null })
      .select('id')
      .single<{ id: string }>()
    if (error || !data) {
      console.error('[access-log]', error?.message ?? 'no row')
      return null
    }
    return data.id
  } catch (err) {
    console.error('[access-log]', err)
    return null
  }
}

/** Adds to a line written by logAccessFirst (what came of it). Best effort: the line is already there. */
export async function addAccessDetail(id: string, detail: Record<string, unknown>): Promise<void> {
  try {
    const { error } = await createAdminClient().from('admin_access_log').update({ detail }).eq('id', id)
    if (error) console.error('[access-log]', error.message)
  } catch (err) {
    console.error('[access-log]', err)
  }
}

/** Latest entries, optionally only those by or about one email. Empty if the table isn't there yet. */
export async function recentAccess(opts: { email?: string; limit?: number } = {}): Promise<AccessLogRow[]> {
  let query = createAdminClient()
    .from('admin_access_log')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(opts.limit ?? 20)
  if (opts.email) {
    // Quoted so a comma or bracket in an address can't break the filter.
    const v = `"${opts.email.replace(/["\\]/g, '\\$&')}"`
    query = query.or(`actor_email.eq.${v},target_email.eq.${v}`)
  }
  const { data, error } = await query
  if (error) {
    console.error('[access-log]', error.message)
    return []
  }
  return (data ?? []) as AccessLogRow[]
}
