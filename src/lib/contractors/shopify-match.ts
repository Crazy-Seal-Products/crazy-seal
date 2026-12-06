/**
 * Which Shopify customers are which contractor (a row of the contractors
 * table). Used by the Shopify sync (./shopify-sync), which consolidates the
 * Shopify dealer roster into contractors, and by the admin's Contractors page.
 * Plain module with no imports, so the sync script can load it too.
 *
 * A customer already linked to a contractor stays with them. Otherwise the
 * sync looks for a match, from the strongest kind down: the same email
 * (theirs, or their Pro Hub account's), the same 10-digit phone, the same
 * company in a state the contractor covers, and for Shopify dealers only, the
 * same name in a state the contractor covers. A customer with no state on
 * file passes the state checks. The first kind that finds anyone decides.
 *
 * Only a verified email links by itself. A link shows that customer's orders
 * in the contractor's portal and counts them toward the contractor's
 * order-count discount, so it has to rest on something only the right person
 * controls. An email does: the contractor's is set by Crazy Seal staff, a Pro
 * Hub account's is proven by its sign-in link, and Shopify says whether the
 * customer's is verified. A phone or a company name doesn't: a contractor can
 * set their own phone from "Your page", and the company on a Shopify record
 * is whatever the buyer typed at checkout, so either could be made to match a
 * stranger's. Those matches, name matches, and an email Shopify hasn't
 * verified go to the list an admin links by hand (`ambiguous`), with the
 * candidates and the kind of match.
 *
 * Two or more contractors with the same verified email are the same person
 * listed in more than one state: they are narrowed to those in the customer's
 * state, then those with the customer's name, and the first listed gets it.
 * A contractor never gets a customer an admin unlinked from them.
 *
 * Shopify dealers (customers tagged Dealer, Pro or Professional, or with an
 * order tagged Dealer) who match no contractor become new contractors. Those
 * who share a verified email become one contractor with all of them linked.
 * One who only shares a phone, company, or name and state with another new
 * dealer is held back (`held`): once the sync has added the first, the next
 * sync lists the held one against it for an admin to link by hand.
 */

export interface MatchContractor {
  id: string
  email: string | null
  phone: string | null
  company: string | null
  first_name: string | null
  goes_by: string | null
  last_name: string | null
  state: string | null
  service_states: string[] | null
  shopify_customer_ids: string[] | null
  unlinked_customer_ids: string[] | null
  created_at: string
}

export interface MatchCustomer {
  shopify_id: string
  email: string | null
  phone: string | null
  first_name: string | null
  last_name: string | null
  company: string | null
  /** Their default address's 2-letter state. */
  province: string | null
  /** Whether Shopify has verified their email. Anything but true counts as unverified. */
  verified_email?: boolean | null
}

export interface MatchAccount {
  email: string
  shopify_customer_id: string | null
}

export type MatchHow = 'email' | 'phone' | 'company' | 'name'

export interface ShopifyPlan {
  /** New links, customer to contractor. */
  links: { contractorId: string; customerId: string; how: MatchHow }[]
  /** Shopify dealers who match no contractor, grouped by person: each group becomes a new contractor. */
  adds: string[][]
  /**
   * Customers an admin links by hand: matched by phone, company or name, by
   * an email Shopify hasn't verified, or matching several contractors equally
   * well. `how` is the kind of match that found the candidates.
   */
  ambiguous: { customerId: string; contractorIds: string[]; how: MatchHow }[]
  /**
   * Shopify dealers who match no contractor and share only a phone, company
   * or name with a dealer this sync is adding: not added, so the next sync
   * lists them against that new contractor for an admin.
   */
  held: string[][]
}

/** An order the sales team tagged "Dealer". */
export const isDealerOrderTags = (tags: string[] | null) => (tags ?? []).some((t) => t.trim().toLowerCase() === 'dealer')

const low = (v: string | null | undefined) => (v ?? '').trim().toLowerCase()

export function phoneKey(v: string | null | undefined): string | null {
  const digits = (v ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')
  return digits.length === 10 ? digits : null
}

const NOT_A_COMPANY = new Set(['', 'na', 'none', 'self', 'home', 'personal', 'private', 'individual', 'rv', 'test'])

export function companyKey(v: string | null | undefined): string | null {
  const key = low(v)
    .replace(/&/g, ' and ')
    .replace(/\b(llc|l\.l\.c|inc|co|corp|corporation|company|ltd|pllc)\b\.?/g, ' ')
    .replace(/[^a-z0-9]+/g, '')
  return NOT_A_COMPANY.has(key) || key.length < 4 ? null : key
}

function nameKey(first: string | null | undefined, last: string | null | undefined): string | null {
  const f = low(first).replace(/\s+/g, ' ')
  const l = low(last).replace(/\s+/g, ' ')
  return f && l ? `${f} ${l}` : null
}

/** A phone shared by more customers than this is an office or a placeholder, not one contractor. */
const SHARED_PHONE = 5

export function planShopifySync({
  contractors,
  customers,
  accounts,
  roster,
  noNewLinks,
}: {
  contractors: MatchContractor[]
  customers: MatchCustomer[]
  accounts: MatchAccount[]
  /** Shopify ids of the dealer roster: customers Shopify marks as dealers. */
  roster: Set<string>
  /**
   * Contractors that keep the customers already linked to them but are never
   * matched to new ones: a Pro account's own automatic company, whose phone
   * and company come from a Shopify record any buyer controls.
   */
  noNewLinks?: Set<string>
}): ShopifyPlan {
  const linked = new Set(contractors.flatMap((d) => d.shopify_customer_ids ?? []))
  const order = [...contractors].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
  const index = (keys: (d: MatchContractor) => (string | null)[]) => {
    const map = new Map<string, MatchContractor[]>()
    for (const d of order) {
      if (noNewLinks?.has(d.id)) continue
      for (const k of new Set(keys(d))) if (k) map.set(k, [...(map.get(k) ?? []), d])
    }
    return map
  }
  const byEmail = index((d) => [low(d.email) || null])
  const byPhone = index((d) => [phoneKey(d.phone)])
  const byCompany = index((d) => [companyKey(d.company)])
  const byName = index((d) => [nameKey(d.first_name, d.last_name), nameKey(d.goes_by, d.last_name)])

  const accountEmails = new Map<string, string[]>()
  for (const a of accounts) {
    if (!a.shopify_customer_id) continue
    accountEmails.set(a.shopify_customer_id, [...(accountEmails.get(a.shopify_customer_id) ?? []), low(a.email)])
  }
  const phoneUse = new Map<string, number>()
  for (const c of customers) {
    const p = phoneKey(c.phone)
    if (p) phoneUse.set(p, (phoneUse.get(p) ?? 0) + 1)
  }

  const plan: ShopifyPlan = { links: [], adds: [], ambiguous: [], held: [] }
  const unmatched: MatchCustomer[] = []
  for (const c of customers) {
    if (linked.has(c.shopify_id)) continue
    const state = (c.province ?? '').toUpperCase()
    const covers = (d: MatchContractor) => !state || d.state === state || (d.service_states ?? []).includes(state)
    const allowed = (ds: MatchContractor[] | undefined) => (ds ?? []).filter((d) => !(d.unlinked_customer_ids ?? []).includes(c.shopify_id))
    const phone = phoneKey(c.phone)
    const name = nameKey(c.first_name, c.last_name)

    // The one email proven to be this customer's: their own, while Shopify verifies it. A Pro Hub
    // account that saved this customer's id proves nothing about the customer by itself (the id
    // may have been saved from an address Shopify never verified, or no longer does).
    const provenEmail = c.verified_email === true ? low(c.email) : ''
    const byProvenEmail = provenEmail ? allowed(byEmail.get(provenEmail)) : []
    // Other emails still point staff at a candidate; they just can't link by themselves: the
    // customer's own when Shopify hasn't verified it, and those of accounts that saved its id.
    const unprovenEmails = [...new Set([provenEmail ? '' : low(c.email), ...(accountEmails.get(c.shopify_id) ?? [])])].filter((e) => e && e !== provenEmail)
    const byUnprovenEmail = allowed(unprovenEmails.flatMap((e) => byEmail.get(e) ?? []))

    const tiers: [MatchHow, MatchContractor[], boolean][] = [
      ['email', byProvenEmail, true],
      ['email', byUnprovenEmail, false],
      ['phone', phone && (phoneUse.get(phone) ?? 0) <= SHARED_PHONE ? allowed(byPhone.get(phone)) : [], false],
      ['company', allowed(byCompany.get(companyKey(c.company) ?? '')).filter(covers), false],
      ['name', roster.has(c.shopify_id) && name ? allowed(byName.get(name)).filter(covers) : [], false],
    ]

    let decided = false
    for (const [how, found, proven] of tiers) {
      const unique = [...new Map(found.map((d) => [d.id, d])).values()]
      if (!unique.length) continue
      decided = true
      let pick = unique
      if (pick.length > 1 && state && pick.some(covers)) pick = pick.filter(covers)
      if (pick.length > 1 && name && pick.some((d) => byName.get(name)?.includes(d))) pick = pick.filter((d) => byName.get(name)?.includes(d))
      // Only a proven email that fits exactly one contractor links without a person looking at it.
      if (proven && pick.length === 1) plan.links.push({ contractorId: pick[0].id, customerId: c.shopify_id, how })
      else plan.ambiguous.push({ customerId: c.shopify_id, contractorIds: pick.map((d) => d.id), how })
      break
    }
    if (!decided && roster.has(c.shopify_id)) unmatched.push(c)
  }
  const { adds, held } = groupNewDealers(unmatched, (p) => (phoneUse.get(p) ?? 0) <= SHARED_PHONE)
  plan.adds = adds
  plan.held = held
  return plan
}

/**
 * Unmatched Shopify dealers as the contractors to add. Records with the same
 * verified email are one person: one group, one new contractor. A group that
 * only shares a phone, company, or name and state with a group already being
 * added is held instead of merged into it or added as a duplicate.
 */
function groupNewDealers(customers: MatchCustomer[], phoneIsPersonal: (phone: string) => boolean): { adds: string[][]; held: string[][] } {
  const groups = new Map<string, MatchCustomer[]>()
  for (const c of customers) {
    const key = c.verified_email === true && low(c.email) ? `e:${low(c.email)}` : `id:${c.shopify_id}`
    groups.set(key, [...(groups.get(key) ?? []), c])
  }
  const softKeys = (group: MatchCustomer[]) =>
    group.flatMap((c) => {
      const name = nameKey(c.first_name, c.last_name)
      const phone = phoneKey(c.phone)
      return [
        // An unverified email is a soft key too: it suggests the same person without proving it.
        c.verified_email !== true && low(c.email) ? `e:${low(c.email)}` : null,
        phone && phoneIsPersonal(phone) ? `p:${phone}` : null,
        companyKey(c.company) ? `c:${companyKey(c.company)}` : null,
        name && c.province ? `n:${name}:${c.province.toUpperCase()}` : null,
      ].filter((k): k is string => Boolean(k))
    })
  const adds: string[][] = []
  const held: string[][] = []
  const taken = new Set<string>()
  for (const [key, group] of groups) {
    // A verified-email group also claims its email, so an unverified record with that email is held.
    const keys = [...softKeys(group), ...(key.startsWith('e:') ? [key] : [])]
    if (keys.some((k) => taken.has(k))) held.push(group.map((c) => c.shopify_id))
    else {
      adds.push(group.map((c) => c.shopify_id))
      for (const k of keys) taken.add(k)
    }
  }
  return { adds, held }
}
