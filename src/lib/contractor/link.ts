import { createAdminClient } from '@/lib/supabase/admin'
import { emailProven, sessionTrusted, type ProUser } from '@/lib/pro/auth'
import { logContractorActivity } from './activity'
import { releaseAutoCompany } from './provision'
import { carryOnboarding, snapshotOnboarding } from '@/lib/onboarding/carry'
import type { MemberRow } from './types'

/**
 * Bringing Pro Hub accounts over to contractors. An account is linked to a
 * contractor as its owner only when the account's email is exactly the email
 * on exactly one contractor record, and that contractor has no owner yet. The
 * account has opened a link sent to that email (emailProven), so it is that
 * contractor.
 * Weaker matches (a shared Shopify customer, phone or company name) are never
 * enough to hand someone a company: staff add those people by hand. This only
 * ever adds a contractor_members row: it never changes or deletes an account,
 * its orders or its warranties.
 */

const MEMBER_COLS = 'pro_user_id, contractor_id, role, status, title, invited_by, created_at, updated_at'

type Account = Pick<ProUser, 'id' | 'email' | 'display_name' | 'shopify_customer_id' | 'password_hash' | 'password_set_at' | 'session_via'>

function personName(user: Pick<ProUser, 'display_name' | 'email'>): string {
  return user.display_name?.trim() || user.email || 'Team member'
}

export type MatchResult =
  | { kind: 'match'; contractorId: string }
  | { kind: 'none' }
  | { kind: 'several' }
  /** The contractor already has an owner: their owner adds people from Team. */
  | { kind: 'has_owner'; contractorId: string }

/**
 * Contractors whose email is exactly this one (any case). PostgREST treats `*`
 * in a like pattern as a wildcard, so such emails never match, and every row
 * is checked for exact equality after the query.
 */
export async function contractorsWithEmail(email: string | null | undefined): Promise<string[]> {
  const wanted = email?.trim().toLowerCase()
  // `*` can't be escaped for PostgREST; `%` and `_` can (real emails may contain `_`).
  if (!wanted || wanted.includes('*')) return []
  const { data } = await createAdminClient()
    .from('contractors')
    .select('id, email, import_key')
    .ilike('email', wanted.replace(/[\\%_]/g, '\\$&'))
    .limit(5)
  // A Pro account's own automatic company (provision.ts) isn't a contractor on the list.
  return (data ?? [])
    .filter((r) => String(r.email ?? '').trim().toLowerCase() === wanted && !String(r.import_key ?? '').startsWith('auto:'))
    .map((r) => r.id as string)
}

/** Which contractor this account is, if any (see above). */
export async function matchContractor(user: Account): Promise<MatchResult> {
  const ids = await contractorsWithEmail(user.email)
  if (!ids.length) return { kind: 'none' }
  if (ids.length > 1) return { kind: 'several' }
  // Only an account that has proved it controls the email (opened a link sent to it) is that
  // contractor, and only through a session (or, for staff's sync, a password) that came from such a
  // proof: before 2026-11 sign-up could set a stranger's password on an email (sessionTrusted).
  if (!(await emailProven(user.email)) || !sessionTrusted(user)) return { kind: 'none' }
  if (await wasRemoved(ids[0], user.id)) return { kind: 'none' }
  return (await hasActiveOwner(ids[0])) ? { kind: 'has_owner', contractorId: ids[0] } : { kind: 'match', contractorId: ids[0] }
}

/**
 * "Has an owner", the one meaning used everywhere (claims, Forgot password
 * activation, View as, the admin's lists): an owner who is active. An owner
 * who is only invited hasn't taken the company yet, and one whose access is
 * off doesn't run it.
 */
export async function hasActiveOwner(contractorId: string): Promise<boolean> {
  const { count, error } = await createAdminClient()
    .from('contractor_members')
    .select('pro_user_id', { count: 'exact', head: true })
    .eq('contractor_id', contractorId)
    .eq('role', 'owner')
    .eq('status', 'active')
  if (error) throw new Error(`contractor_members: ${error.message}`)
  return Boolean(count)
}

/** Whether this account was taken off this contractor's team (and not invited back since). */
async function wasRemoved(contractorId: string, proUserId: string): Promise<boolean> {
  const { count, error } = await createAdminClient()
    .from('contractor_member_removals')
    .select('pro_user_id', { count: 'exact', head: true })
    .eq('contractor_id', contractorId)
    .eq('pro_user_id', proUserId)
  // Before migration 050 there's no record of removals.
  if (error) return false
  return Boolean(count)
}

const missingFunction = (e: { code?: string } | null) => e?.code === 'PGRST202' || e?.code === '42883'


/**
 * Adds the account to the contractor as its owner. Returns the new row, or
 * null when the account is already on a team (someone linked it first), the
 * contractor got an active owner meanwhile, or the account was taken off
 * this team.
 */
export async function linkAsOwner(user: Account, contractorId: string, via: 'sign_in' | 'staff_sync', staff?: string): Promise<MemberRow | null> {
  const db = createAdminClient()
  // One locked step in the database: no active owner, not taken off this team, then the row
  // (claim_contractor_owner, migration 050), so a claim and staff adding an owner can't both land.
  const { data: outcome, error: claimError } = await db.rpc('claim_contractor_owner', { p_user: user.id, p_contractor: contractorId })
  let data: MemberRow | null = null
  if (!claimError) {
    if (outcome !== 'linked') return null
    const { data: row } = await db.from('contractor_members').select(MEMBER_COLS).eq('pro_user_id', user.id).eq('contractor_id', contractorId).maybeSingle<MemberRow>()
    data = row
  } else if (missingFunction(claimError)) {
    // Migration 050 isn't applied yet: the old insert.
    const { data: row, error } = await db
      .from('contractor_members')
      .insert({ pro_user_id: user.id, contractor_id: contractorId, role: 'owner', status: 'active' })
      .select(MEMBER_COLS)
      .maybeSingle<MemberRow>()
    if (error) {
      if (error.code !== '23505') console.error('[contractor-link] link failed', error.message)
      return null
    }
    data = row
  } else {
    console.error('[contractor-link] claim failed', claimError.message)
    return null
  }
  if (data) {
    const name = personName(user)
    await logContractorActivity(contractorId, {
      actorId: via === 'sign_in' ? user.id : null,
      actorName: via === 'sign_in' ? name : `${staff || 'Crazy Seal'} (Crazy Seal)`,
      actorRole: via === 'sign_in' ? 'owner' : 'crazy_seal',
      entity: 'team',
      entityId: user.id,
      action: 'create',
      summary:
        via === 'sign_in'
          ? `${name} opened the contractor portal with their Pro Portal account`
          : `${name}’s Pro Portal account was brought over to the portal as owner`,
    })
  }
  return data
}

export interface SyncReport {
  linked: { email: string; contractorId: string }[]
  alreadyOnTeam: number
  noMatch: number
  several: string[]
  hasOwner: string[]
}

/**
 * Links every Pro Hub account that isn't on a team yet to its matching
 * contractor (see above). Safe to run again: linked accounts are skipped.
 */
export async function syncProAccounts(staff: string): Promise<SyncReport> {
  const db = createAdminClient()
  const report: SyncReport = { linked: [], alreadyOnTeam: 0, noMatch: 0, several: [], hasOwner: [] }
  const { data: users, error } = await db.from('pro_users').select('*').order('created_at')
  if (error) throw new Error(`pro_users: ${error.message}`)
  const { data: members } = await db.from('contractor_members').select('pro_user_id, contractor_id')
  const onTeam = new Set((members ?? []).map((m) => m.pro_user_id as string))

  const { data: autos } = await db.from('contractors').select('id').like('import_key', 'auto:%')
  const autoIds = new Set(((autos ?? []) as { id: string }[]).map((a) => a.id))
  const teamOf = new Map(((members ?? []) as { pro_user_id: string; contractor_id?: string }[]).map((m) => [m.pro_user_id, m.contractor_id ?? '']))

  for (const user of (users ?? []) as Account[]) {
    const onAuto = autoIds.has(teamOf.get(user.id) ?? '')
    if (onTeam.has(user.id) && !onAuto) {
      report.alreadyOnTeam++
      continue
    }
    const match = await matchContractor(user)
    // Someone who only owns their automatic company moves to their real contractor record when it's still empty.
    if (onAuto) {
      const autoId = teamOf.get(user.id) ?? ''
      // Getting started done on the automatic company goes with them, as on their own sign-in: read before the release deletes it (best effort).
      const onboarding = match.kind === 'match' && autoId ? await snapshotOnboarding(autoId) : null
      if (match.kind === 'match' && (await releaseAutoCompany(user.id)) && (await linkAsOwner(user, match.contractorId, 'staff_sync', staff))) {
        await carryOnboarding(onboarding, match.contractorId)
        report.linked.push({ email: user.email, contractorId: match.contractorId })
      } else report.alreadyOnTeam++
      continue
    }
    if (match.kind === 'none') report.noMatch++
    else if (match.kind === 'several') report.several.push(user.email)
    else if (match.kind === 'has_owner') report.hasOwner.push(user.email)
    else if (await linkAsOwner(user, match.contractorId, 'staff_sync', staff)) report.linked.push({ email: user.email, contractorId: match.contractorId })
  }
  return report
}
