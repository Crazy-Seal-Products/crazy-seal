import { createHash, randomBytes } from 'crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { deleteCompanyUploads } from '@/lib/storage/uploads'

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

/** What a demo check says when it couldn't tell (the lookup failed): refuse, but not with the demo message. */
export const DEMO_UNSURE = 'Something went wrong. Try again in a moment.'

/**
 * For code that has only a company id (invites, checkout, staff emails and
 * requests): DEMO_REFUSAL for a demo company, DEMO_UNSURE when the lookup
 * failed (so nothing leaves on a guess, and a real contractor isn't told
 * they're a demo), else null.
 */
export async function demoCompanyRefusal(id: string | null | undefined): Promise<string | null> {
  if (!id) return null
  const { data, error } = await createAdminClient().from('contractors').select('import_key').eq('id', id).maybeSingle<{ import_key: string | null }>()
  if (error) return DEMO_UNSURE
  return isDemoKey(data?.import_key) ? DEMO_REFUSAL : null
}

/** Ids of every demo login, for admin lists that leave them out (Crazy Curtis chats). */
export async function demoLoginIds(): Promise<string[]> {
  const { data, error } = await createAdminClient().from('pro_users').select('id, email').like('email', `%@${DEMO_EMAIL_DOMAIN}`).limit(1000)
  if (error) throw new Error(`pro_users: ${error.message}`)
  return ((data ?? []) as { id: string; email: string }[]).filter((u) => isDemoEmail(u.email)).map((u) => u.id)
}

/** Ids of every demo company, for admin lists that leave them out. */
export async function demoContractorIds(): Promise<string[]> {
  const { data, error } = await createAdminClient().from('contractors').select('id, import_key').like('import_key', `${DEMO_KEY_PREFIX}%`).limit(1000)
  if (error) throw new Error(`contractors: ${error.message}`)
  return ((data ?? []) as { id: string; import_key: string | null }[]).filter((c) => isDemoKey(c.import_key)).map((c) => c.id)
}

/** A start younger than this is the same press (a double click, two tabs): the second opens the first's demo. */
export const DOUBLE_PRESS_MS = 10_000
/** A demo login on no current demo, older than this, is left over from a start that failed: the next reset deletes it. */
const LEFTOVER_MS = 2 * 60_000
const SETTLE_TRIES = 20
const SETTLE_WAIT_MS = 250

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The staff member's current demo company, if any. */
async function currentDemo(key: string): Promise<{ id: string; created_at: string } | null> {
  const { data, error } = await createAdminClient().from('contractors').select('id, import_key, created_at').eq('import_key', key).maybeSingle<{ id: string; import_key: string | null; created_at: string }>()
  if (error) throw new Error(`contractors: ${error.message}`)
  return data && isDemoKey(data.import_key) ? { id: data.id, created_at: data.created_at } : null
}

/**
 * Deletes a staff member's demo and everything in it. Only ever rows marked
 * as a demo: the company by its demo import_key, logins by their demo
 * address. Order matters: quotes first (they'd outlive the company, their
 * contractor_id set to null), then the company (its team, jobs, customers,
 * roofs, documents, activity go with it: ON DELETE CASCADE, and 050's team
 * guard lets a company's own seats go with it), then any quote one of its
 * logins saved meanwhile (from another tab, between those two steps), then
 * its logins (their sessions and Crazy Curtis chats go with them). The files
 * it uploaded go last, best effort. A login left over from a failed start is
 * deleted once it's a couple of minutes old (a younger one is another press
 * still being made) and on no team (one seated on a company this reset
 * keeps is that company's).
 */
export async function clearDemo(staffEmail: string, opts: { only?: string | null } = {}): Promise<{ companies: string[]; logins: number }> {
  const db = createAdminClient()
  const key = demoKeyFor(staffEmail)
  let q = db.from('contractors').select('id, import_key').eq('import_key', key)
  // `only`: the company the caller saw (null: none). A company made since is another press's, still
  // being built: it isn't this reset's to delete (that press, or the next, opens or replaces it).
  if ('only' in opts) q = q.eq('id', opts.only ?? '00000000-0000-0000-0000-000000000000')
  const { data: companies, error } = await q
  if (error) throw new Error(`contractors: ${error.message}`)
  const ids = ((companies ?? []) as { id: string; import_key: string | null }[]).filter((c) => isDemoKey(c.import_key)).map((c) => c.id)

  const [seats, leftovers] = await Promise.all([
    ids.length ? db.from('contractor_members').select('pro_user_id').in('contractor_id', ids) : Promise.resolve({ data: [], error: null }),
    db
      .from('pro_users')
      .select('id, email')
      .like('email', `${loginPrefixFor(staffEmail)}.%@${DEMO_EMAIL_DOMAIN}`)
      .lt('created_at', new Date(Date.now() - LEFTOVER_MS).toISOString()),
  ])
  if (seats.error) throw new Error(`contractor_members: ${seats.error.message}`)
  if (leftovers.error) throw new Error(`pro_users: ${leftovers.error.message}`)
  const seated = ((seats.data ?? []) as { pro_user_id: string }[]).map((s) => s.pro_user_id)
  // A leftover is a demo login on no team: one still seated on a company this reset keeps (another
  // press's, being made or just made) is that company's, not left over.
  const oldLogins = ((leftovers.data ?? []) as { id: string; email: string }[]).filter((u) => isDemoEmail(u.email)).map((u) => u.id)
  const { data: kept, error: kError } = oldLogins.length ? await db.from('contractor_members').select('pro_user_id, contractor_id').in('pro_user_id', oldLogins) : { data: [], error: null }
  if (kError) throw new Error(`contractor_members: ${kError.message}`)
  const onKeptTeam = new Set(((kept ?? []) as { pro_user_id: string; contractor_id: string }[]).filter((m) => !ids.includes(m.contractor_id)).map((m) => m.pro_user_id))
  // Only the demo's own logins: a real login someone put on its team keeps its account and its quotes.
  const { data: seatedLogins, error: sError } = seated.length ? await db.from('pro_users').select('id, email').in('id', seated) : { data: [], error: null }
  if (sError) throw new Error(`pro_users: ${sError.message}`)
  const logins = new Set<string>([
    ...((seatedLogins ?? []) as { id: string; email: string }[]).filter((u) => isDemoEmail(u.email)).map((u) => u.id),
    ...oldLogins.filter((id) => !onKeptTeam.has(id)),
  ])

  if (ids.length) {
    const quotes = await db.from('quotes').delete().in('contractor_id', ids)
    if (quotes.error) throw new Error(`quotes: ${quotes.error.message}`)
    const gone = await db.from('contractors').delete().in('id', ids).like('import_key', `${DEMO_KEY_PREFIX}%`)
    if (gone.error) throw new Error(`contractors: ${gone.error.message}`)
  }
  if (logins.size) {
    // A quote saved from the old demo between the two deletes above is left with no company: its login's.
    const strays = await db.from('quotes').delete().in('created_by_pro_user', [...logins]).is('contractor_id', null)
    if (strays.error) throw new Error(`quotes: ${strays.error.message}`)
    // Belt and braces: only demo addresses are deleted.
    const gone = await db.from('pro_users').delete().in('id', [...logins]).like('email', `%@${DEMO_EMAIL_DOMAIN}`)
    if (gone.error) throw new Error(`pro_users: ${gone.error.message}`)
  }
  return { companies: ids, logins: logins.size }
}

/** Deletes the files a cleared demo company uploaded (job photos, roof documents, logos). Best effort. */
export async function clearDemoUploads(companyIds: readonly string[]): Promise<void> {
  for (const id of companyIds) await deleteCompanyUploads(id).catch((e) => console.error('[demo] uploads', e))
}

export interface DemoAccount {
  proUserId: string
  contractorId: string
  /** The companies this press deleted, whose uploaded files the caller deletes after answering. */
  cleared: string[]
}

/** The demo another press is making: waits (a few seconds at most) for its owner seat, then opens that one. */
async function settled(companyId: string): Promise<DemoAccount> {
  const db = createAdminClient()
  for (let i = 0; i < SETTLE_TRIES; i++) {
    const { data } = await db
      .from('contractor_members')
      .select('pro_user_id')
      .eq('contractor_id', companyId)
      .eq('role', 'owner')
      .eq('status', 'active')
      .limit(1)
      .maybeSingle<{ pro_user_id: string }>()
    if (data) return { proUserId: data.pro_user_id, contractorId: companyId, cleared: [] }
    await sleep(SETTLE_WAIT_MS)
  }
  throw new Error('the demo another press was making never got its owner')
}

/** Deletes rows this start made, by id (never by key or prefix: those could be another press's). */
async function undo(db: ReturnType<typeof createAdminClient>, made: { company?: string; login?: string }) {
  if (made.company) await db.from('contractors').delete().eq('id', made.company).like('import_key', `${DEMO_KEY_PREFIX}%`)
  if (made.login) await db.from('pro_users').delete().eq('id', made.login).like('email', `%@${DEMO_EMAIL_DOMAIN}`)
}

/**
 * A fresh demo for this staff member: their last one deleted, then a new
 * company (hidden from the public, Crazy Seal's default prices and card
 * payment, like any new contractor) and its owner login, active, with new
 * ids. A second press of the same click (within DOUBLE_PRESS_MS, or two
 * tabs racing) opens the same new demo rather than deleting it: the unique
 * import_key lets only one company per staff member exist, and the press
 * that loses the race opens the winner's. If a step fails, only the rows
 * this start made are deleted again.
 */
export async function freshDemo(staffEmail: string): Promise<DemoAccount> {
  const key = demoKeyFor(staffEmail)
  const existing = await currentDemo(key)
  if (existing && Date.now() - Date.parse(existing.created_at) < DOUBLE_PRESS_MS) return settled(existing.id)
  // Only the demo just seen (or none): one another press makes meanwhile is left to the unique key below.
  const { companies: cleared } = await clearDemo(staffEmail, { only: existing?.id ?? null })
  // From here the old company is gone: whatever happens, its files must go too (nothing finds them later).
  const failed = async (err: Error): Promise<never> => {
    await clearDemoUploads(cleared)
    throw err
  }

  const db = createAdminClient()
  const tag = randomBytes(4).toString('hex')
  const prefix = loginPrefixFor(staffEmail)
  const email = `${prefix}.${tag}@${DEMO_EMAIL_DOMAIN}`
  const { data: user, error } = await db
    .from('pro_users')
    .insert({ email, display_name: `${DEMO_FIRST} ${DEMO_LAST}`, business_name: DEMO_COMPANY })
    .select('id')
    .single<{ id: string }>()
  if (error || !user) return failed(new Error(`pro_users insert: ${error?.message ?? 'no row'}`))

  const { data: company, error: cError } = await db
    .from('contractors')
    .insert({
      slug: `demo-${prefix}-${tag}`,
      company: DEMO_COMPANY,
      first_name: DEMO_FIRST,
      last_name: DEMO_LAST,
      email,
      is_listed: false,
      import_key: key,
      source: 'admin',
      notes: 'A demo for View as’s “New contractor demo”: deleted and made again each time it is pressed. Never listed.',
    })
    .select('id')
    .single<{ id: string }>()
  if (cError || !company) {
    await undo(db, { login: user.id }).catch((e) => console.error('[demo] undo', e))
    // Another press made this staff member's demo at the same moment: open that one.
    if (cError?.code === '23505') {
      const other = await currentDemo(key)
      if (other) return { ...(await settled(other.id).catch(failed)), cleared }
    }
    return failed(new Error(`contractors insert: ${cError?.message ?? 'no row'}`))
  }

  const { error: mError } = await db.from('contractor_members').insert({ pro_user_id: user.id, contractor_id: company.id, role: 'owner', status: 'active' })
  if (mError) {
    await undo(db, { company: company.id, login: user.id }).catch((e) => console.error('[demo] undo', e))
    return failed(new Error(`contractor_members insert: ${mError.message}`))
  }
  return { proUserId: user.id, contractorId: company.id, cleared }
}
