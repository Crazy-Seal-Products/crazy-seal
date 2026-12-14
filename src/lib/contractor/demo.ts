import { createHash, randomBytes } from 'crypto'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * A brand-new contractor, on demand, for staff to walk through the portal
 * from the very start: View as's "New contractor demo" (the owner's request
 * of 2026-12-14, for sales reps showing contractors what they get while
 * onboarding them, and to check that first-day experience end to end).
 *
 * Each press starts over. The staff member's last demo is deleted with
 * everything done in it (its quotes, then the company, which takes its team,
 * jobs, customers, roofs and activity with it, then its login), and a new
 * company and owner login are made with new ids. Everything a browser
 * remembers is kept per login and company (the intro, the tour, simple or
 * View all, folded menu groups), so new ids make all of that new too.
 *
 * What marks a demo, without a migration:
 * - the company: import_key 'demo:<staff email>' (contractors.import_key is
 *   unique, so each staff member has at most one), never listed publicly;
 * - its login: an address at demo.crazyseal.invalid. ".invalid" can never
 *   receive mail (RFC 2606), sendEmail refuses it, nobody can sign in with
 *   it (no password, and its sign-in links can't be delivered), and it
 *   matches no Shopify customer or contractor email.
 *
 * Nothing leaves a demo: everything that would reach a real person or
 * system is refused (demoRefusal): team invites, orders (Shopify checkout or
 * an order on terms), warranty filings, support messages, Crazy Curtis
 * handing a chat to staff, and a quote's specialist request. Admin lists
 * leave demos out (listAdminContractors, the dealer and account lists, View
 * as, Quotes).
 */

export const DEMO_KEY_PREFIX = 'demo:'
export const DEMO_EMAIL_DOMAIN = 'demo.crazyseal.invalid'
export const DEMO_COMPANY = 'Sample Roofing Co.'
const DEMO_FIRST = 'Sam'
const DEMO_LAST = 'Sample'

/** What a demo says when asked to do something that would reach the outside world. */
export const DEMO_REFUSAL = 'This is a demo company, so nothing leaves it: no emails, orders, warranties or messages to Crazy Seal. A real account does this for real.'

export function isDemoKey(key: string | null | undefined): boolean {
  return Boolean(key?.startsWith(DEMO_KEY_PREFIX))
}

/** A demo company (by its import_key). */
export function isDemoContractor(c: { import_key?: string | null } | null | undefined): boolean {
  return isDemoKey(c?.import_key)
}

/** A demo login, or any address on the never-deliverable ".invalid" domain. */
export function isDemoEmail(email: string | null | undefined): boolean {
  const e = String(email ?? '').trim().toLowerCase()
  return e.endsWith(`@${DEMO_EMAIL_DOMAIN}`) || e.endsWith('.invalid')
}

/** DEMO_REFUSAL when this company or login is a demo, else null. */
export function demoRefusal(who: { contractor?: { import_key?: string | null } | null; email?: string | null } | null | undefined): string | null {
  return who && (isDemoContractor(who.contractor) || isDemoEmail(who.email)) ? DEMO_REFUSAL : null
}

/** The import_key of a staff member's demo company. */
export function demoKeyFor(staffEmail: string): string {
  return `${DEMO_KEY_PREFIX}${staffEmail.trim().toLowerCase()}`
}

/** The start of a staff member's demo login addresses (so a login left over from a failed start is found too). */
function loginPrefixFor(staffEmail: string): string {
  return createHash('sha256').update(staffEmail.trim().toLowerCase()).digest('hex').slice(0, 10)
}

/** Whether this company is a demo (one lookup), for code that has only its id: invites, checkout, staff requests. */
export async function isDemoCompanyId(id: string | null | undefined): Promise<boolean> {
  if (!id) return false
  const { data, error } = await createAdminClient().from('contractors').select('import_key').eq('id', id).maybeSingle<{ import_key: string | null }>()
  // Can't tell: say yes, so nothing leaves on a guess (the caller refuses, and the person tries again).
  if (error) return true
  return isDemoKey(data?.import_key)
}

/** Ids of every demo company, for admin lists that leave them out. */
export async function demoContractorIds(): Promise<string[]> {
  const { data, error } = await createAdminClient().from('contractors').select('id, import_key').like('import_key', `${DEMO_KEY_PREFIX}%`).limit(1000)
  if (error) throw new Error(`contractors: ${error.message}`)
  return ((data ?? []) as { id: string; import_key: string | null }[]).filter((c) => isDemoKey(c.import_key)).map((c) => c.id)
}

/**
 * Deletes a staff member's demo and everything in it. Only ever rows marked
 * as a demo: the company by its demo import_key, logins by their demo
 * address. Order matters: quotes first (they'd outlive the company, their
 * contractor_id set to null), then the company (its team, jobs, customers,
 * roofs, documents, activity go with it: ON DELETE CASCADE, and 050's team
 * guard lets a company's own seats go with it), then its logins (their
 * sessions go with them).
 */
export async function clearDemo(staffEmail: string): Promise<{ companies: number; logins: number }> {
  const db = createAdminClient()
  const key = demoKeyFor(staffEmail)
  const { data: companies, error } = await db.from('contractors').select('id, import_key').eq('import_key', key)
  if (error) throw new Error(`contractors: ${error.message}`)
  const ids = ((companies ?? []) as { id: string; import_key: string | null }[]).filter((c) => isDemoKey(c.import_key)).map((c) => c.id)

  const [seats, leftovers] = await Promise.all([
    ids.length ? db.from('contractor_members').select('pro_user_id').in('contractor_id', ids) : Promise.resolve({ data: [], error: null }),
    db.from('pro_users').select('id, email').like('email', `${loginPrefixFor(staffEmail)}.%@${DEMO_EMAIL_DOMAIN}`),
  ])
  if (seats.error) throw new Error(`contractor_members: ${seats.error.message}`)
  if (leftovers.error) throw new Error(`pro_users: ${leftovers.error.message}`)
  const logins = new Set<string>([
    ...((seats.data ?? []) as { pro_user_id: string }[]).map((s) => s.pro_user_id),
    ...((leftovers.data ?? []) as { id: string }[]).map((u) => u.id),
  ])

  if (ids.length) {
    const quotes = await db.from('quotes').delete().in('contractor_id', ids)
    if (quotes.error) throw new Error(`quotes: ${quotes.error.message}`)
    const gone = await db.from('contractors').delete().in('id', ids).like('import_key', `${DEMO_KEY_PREFIX}%`)
    if (gone.error) throw new Error(`contractors: ${gone.error.message}`)
  }
  if (logins.size) {
    // A real login someone added to a demo's team stays: only demo addresses are deleted.
    const gone = await db.from('pro_users').delete().in('id', [...logins]).like('email', `%@${DEMO_EMAIL_DOMAIN}`)
    if (gone.error) throw new Error(`pro_users: ${gone.error.message}`)
  }
  return { companies: ids.length, logins: logins.size }
}

export interface DemoAccount {
  proUserId: string
  contractorId: string
  email: string
}

/**
 * A fresh demo for this staff member: their last one deleted, then a new
 * company (hidden from the public, Crazy Seal's default prices and card
 * payment, like any new contractor) and its owner login, active, with new
 * ids. If any step fails, whatever was made is deleted again.
 */
export async function freshDemo(staffEmail: string): Promise<DemoAccount> {
  await clearDemo(staffEmail)
  const db = createAdminClient()
  const tag = randomBytes(4).toString('hex')
  const prefix = loginPrefixFor(staffEmail)
  const email = `${prefix}.${tag}@${DEMO_EMAIL_DOMAIN}`

  const { data: user, error } = await db
    .from('pro_users')
    .insert({ email, display_name: `${DEMO_FIRST} ${DEMO_LAST}`, business_name: DEMO_COMPANY })
    .select('id')
    .single<{ id: string }>()
  if (error || !user) throw new Error(`pro_users insert: ${error?.message ?? 'no row'}`)

  try {
    const { data: company, error: cError } = await db
      .from('contractors')
      .insert({
        slug: `demo-${prefix}-${tag}`,
        company: DEMO_COMPANY,
        first_name: DEMO_FIRST,
        last_name: DEMO_LAST,
        email,
        is_listed: false,
        import_key: demoKeyFor(staffEmail),
        source: 'admin',
        notes: 'A demo for View as’s “New contractor demo”: deleted and made again each time it is pressed. Never listed.',
      })
      .select('id')
      .single<{ id: string }>()
    if (cError || !company) throw new Error(`contractors insert: ${cError?.message ?? 'no row'}`)
    const { error: mError } = await db.from('contractor_members').insert({ pro_user_id: user.id, contractor_id: company.id, role: 'owner', status: 'active' })
    if (mError) throw new Error(`contractor_members insert: ${mError.message}`)
    return { proUserId: user.id, contractorId: company.id, email }
  } catch (err) {
    await clearDemo(staffEmail).catch((e) => console.error('[demo] cleaning up a failed start', e))
    throw err
  }
}
