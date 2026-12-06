import { createAdminClient } from '@/lib/supabase/admin'
import { ROLE_INFO, type ContractorRole } from './roles'
import { listTeam } from './team-data'
import type { TeamMember } from './types'

/**
 * Changing someone already on a contractor's team: their role, turning their
 * access off and on, and taking them off the team. Shared by the portal's
 * Team page (src/lib/contractor/team-actions.ts, which also checks the
 * signed-in member may manage them) and the Crazy Seal admin. Every change is
 * scoped to one contractor, and a team always keeps an active owner.
 */

/** `changed` is false when they already had that role or access. */
export type MemberResult = { ok: true; message: string; changed: boolean } | { ok: false; error: string }

/** The member on this contractor's team, or null. */
export async function findMember(contractorId: string, proUserId: string): Promise<TeamMember | null> {
  if (!/^[0-9a-f-]{36}$/i.test(proUserId)) return null
  return (await listTeam(contractorId)).find((m) => m.pro_user_id === proUserId) ?? null
}

/** The database refused a change that would leave no active owner (contractor_members_guard, migration 050). */
function lastOwnerRefusal(err: { message?: string } | null | undefined, target: TeamMember): string | null {
  return err?.message?.includes('last_active_owner') ? `${memberLabel(target)} is the only active owner. Make someone else an owner first.` : null
}

/** Why this change would leave the team with no active owner, or null when it's fine. The database checks again as it writes. */
async function lastOwnerProblem(target: TeamMember): Promise<string | null> {
  if (target.role !== 'owner' || target.status !== 'active') return null
  const { count, error } = await createAdminClient()
    .from('contractor_members')
    .select('pro_user_id', { count: 'exact', head: true })
    .eq('contractor_id', target.contractor_id)
    .eq('role', 'owner')
    .eq('status', 'active')
    .neq('pro_user_id', target.pro_user_id)
  if (error) throw new Error(`contractor_members: ${error.message}`)
  return count ? null : `${memberLabel(target)} is the only active owner. Make someone else an owner first.`
}

export async function changeMemberRole(target: TeamMember, role: ContractorRole): Promise<MemberResult> {
  if (role === target.role) return { ok: true, message: 'No change', changed: false }
  try {
    if (target.role === 'owner') {
      const problem = await lastOwnerProblem(target)
      if (problem) return { ok: false, error: problem }
    }
    const { error } = await createAdminClient()
      .from('contractor_members')
      .update({ role, updated_at: new Date().toISOString() })
      .eq('pro_user_id', target.pro_user_id)
      .eq('contractor_id', target.contractor_id)
    const refused = lastOwnerRefusal(error, target)
    if (refused) return { ok: false, error: refused }
    if (error) throw new Error(error.message)
    return { ok: true, message: `${memberLabel(target)} is now ${ROLE_INFO[role].label}`, changed: true }
  } catch (err) {
    console.error('[contractor-members] role', err)
    return { ok: false, error: 'Could not change their role. Try again.' }
  }
}

/**
 * Turns someone's portal access off, or back on. Back on is 'active' only if
 * they had accepted (or been linked as owner) before: accepted_at, which the
 * database stamps when someone first becomes active. Anyone else is invited
 * again and joins only when they accept. Each write is conditional on the
 * access read here, so it can't undo a change made meanwhile.
 */
export async function setMemberAccess(target: TeamMember, enabled: boolean): Promise<MemberResult> {
  if (enabled ? target.status !== 'disabled' : target.status === 'disabled') return { ok: true, message: 'No change', changed: false }
  try {
    if (!enabled) {
      const problem = await lastOwnerProblem(target)
      if (problem) return { ok: false, error: problem }
    }
    const db = createAdminClient()
    const now = new Date().toISOString()
    let error: { message: string; code?: string } | null = null
    let updated = 0
    if (!enabled) {
      const r = await db.from('contractor_members').update({ status: 'disabled', updated_at: now }).eq('pro_user_id', target.pro_user_id).eq('contractor_id', target.contractor_id).eq('status', target.status).select('pro_user_id')
      error = r.error
      updated = r.data?.length ?? 0
    } else {
      const back = await db
        .from('contractor_members')
        .update({ status: 'active', updated_at: now })
        .eq('pro_user_id', target.pro_user_id)
        .eq('contractor_id', target.contractor_id)
        .eq('status', 'disabled')
        .not('accepted_at', 'is', null)
        .select('pro_user_id')
      if (back.error?.code === '42703') {
        // Before migration 050 there's no accepted_at: back on as before, active for anyone who has
        // signed in or set a password, invited otherwise.
        const on = target.last_login_at || target.has_password ? 'active' : 'invited'
        const old = await db.from('contractor_members').update({ status: on, updated_at: now }).eq('pro_user_id', target.pro_user_id).eq('contractor_id', target.contractor_id).eq('status', 'disabled').select('pro_user_id')
        error = old.error
        updated = old.data?.length ?? 0
      } else {
        error = back.error
        updated = back.data?.length ?? 0
        if (!error && !updated) {
          const again = await db.from('contractor_members').update({ status: 'invited', updated_at: now }).eq('pro_user_id', target.pro_user_id).eq('contractor_id', target.contractor_id).eq('status', 'disabled').select('pro_user_id')
          error = again.error
          updated = again.data?.length ?? 0
        }
      }
    }
    const refused = lastOwnerRefusal(error, target)
    if (refused) return { ok: false, error: refused }
    if (error) throw new Error(error.message)
    if (!updated) return { ok: false, error: 'Their access changed meanwhile. Reload and try again.' }
    return { ok: true, message: enabled ? `${memberLabel(target)} can open the portal again` : `${memberLabel(target)} can’t open the portal now`, changed: true }
  } catch (err) {
    console.error('[contractor-members] access', err)
    return { ok: false, error: 'Could not change their access. Try again.' }
  }
}

/** Takes them off the team. Their Pro Hub account stays; work assigned to them stays assigned. They come back only by invitation. */
export async function removeMember(target: TeamMember): Promise<MemberResult> {
  try {
    const problem = await lastOwnerProblem(target)
    if (problem) return { ok: false, error: problem }
    const db = createAdminClient()
    // Remembered first, so their email can't link them back as owner (claim_contractor_owner) in the
    // moment after the seat goes, until they're invited again. Before migration 050 there's no table.
    const { error: noteError } = await db.from('contractor_member_removals').upsert({ contractor_id: target.contractor_id, pro_user_id: target.pro_user_id, removed_at: new Date().toISOString() })
    const noted = !noteError
    if (noteError && noteError.code !== '42P01' && noteError.code !== 'PGRST205') throw new Error(`removal note: ${noteError.message}`)
    const unnote = () => (noted ? db.from('contractor_member_removals').delete().eq('contractor_id', target.contractor_id).eq('pro_user_id', target.pro_user_id) : null)
    const { error } = await db.from('contractor_members').delete().eq('pro_user_id', target.pro_user_id).eq('contractor_id', target.contractor_id)
    if (error) await unnote()
    const refused = lastOwnerRefusal(error, target)
    if (refused) return { ok: false, error: refused }
    if (error) throw new Error(error.message)
    return { ok: true, message: `${memberLabel(target)} is off the team`, changed: true }
  } catch (err) {
    console.error('[contractor-members] remove', err)
    return { ok: false, error: 'Could not remove them. Try again.' }
  }
}

/** "Jordan Ellis", or their email. */
export function memberLabel(m: Pick<TeamMember, 'name' | 'email'>): string {
  return m.name?.trim() || m.email
}
