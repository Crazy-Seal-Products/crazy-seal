import { createAdminClient } from '@/lib/supabase/admin'
import type { PortalAdmin } from '@/lib/portal/admin/auth'
import { claimsLeads, getMyStaffId } from '@/lib/portal/admin/lead-owners'
import { isNotMigrated } from '@/lib/portal/admin/lead-settings'

/**
 * The lead of a quote staff just built in the admin quote builder
 * (src/lib/quotes/admin-create.ts), once the quote is saved. The person was
 * on the phone with the buyer and has priced it, so:
 *   - a Sales rep's lead becomes theirs (claimed for them), so nobody else
 *     calls the same person;
 *   - the lead moves from New to Quoted.
 * Each is the same database call as pressing Claim or moving the card
 * (migration 058's lead_set_owner and lead_set_status), so it is saved with
 * its line in the lead's history, or not at all. When the quote couldn't be
 * saved this never runs, and the lead is left as it always was (New, nobody's).
 *
 * Never throws: the quote is saved whatever happens here. Before 058 it does
 * nothing (and says so in the log).
 */
export async function claimStaffQuoteLead(leadId: string, admin: PortalAdmin): Promise<void> {
  try {
    const db = createAdminClient()
    const me = await getMyStaffId().catch(() => null)
    const actor = { email: admin.email, name: admin.name, staff_id: me }
    if (claimsLeads(admin) && me) {
      const { data, error } = await db.rpc('lead_set_owner', { p_lead: leadId, p_action: 'claim', p_to: me, p_expect: null, p_actor: actor })
      if (error) {
        if (isNotMigrated(error)) {
          console.warn('[quotes] lead owners need migration 058: this staff quote’s lead stays unclaimed and New')
          return
        }
        throw new Error(error.message)
      }
      if (!(data as { ok?: boolean } | null)?.ok) console.error('[quotes] the staff quote’s lead could not be claimed for its rep', data)
    }
    const { error } = await db.rpc('lead_set_status', { p_lead: leadId, p_status: 'quoted', p_actor: actor, p_rep: null, p_only_business: false })
    if (error && !isNotMigrated(error)) throw new Error(error.message)
  } catch (err) {
    console.error('[quotes] the staff quote is saved, but its lead was not claimed or moved to Quoted', err)
  }
}
