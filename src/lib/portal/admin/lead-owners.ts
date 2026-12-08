import { cache } from 'react'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPortalAdmin, type PortalAdmin } from './auth'
import { memo } from './cache'
import { initials, type OwnerRef } from './lead-stages'
import { normalizeRole } from './sections'

/**
 * Who can own a lead (migration 058): an active staff login with the Sales
 * rep role. The owner is `leads.owner_staff_id`, the rep's `staff.id` (their
 * admin login), not their row on the Sales reps roster.
 *
 *   - Sales reps claim unclaimed leads for themselves and release their own.
 *   - Admins and Developers assign, reassign and unassign any lead.
 *   - Staff (and anyone else with Leads) see the owner but can't change it.
 *
 * Who may do which is checked here, in the server actions (see
 * ./lead-actions). The database function lead_set_owner then makes each
 * change safe against the others: a claim only while nobody has the lead, a
 * release only by its owner, an assignment only over the owner the admin
 * saw, and an owner only ever an active Sales rep.
 */

/** The column, for other code that reads a lead's owner (the sales rep's day page). */
export const LEAD_OWNER_COLUMN = 'owner_staff_id'

interface StaffLite {
  id: string
  name: string
  email: string
  role: string | null
  active: boolean
}

/** Every staff login, active or not, for naming owners. Kept a minute; changes to who's a rep are rare. */
export function allStaff(): Promise<StaffLite[]> {
  return memo('lead-staff', 60_000, async () => {
    const { data, error } = await createAdminClient().from('staff').select('id, name, email, role, is_active')
    if (error) throw new Error(`staff: ${error.message}`)
    return (data ?? []).map((s) => ({
      id: String(s.id),
      name: (s.name as string | null)?.trim() || String(s.email ?? '').split('@')[0] || 'Someone',
      email: String(s.email ?? '').toLowerCase(),
      role: (s.role as string | null) ?? null,
      // As sign-in and the database's lead_rep(): only TRUE counts as active (the column allows NULL).
      active: s.is_active === true,
    }))
  })
}

const isRepRow = (s: StaffLite) => s.active && normalizeRole(s.role) === 'sales_rep'

const toRef = (s: StaffLite): OwnerRef => ({ id: s.id, name: s.name, initials: initials(s.name), active: isRepRow(s) })

/** The active Sales reps, by name: who a lead can be assigned to. */
export async function salesReps(): Promise<OwnerRef[]> {
  return (await allStaff())
    .filter(isRepRow)
    .map(toRef)
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** Every login by id, for showing whoever owns a lead now. */
export async function ownerMap(): Promise<Map<string, OwnerRef>> {
  return new Map((await allStaff()).map((s) => [s.id, toRef(s)]))
}

/**
 * The signed-in admin's own staff id (read fresh once per request), or null
 * for a backup login from PORTAL_ADMIN_USERS, which has no staff row.
 */
export const getMyStaffId = cache(async (): Promise<string | null> => {
  const admin = await getPortalAdmin()
  if (!admin || admin.via !== 'staff') return null
  const { data, error } = await createAdminClient().from('staff').select('id, email').eq('is_active', true)
  if (error) throw new Error(`staff: ${error.message}`)
  const me = (data ?? []).find((s) => String(s.email ?? '').toLowerCase() === admin.email.toLowerCase())
  return me ? String(me.id) : null
})

/** For other pages that list "my leads" (a lead's owner is a staff id). */
export const getMyLeadOwnerId = getMyStaffId

/** Sales reps claim and release leads. */
export function claimsLeads(admin: Pick<PortalAdmin, 'role'>): boolean {
  return admin.role === 'sales_rep'
}

/** Admins and Developers assign leads to reps. */
export function assignsLeads(admin: Pick<PortalAdmin, 'role'>): boolean {
  return admin.role === 'admin' || admin.role === 'developer'
}

/** What the signed-in admin may do with lead owners, for the pages. */
export interface LeadPermissions {
  /** Migration 058 is applied: owners, history and the new stages work. */
  ready: boolean
  myStaffId: string | null
  /** A Sales rep with a staff login: can claim and release. */
  canClaim: boolean
  /** An Admin or Developer: can assign anyone. */
  canAssign: boolean
  /** A Sales rep changes only their own leads and unclaimed ones. */
  limitedToOwn: boolean
  canEditSettings: boolean
}

export async function leadPermissions(admin: PortalAdmin, ready: boolean): Promise<LeadPermissions> {
  const myStaffId = ready ? await getMyStaffId().catch(() => null) : null
  const rep = claimsLeads(admin)
  return {
    ready,
    myStaffId,
    canClaim: ready && rep && Boolean(myStaffId),
    canAssign: ready && assignsLeads(admin),
    limitedToOwn: rep,
    canEditSettings: assignsLeads(admin),
  }
}

/** Whether someone limited to their own leads may change this one (theirs, or nobody's). */
export function mayWorkLead(perms: Pick<LeadPermissions, 'limitedToOwn' | 'myStaffId'>, ownerId: string | null): boolean {
  return !perms.limitedToOwn || !ownerId || ownerId === perms.myStaffId
}
