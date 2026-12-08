'use server'

import { revalidatePath } from 'next/cache'
import { overLimit } from '@/lib/security/rate-limit'
import { createAdminClient } from '@/lib/supabase/admin'
import { logActivity } from './activity'
import { portalAction, type PortalResult } from './guard'
import { inviteMember, requestSiteOrigin, resendInvite } from './invite'
import { changeMemberRole, findMember, memberLabel, removeMember, setMemberAccess, setMemberSwitches } from './members'
import { ACCESS_INFO, ACCESS_KEYS, accessSummary, assignableRoles, canManageMember, isContractorRole, normalizeAccess, ROLE_INFO, type AccessKey } from './roles'
import type { TeamMember } from './types'
import type { ContractorViewer } from './viewer'

/**
 * The Team page's writes: the contractor's own mini admin. Owners and admins
 * (team.manage) invite people, pick each Team member's switches, cancel an
 * invite, turn access off and on, and take people off the team: only on their
 * own contractor's team, and only people they may manage (canManageMember:
 * never themselves, and admins never owners). Only Owner, Admin and Team
 * member can be given (assignableRoles). Each change goes in the activity log.
 */

const TEAM_PATH = '/portal/team/'

/**
 * An invite emails an address the inviter types, with their company's name in
 * the subject, and anyone can sign up for an account. So one account can send
 * 20 invite emails a day (new invites and resends together) and a team holds
 * at most 50 people; Crazy Seal staff can add more from the admin.
 */
const INVITES_PER_DAY = 20
const TEAM_MAX = 50
const INVITE_CAP_MESSAGE = 'That’s the most invites one account can send in a day. Try again tomorrow, or call Crazy Seal.'

const overInviteCap = (viewer: ContractorViewer) => overLimit('team-invite', `account:${viewer.proUserId}`, { max: INVITES_PER_DAY, windowSeconds: 86_400 })

type Managed = { ok: true; viewer: ContractorViewer; target: TeamMember } | { ok: false; error: string }

/** The signed-in manager and the teammate they're changing, if they may. */
async function managed(proUserId: string): Promise<Managed> {
  const g = await portalAction('team.manage')
  if (!g.ok) return g
  const viewer = g.viewer
  const target = await findMember(viewer.contractor.id, String(proUserId ?? ''))
  if (!target) return { ok: false, error: 'They’re not on your team. Refresh the page.' }
  if (target.pro_user_id === viewer.proUserId) return { ok: false, error: 'You can’t change your own access. Ask another owner.' }
  if (!canManageMember(viewer, { proUserId: target.pro_user_id, role: target.role })) {
    return { ok: false, error: 'Only an owner can change an owner’s access.' }
  }
  return { ok: true, viewer, target }
}

/** "turned on Orders; turned off Customers" */
function switchChanges(before: readonly AccessKey[], after: readonly AccessKey[]): string {
  const on = after.filter((k) => !before.includes(k)).map((k) => ACCESS_INFO[k].label)
  const off = before.filter((k) => !after.includes(k)).map((k) => ACCESS_INFO[k].label)
  return [on.length ? `turned on ${on.join(', ')}` : '', off.length ? `turned off ${off.join(', ')}` : ''].filter(Boolean).join('; ')
}

/** Switches from a form or a client: only a list of known ones. */
function switchesFrom(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string' && (ACCESS_KEYS as readonly string[]).includes(k)) : []
}

export async function inviteTeamMember(input: { email: string; name: string; role: string; access?: string[] }): Promise<PortalResult> {
  const g = await portalAction('team.manage')
  if (!g.ok) return g
  const viewer = g.viewer
  const role = String(input?.role ?? '')
  if (!isContractorRole(role) || !assignableRoles(viewer.role).includes(role)) return { ok: false, error: 'You can’t give that role.' }

  const { count, error: countError } = await createAdminClient().from('contractor_members').select('pro_user_id', { count: 'exact', head: true }).eq('contractor_id', viewer.contractor.id)
  if (countError) return { ok: false, error: 'Could not check your team. Try again.' }
  if ((count ?? 0) >= TEAM_MAX) return { ok: false, error: `A team can have up to ${TEAM_MAX} people. Remove someone first, or call Crazy Seal to add more.` }
  if (await overInviteCap(viewer)) return { ok: false, error: INVITE_CAP_MESSAGE }

  const access = role === 'member' ? normalizeAccess(switchesFrom(input?.access)) : null
  const result = await inviteMember({
    contractorId: viewer.contractor.id,
    email: input?.email,
    name: input?.name,
    role,
    access,
    invitedBy: viewer.hasAccount ? viewer.proUserId : null,
    inviterName: viewer.name,
    origin: await requestSiteOrigin(),
  })
  if (!result.ok) return result
  await logActivity(viewer, {
    entity: 'team',
    entityId: result.proUserId,
    action: 'create',
    summary: `${viewer.firstName} invited ${result.name} as ${ROLE_INFO[role].label}${access ? ` (${accessSummary(access)})` : ''}`,
    changes: access ? { access: [null, access] } : null,
  })
  revalidatePath(TEAM_PATH)
  return { ok: true, message: result.message, id: result.proUserId }
}

export async function changeTeamRole(proUserId: string, role: string): Promise<PortalResult> {
  const m = await managed(proUserId)
  if (!m.ok) return m
  if (!isContractorRole(role) || !assignableRoles(m.viewer.role).includes(role)) return { ok: false, error: 'You can’t give that role.' }
  const result = await changeMemberRole(m.target, role)
  if (!result.ok) return result
  if (result.changed) {
    await logActivity(m.viewer, {
      entity: 'team',
      entityId: m.target.pro_user_id,
      action: 'update',
      summary: `${m.viewer.firstName} made ${memberLabel(m.target)} ${ROLE_INFO[role].label}${result.access ? ` (${accessSummary(result.access)})` : ''}`,
      changes: { role: [m.target.role, role], ...(result.access ? { access: [normalizeAccess(m.target.access), result.access] } : {}) },
    })
    revalidatePath(TEAM_PATH)
  }
  return { ok: true, message: result.message }
}

/**
 * A Team member's switches, from the Team page: the whole list of what's on
 * (the server adds what each needs: quotes and orders bring See prices).
 */
export async function setTeamMemberSwitches(proUserId: string, access: string[]): Promise<PortalResult> {
  const m = await managed(proUserId)
  if (!m.ok) return m
  const before = normalizeAccess(m.target.access)
  const result = await setMemberSwitches(m.target, switchesFrom(access))
  if (!result.ok) return result
  if (result.changed && result.access) {
    await logActivity(m.viewer, {
      entity: 'team',
      entityId: m.target.pro_user_id,
      action: 'update',
      summary: `${m.viewer.firstName} changed what ${memberLabel(m.target)} can do: ${switchChanges(before, result.access)}`,
      changes: { access: [before, result.access] },
    })
    revalidatePath(TEAM_PATH)
  }
  return { ok: true, message: result.message }
}

export async function setTeamAccess(proUserId: string, enabled: boolean): Promise<PortalResult> {
  const m = await managed(proUserId)
  if (!m.ok) return m
  const result = await setMemberAccess(m.target, Boolean(enabled))
  if (!result.ok) return result
  if (result.changed) {
    await logActivity(m.viewer, {
      entity: 'team',
      entityId: m.target.pro_user_id,
      action: 'update',
      summary: enabled
        ? `${m.viewer.firstName} turned ${memberLabel(m.target)}’s portal access back on`
        : `${m.viewer.firstName} turned off ${memberLabel(m.target)}’s portal access`,
    })
    revalidatePath(TEAM_PATH)
  }
  return { ok: true, message: result.message }
}

export async function resendTeamInvite(proUserId: string): Promise<PortalResult> {
  const m = await managed(proUserId)
  if (!m.ok) return m
  if (await overInviteCap(m.viewer)) return { ok: false, error: INVITE_CAP_MESSAGE }
  const result = await resendInvite({
    contractorId: m.viewer.contractor.id,
    proUserId: m.target.pro_user_id,
    inviterName: m.viewer.name,
    origin: await requestSiteOrigin(),
  })
  if (!result.ok) return result
  await logActivity(m.viewer, {
    entity: 'team',
    entityId: m.target.pro_user_id,
    action: 'update',
    summary: `${m.viewer.firstName} sent ${memberLabel(m.target)} a new invite`,
  })
  return { ok: true, message: result.message }
}

/**
 * Takes back an invite nobody has accepted yet: they come off the team, the
 * set-password link they were sent no longer joins them to it (it only signs
 * them in to their own account), and their email can't link them back as
 * owner until they're invited again.
 */
export async function cancelTeamInvite(proUserId: string): Promise<PortalResult> {
  const m = await managed(proUserId)
  if (!m.ok) return m
  if (m.target.status !== 'invited') return { ok: false, error: 'They already joined. Use Remove to take them off the team.' }
  const result = await removeMember(m.target, { onlyInvited: true })
  if (!result.ok) return result
  await logActivity(m.viewer, {
    entity: 'team',
    entityId: m.target.pro_user_id,
    action: 'delete',
    summary: `${m.viewer.firstName} cancelled ${memberLabel(m.target)}’s invite`,
  })
  revalidatePath(TEAM_PATH)
  return { ok: true, message: `${memberLabel(m.target)}’s invite is cancelled` }
}

export async function removeTeamMember(proUserId: string): Promise<PortalResult> {
  const m = await managed(proUserId)
  if (!m.ok) return m
  const result = await removeMember(m.target)
  if (!result.ok) return result
  await logActivity(m.viewer, {
    entity: 'team',
    entityId: m.target.pro_user_id,
    action: 'delete',
    summary: `${m.viewer.firstName} took ${memberLabel(m.target)} off the team`,
  })
  revalidatePath(TEAM_PATH)
  return { ok: true, message: result.message }
}
