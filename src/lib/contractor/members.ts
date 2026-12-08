import { createAdminClient } from '@/lib/supabase/admin'
import { accessFromRole, normalizeAccess, ROLE_INFO, type AccessKey, type ContractorRole } from './roles'
import { listTeam } from './team-data'
import type { TeamMember } from './types'

/**
 * Changing someone already on a contractor's team: their role, a Team
 * member's switches, turning their access off and on, and taking them off
 * the team. Shared by the portal's Team page (src/lib/contractor/team-actions.ts,
 * which also checks the signed-in member may manage them) and the Crazy Seal
 * admin. Every change is scoped to one contractor, and a team always keeps an
 * active owner.
 */

/**
 * The database can't hold a Team member yet: 066_simple_portal_team.sql adds
 * the role and its switches (before it, the role check refuses 'member' with
 * 23514 and the access column is missing: 42703, or PGRST204 from PostgREST).
 */
export function teamMembersNotReady(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false
  if (err.code === '42703' || err.code === 'PGRST204') return true
  return err.code === '23514' && /role/i.test(err.message ?? '')
}

export const TEAM_MEMBERS_NOT_READY = 'Team members can be added once Crazy Seal finishes an update to the portal. You can add an owner or admin now, or call Crazy Seal.'

/** Whether 066 is applied: the access column can be read. */
export async function teamMembersReady(): Promise<boolean> {
  const { error } = await createAdminClient().from('contractor_members').select('access').limit(1)
  if (error && teamMembersNotReady(error)) {
    console.warn('[contractor-members] contractor_members.access is not there yet (066): Team members can’t be added')
    return false
  }
  if (error) throw new Error(`contractor_members: ${error.message}`)
  return true
}

/** `changed` is false when they already had that role or access. `access`: the switches a Team member was left with. */
export type MemberResult = { ok: true; message: string; changed: boolean; access?: AccessKey[] } | { ok: false; error: string }

/**
 * Every change is written only while the person still has the role it was decided on, so a change
 * can't land on someone whose role changed meanwhile (an admin's change on someone just made an owner).
 */
const CHANGED_MEANWHILE = 'Their role or access changed meanwhile. Reload and try again.'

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

/**
 * Gives someone a new role. Moving to Team member starts them with the
 * switches their old role fully had (accessFromRole: nobody gains access by
 * the move), or `access` when given; moving to owner or admin clears the
 * switches, which only a Team member has.
 */
export async function changeMemberRole(target: TeamMember, role: ContractorRole, access?: readonly string[] | null): Promise<MemberResult> {
  if (role === target.role) return { ok: true, message: 'No change', changed: false }
  try {
    if (target.role === 'owner') {
      const problem = await lastOwnerProblem(target)
      if (problem) return { ok: false, error: problem }
    }
    if (role === 'member' && !(await teamMembersReady())) return { ok: false, error: TEAM_MEMBERS_NOT_READY }
    const patch: Record<string, unknown> = { role, updated_at: new Date().toISOString() }
    const switches = role === 'member' ? (access ? normalizeAccess(access) : accessFromRole(target.role)) : undefined
    if (switches) patch.access = switches
    // Clear the switches only where the column exists: owners and admins never read them anyway.
    else if (target.access != null) patch.access = null
    const { data, error } = await createAdminClient()
      .from('contractor_members')
      .update(patch)
      .eq('pro_user_id', target.pro_user_id)
      .eq('contractor_id', target.contractor_id)
      .eq('role', target.role)
      .select('pro_user_id')
    const refused = lastOwnerRefusal(error, target)
    if (refused) return { ok: false, error: refused }
    if (role === 'member' && teamMembersNotReady(error)) return { ok: false, error: TEAM_MEMBERS_NOT_READY }
    if (error) throw new Error(error.message)
    if (!data?.length) return { ok: false, error: CHANGED_MEANWHILE }
    return { ok: true, message: `${memberLabel(target)} is now ${ROLE_INFO[role].label}`, changed: true, access: switches }
  } catch (err) {
    console.error('[contractor-members] role', err)
    return { ok: false, error: 'Could not change their role. Try again.' }
  }
}

/**
 * A Team member's switches: what their owner lets them see and do. Written
 * only while they're still a Team member (a change of role meanwhile wins),
 * with the switches each one needs (quotes and orders bring See prices).
 */
export async function setMemberSwitches(target: TeamMember, raw: readonly string[]): Promise<MemberResult & { access?: AccessKey[] }> {
  if (target.role !== 'member') return { ok: false, error: 'Only a Team member has switches. Owners and admins can do everything.' }
  const access = normalizeAccess(raw)
  const before = normalizeAccess(target.access)
  if (access.length === before.length && access.every((k, i) => k === before[i])) return { ok: true, message: 'No change', changed: false, access }
  try {
    const { data, error } = await createAdminClient()
      .from('contractor_members')
      .update({ access, updated_at: new Date().toISOString() })
      .eq('pro_user_id', target.pro_user_id)
      .eq('contractor_id', target.contractor_id)
      .eq('role', 'member')
      .select('pro_user_id')
    if (teamMembersNotReady(error)) return { ok: false, error: TEAM_MEMBERS_NOT_READY }
    if (error) throw new Error(error.message)
    if (!data?.length) return { ok: false, error: 'Their role changed meanwhile. Reload and try again.' }
    return { ok: true, message: `Saved what ${memberLabel(target)} can do`, changed: true, access }
  } catch (err) {
    console.error('[contractor-members] switches', err)
    return { ok: false, error: 'Could not save their access. Try again.' }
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
      const r = await db
        .from('contractor_members')
        .update({ status: 'disabled', updated_at: now })
        .eq('pro_user_id', target.pro_user_id)
        .eq('contractor_id', target.contractor_id)
        .eq('status', target.status)
        .eq('role', target.role)
        .select('pro_user_id')
      error = r.error
      updated = r.data?.length ?? 0
    } else {
      const back = await db
        .from('contractor_members')
        .update({ status: 'active', updated_at: now })
        .eq('pro_user_id', target.pro_user_id)
        .eq('contractor_id', target.contractor_id)
        .eq('status', 'disabled')
        .eq('role', target.role)
        .not('accepted_at', 'is', null)
        .select('pro_user_id')
      if (back.error?.code === '42703') {
        // Before migration 050 there's no accepted_at: back on as before, active for anyone who has
        // signed in or set a password, invited otherwise.
        const on = target.last_login_at || target.has_password ? 'active' : 'invited'
        const old = await db.from('contractor_members').update({ status: on, updated_at: now }).eq('pro_user_id', target.pro_user_id).eq('contractor_id', target.contractor_id).eq('status', 'disabled').eq('role', target.role).select('pro_user_id')
        error = old.error
        updated = old.data?.length ?? 0
      } else {
        error = back.error
        updated = back.data?.length ?? 0
        if (!error && !updated) {
          const again = await db.from('contractor_members').update({ status: 'invited', updated_at: now }).eq('pro_user_id', target.pro_user_id).eq('contractor_id', target.contractor_id).eq('status', 'disabled').eq('role', target.role).select('pro_user_id')
          error = again.error
          updated = again.data?.length ?? 0
        }
      }
    }
    const refused = lastOwnerRefusal(error, target)
    if (refused) return { ok: false, error: refused }
    if (error) throw new Error(error.message)
    if (!updated) return { ok: false, error: CHANGED_MEANWHILE }
    return { ok: true, message: enabled ? `${memberLabel(target)} can open the portal again` : `${memberLabel(target)} can’t open the portal now`, changed: true }
  } catch (err) {
    console.error('[contractor-members] access', err)
    return { ok: false, error: 'Could not change their access. Try again.' }
  }
}

/**
 * Takes them off the team. Their Pro Hub account stays; work assigned to them stays assigned. They come back only by invitation.
 * `onlyInvited`: cancelling an invite. Removes the seat only while it's still an invitation, so someone who accepts at the same
 * moment stays on the team.
 */
export async function removeMember(target: TeamMember, opts: { onlyInvited?: boolean } = {}): Promise<MemberResult> {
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
    let del = db.from('contractor_members').delete().eq('pro_user_id', target.pro_user_id).eq('contractor_id', target.contractor_id).eq('role', target.role)
    if (opts.onlyInvited) del = del.eq('status', 'invited')
    const { data: gone, error } = await del.select('pro_user_id')
    // Only a failed delete takes the note back. Nothing deleted means someone else took them off (their note stands) or
    // they just accepted (a note is harmless while they have a seat, and inviting them again clears it).
    if (error) await unnote()
    const refused = lastOwnerRefusal(error, target)
    if (refused) return { ok: false, error: refused }
    if (error) throw new Error(error.message)
    if (!gone?.length) return { ok: false, error: opts.onlyInvited ? 'They just joined, or their role changed. Reload, then use Remove if you still want them off the team.' : 'They’re not on the team any more, or their role just changed. Reload the page.' }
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
