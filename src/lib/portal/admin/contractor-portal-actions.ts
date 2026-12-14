'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import type { ActionResult } from '@/components/portal/admin/controls'
import { logContractorActivity } from '@/lib/contractor/activity'
import { inviteMember, requestSiteOrigin, resendInvite } from '@/lib/contractor/invite'
import { changeMemberRole, findMember, memberLabel, removeMember, setMemberAccess, setMemberSwitches } from '@/lib/contractor/members'
import { ACCESS_KEYS, accessSummary, normalizeAccess, ROLE_INFO, TEAM_ROLES, type ContractorRole } from '@/lib/contractor/roles'
import type { TeamMember } from '@/lib/contractor/types'
import { savePricingChange } from '@/lib/pricing/audited'
import { getPricingSettings } from '@/lib/pricing/settings'
import { requirePortalAdmin, type PortalAdmin } from './auth'

/**
 * Admin writes for a contractor's portal (the Contractors page): their team
 * (add a person, change a role or a Team member's switches, turn access off
 * and on, resend the invite, take someone off) and their account terms
 * (pricing tier, Crazy Seal sales rep, payment terms). Staff can manage any
 * role, owners included, but a team always keeps an active owner, and like
 * the contractor's own Team page they give only Owner, Admin or Team member
 * (TEAM_ROLES): the old fixed roles are kept by whoever has them, never given.
 * Team changes go in the contractor's activity log as Crazy Seal.
 */

const UUID = /^[0-9a-f-]{36}$/i

function pagePath(contractorId: string) {
  return `/portal/admin/dealers/contractors/${contractorId}/`
}

function refresh(contractorId: string) {
  revalidatePath(pagePath(contractorId))
  revalidatePath('/portal/admin/dealers/contractors', 'layout')
}

function staffFirst(admin: PortalAdmin): string {
  return admin.name?.split(' ')[0] || admin.email
}

async function logStaff(admin: PortalAdmin, contractorId: string, entry: { entityId: string; action: 'create' | 'update' | 'delete'; summary: string; changes?: Record<string, [unknown, unknown]> }) {
  await logContractorActivity(contractorId, {
    actorId: null,
    actorName: `${staffFirst(admin)} (Crazy Seal)`,
    actorRole: 'crazy_seal',
    entity: 'team',
    entityId: entry.entityId,
    action: entry.action,
    summary: entry.summary,
    changes: entry.changes ?? null,
  })
}

/** A role staff may give: Owner, Admin or Team member. */
function teamRole(value: unknown): value is ContractorRole {
  return typeof value === 'string' && (TEAM_ROLES as readonly string[]).includes(value)
}

/** Switches from the client: only known ones. */
function switchesFrom(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string' && (ACCESS_KEYS as readonly string[]).includes(k)) : []
}

async function contractorExists(contractorId: string): Promise<boolean> {
  if (!UUID.test(contractorId)) return false
  const { data } = await createAdminClient().from('contractors').select('id').eq('id', contractorId).maybeSingle()
  return Boolean(data)
}

type Target = { ok: true; admin: PortalAdmin; target: TeamMember } | { ok: false; error: string }

async function target(contractorId: string, proUserId: string): Promise<Target> {
  const admin = await requirePortalAdmin('contractors')
  if (!UUID.test(contractorId)) return { ok: false, error: 'This contractor no longer exists.' }
  const member = await findMember(contractorId, proUserId)
  if (!member) return { ok: false, error: 'They’re not on this team any more. Refresh the page.' }
  return { ok: true, admin, target: member }
}

/** Add someone to the contractor's team (usually their owner) and email their set-password link. */
export async function addContractorPerson(contractorId: string, input: { email: string; name: string; role: string; access?: string[] }): Promise<ActionResult> {
  const admin = await requirePortalAdmin('contractors')
  if (!(await contractorExists(contractorId))) return { ok: false, error: 'This contractor no longer exists.' }
  const role = String(input?.role ?? '')
  if (!teamRole(role)) return { ok: false, error: 'Pick Owner, Admin or Team member.' }
  const access = role === 'member' ? normalizeAccess(switchesFrom(input?.access)) : null
  const result = await inviteMember({
    contractorId,
    email: input?.email,
    name: input?.name,
    role,
    access,
    invitedBy: null,
    inviterName: null,
    origin: await requestSiteOrigin(),
  })
  if (!result.ok) return result
  await logStaff(admin, contractorId, {
    entityId: result.proUserId,
    action: 'create',
    summary: `${staffFirst(admin)} from Crazy Seal added ${result.name} as ${ROLE_INFO[role].label}${access ? ` (${accessSummary(access)})` : ''}`,
    changes: access ? { access: [null, access] } : undefined,
  })
  refresh(contractorId)
  return { ok: true, message: result.message }
}

export async function setContractorMemberRole(contractorId: string, proUserId: string, role: string): Promise<ActionResult> {
  const t = await target(contractorId, proUserId)
  if (!t.ok) return t
  if (role !== t.target.role && !teamRole(role)) return { ok: false, error: 'Pick Owner, Admin or Team member.' }
  if (!teamRole(role)) return { ok: true, message: 'No change' }
  const result = await changeMemberRole(t.target, role)
  if (!result.ok) return result
  if (result.changed) {
    await logStaff(t.admin, contractorId, {
      entityId: proUserId,
      action: 'update',
      summary: `${staffFirst(t.admin)} from Crazy Seal made ${memberLabel(t.target)} ${ROLE_INFO[role].label}${result.access ? ` (${accessSummary(result.access)})` : ''}`,
      changes: { role: [t.target.role, role], ...(result.access ? { access: [normalizeAccess(t.target.access), result.access] } : {}) },
    })
    refresh(contractorId)
  }
  return { ok: true, message: result.changed ? 'Saved' : 'No change' }
}

/** A Team member's switches: what they can see and do in the contractor's portal. */
export async function setContractorMemberSwitches(contractorId: string, proUserId: string, access: string[]): Promise<ActionResult> {
  const t = await target(contractorId, proUserId)
  if (!t.ok) return t
  const before = normalizeAccess(t.target.access)
  const result = await setMemberSwitches(t.target, switchesFrom(access))
  if (!result.ok) return result
  if (result.changed && result.access) {
    await logStaff(t.admin, contractorId, {
      entityId: proUserId,
      action: 'update',
      summary: `${staffFirst(t.admin)} from Crazy Seal changed what ${memberLabel(t.target)} can do: ${accessSummary(result.access)}`,
      changes: { access: [before, result.access] },
    })
    refresh(contractorId)
  }
  return { ok: true, message: result.changed ? 'Saved' : 'No change' }
}

/** 'on' turns their access back on, 'off' turns it off. */
export async function setContractorMemberAccess(contractorId: string, proUserId: string, access: string): Promise<ActionResult> {
  const t = await target(contractorId, proUserId)
  if (!t.ok) return t
  if (access !== 'on' && access !== 'off') return { ok: false, error: 'Pick on or off.' }
  const enabled = access === 'on'
  const result = await setMemberAccess(t.target, enabled)
  if (!result.ok) return result
  if (result.changed) {
    await logStaff(t.admin, contractorId, {
      entityId: proUserId,
      action: 'update',
      summary: enabled
        ? `${staffFirst(t.admin)} from Crazy Seal turned ${memberLabel(t.target)}’s portal access back on`
        : `${staffFirst(t.admin)} from Crazy Seal turned off ${memberLabel(t.target)}’s portal access`,
    })
    refresh(contractorId)
  }
  return { ok: true, message: result.changed ? 'Saved' : 'No change' }
}

export async function resendContractorInvite(contractorId: string, proUserId: string): Promise<ActionResult> {
  const t = await target(contractorId, proUserId)
  if (!t.ok) return t
  const result = await resendInvite({ contractorId, proUserId, inviterName: null, origin: await requestSiteOrigin() })
  if (!result.ok) return result
  await logStaff(t.admin, contractorId, {
    entityId: proUserId,
    action: 'update',
    summary: `${staffFirst(t.admin)} from Crazy Seal sent ${memberLabel(t.target)} a new invite`,
  })
  return { ok: true, message: 'Sent' }
}

export async function removeContractorMember(contractorId: string, proUserId: string): Promise<ActionResult> {
  const t = await target(contractorId, proUserId)
  if (!t.ok) return t
  const result = await removeMember(t.target)
  if (!result.ok) return result
  await logStaff(t.admin, contractorId, {
    entityId: proUserId,
    action: 'delete',
    summary: `${staffFirst(t.admin)} from Crazy Seal took ${memberLabel(t.target)} off the team`,
  })
  refresh(contractorId)
  return { ok: true, message: 'Removed' }
}

export interface AccountInput {
  pricingTierId: string
  repId: string
  paymentTerms: string
}

/**
 * The contractor's account terms: their pricing tier (an active contractor
 * tier), the Crazy Seal sales rep who owns the account, and whether they pay
 * by card at checkout or on terms. A rep, or a tier, that has since been
 * turned off can stay saved on the contractor it's already on, but a turned
 * off tier gives no discount: the price engine only uses active contractor
 * tiers (pickDiscount in src/lib/pricing/engine.ts), and the panel
 * says "(turned off)".
 *
 * A tier is a standing discount and terms let a contractor order without
 * paying at checkout, so every change is written to the pricing change log
 * with who made it. Who may make it is a setting (Admin → Pricing → Rules):
 * any staff role that can open Contractors, or Admins and Developers only.
 */
export async function saveContractorAccount(contractorId: string, input: AccountInput): Promise<ActionResult> {
  const admin = await requirePortalAdmin('contractors')
  if (!UUID.test(contractorId)) return { ok: false, error: 'This contractor no longer exists.' }
  const tierId = String(input?.pricingTierId ?? '').trim() || null
  const repId = String(input?.repId ?? '').trim() || null
  const terms = String(input?.paymentTerms ?? '')
  if (terms !== 'card' && terms !== 'terms') return { ok: false, error: 'Pick card or terms.' }
  if ((tierId && !UUID.test(tierId)) || (repId && !UUID.test(repId))) return { ok: false, error: 'Pick from the lists.' }

  const db = createAdminClient()
  const { data: before } = await db
    .from('contractors')
    .select('id, company, first_name, last_name, pricing_tier_id, rep_id, payment_terms')
    .eq('id', contractorId)
    .maybeSingle<{ id: string; company: string | null; first_name: string | null; last_name: string | null; pricing_tier_id: string | null; rep_id: string | null; payment_terms: string }>()
  if (!before) return { ok: false, error: 'This contractor no longer exists.' }

  const changes: Record<string, [unknown, unknown]> = {}
  if (tierId !== before.pricing_tier_id) changes.pricing_tier_id = [before.pricing_tier_id, tierId]
  if (terms !== before.payment_terms) changes.payment_terms = [before.payment_terms, terms]
  if (repId !== before.rep_id) changes.rep_id = [before.rep_id, repId]
  if (!Object.keys(changes).length) return { ok: true, message: 'No changes' }

  if (('pricing_tier_id' in changes || 'payment_terms' in changes) && admin.role !== 'admin' && admin.role !== 'developer') {
    const settings = await getPricingSettings().catch(() => null)
    // Can't read the rule: refuse rather than guess.
    if (!settings) return { ok: false, error: 'Could not check who may change tiers and terms. Try again.' }
    if (settings.account_terms_admin_only) return { ok: false, error: 'Only an Admin can change a contractor’s pricing tier or payment terms. Ask an Admin, or change just the sales rep.' }
  }

  if (tierId && tierId !== before.pricing_tier_id) {
    const { data: tier } = await db.from('pricing_tiers').select('id').eq('id', tierId).eq('audience', 'contractor').eq('active', true).maybeSingle()
    if (!tier) return { ok: false, error: 'That pricing tier isn’t available. Refresh the page.' }
  }
  if (repId && repId !== before.rep_id) {
    const { data: rep } = await db.from('sales_reps').select('id').eq('id', repId).eq('is_active', true).maybeSingle()
    if (!rep) return { ok: false, error: 'That sales rep isn’t active. Refresh the page.' }
  }

  // Names for the log line, so it reads without looking ids up.
  const ids = (key: string) => changes[key]?.filter((v): v is string => typeof v === 'string') ?? []
  const [tiers, reps] = await Promise.all([
    ids('pricing_tier_id').length ? db.from('pricing_tiers').select('id, name').in('id', ids('pricing_tier_id')) : null,
    ids('rep_id').length ? db.from('sales_reps').select('id, name').in('id', ids('rep_id')) : null,
  ])
  const nameOf = (rows: { data: unknown } | null, id: unknown) => ((rows?.data ?? []) as { id: string; name: string }[]).find((r) => r.id === id)?.name ?? (id ? 'a removed one' : 'none')
  const parts = [
    'pricing_tier_id' in changes && `pricing tier ${nameOf(tiers, before.pricing_tier_id)} → ${nameOf(tiers, tierId)}`,
    'payment_terms' in changes && `payment ${before.payment_terms} → ${terms}`,
    'rep_id' in changes && `sales rep ${nameOf(reps, before.rep_id)} → ${nameOf(reps, repId)}`,
  ].filter(Boolean)
  const who = before.company?.trim() || [before.first_name, before.last_name].filter(Boolean).join(' ') || 'a contractor'

  // Only what this save changes, only if nobody changed it since it was read, and logged in the
  // same step (lib/pricing/audited). Not updated_at: the details editor on the same page resets
  // when that changes.
  const now: Record<string, unknown> = { pricing_tier_id: tierId, rep_id: repId, payment_terms: terms }
  const was: Record<string, unknown> = { pricing_tier_id: before.pricing_tier_id, rep_id: before.rep_id, payment_terms: before.payment_terms }
  const keys = Object.keys(changes)
  const saved = await savePricingChange({
    table: 'contractors',
    id: contractorId,
    patch: Object.fromEntries(keys.map((k) => [k, now[k]])),
    expected: Object.fromEntries(keys.map((k) => [k, was[k]])),
    log: { actor_email: admin.email, actor_name: admin.name, subject: 'contractor', subject_id: contractorId, summary: `${who}: ${parts.join('; ')}`, changes },
  })
  if (saved === 'conflict') return { ok: false, error: 'Someone else changed this contractor’s account just now. Refresh the page to see it, then make your change again.' }
  if (saved === 'error') return { ok: false, error: 'Could not save. Try again.' }
  revalidatePath('/portal/admin/pricing')
  refresh(contractorId)
  return { ok: true, message: 'Saved' }
}
