import { createAdminClient } from '@/lib/supabase/admin'
import type { PortalAdmin } from '@/lib/portal/admin/auth'
import { claimsLeads, getMyStaffId } from '@/lib/portal/admin/lead-owners'
import { isNotMigrated } from '@/lib/portal/admin/lead-settings'

/**
 * The lead for a quote staff build in the admin quote builder
 * (src/lib/quotes/admin-create.ts). The rep is on the phone with the buyer
 * and has just priced it, so the lead starts at Quoted, and a Sales rep's
 * lead is theirs (claimed for them, with a history line), so nobody else
 * calls the same person.
 *
 * Before migration 058 (no owner columns, no Quoted status) it is saved as
 * it always was: unclaimed and New. Same answer as the insert it replaces.
 */
export async function insertStaffQuoteLead(row: Record<string, unknown>, admin: PortalAdmin): Promise<{ data: { id: string } | null; error: { code?: string; message: string } | null }> {
  const db = createAdminClient()
  const me = claimsLeads(admin) ? await getMyStaffId().catch(() => null) : null
  const now = new Date().toISOString()
  const owned = { ...row, status: 'quoted', status_changed_at: now, ...(me ? { owner_staff_id: me, claimed_at: now } : {}) }

  const saved = await db.from('leads').insert(owned).select('id').single<{ id: string }>()
  if (!saved.error) {
    if (me) {
      const { error } = await db.from('lead_events').insert({
        lead_id: saved.data.id,
        kind: 'auto_claim',
        actor_email: admin.email,
        actor_name: admin.name,
        to_staff_id: me,
        to_name: admin.name,
        detail: { why: 'Built the quote in the staff quote builder' },
      })
      if (error) console.error('[quotes] the lead is claimed, but its history line was not saved', error.message)
    }
    return saved
  }
  // Anything but "058 isn't applied yet" (a missing column, or the CHECK without Quoted) is a real failure.
  if (!isNotMigrated(saved.error) && saved.error.code !== '23514') return saved
  console.warn('[quotes] lead owners need migration 058: this staff quote’s lead is saved unclaimed, as New')
  return db.from('leads').insert(row).select('id').single<{ id: string }>()
}
