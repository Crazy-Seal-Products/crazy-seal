import type { SupabaseClient } from '@supabase/supabase-js'
import { companyKey, phoneKey } from './shopify-match'

/**
 * A read-only report of the Shopify customers already linked to contractors,
 * by what the link rests on.
 *
 * The sync used to link on a matching phone, company or name as well as on
 * email (./shopify-match). Since a link shows that customer's orders in the
 * contractor's portal and counts them toward the contractor's discount, the
 * ones that don't rest on an email are worth a look by staff before the
 * contractor is invited to the portal. This only reads: it changes no link.
 *
 * Run it with scripts/report-contractor-links.mjs.
 */

export type LinkBasis = 'email' | 'email_unverified' | 'phone' | 'company' | 'name' | 'none' | 'customer_missing' | 'customer_deleted'

export interface AuditedLink {
  contractor: { id: string; slug: string; name: string; email: string | null; listed: boolean }
  /** People who can sign in to this contractor's portal and would see the orders. */
  portalMembers: number
  customer: { shopifyId: string; name: string; email: string | null; orders: number; spent: number | null }
  basis: LinkBasis
  /** Everything that does match, for the reviewer: e.g. ['phone', 'company']. */
  matches: string[]
}

interface ContractorRow {
  id: string
  slug: string
  email: string | null
  phone: string | null
  company: string | null
  first_name: string | null
  goes_by: string | null
  last_name: string | null
  is_listed: boolean
  shopify_customer_ids: string[] | null
}

interface CustomerRow {
  shopify_id: string
  email: string | null
  verified_email: boolean | null
  phone: string | null
  first_name: string | null
  last_name: string | null
  display_name: string | null
  company: string | null
  number_of_orders: number | null
  amount_spent: number | null
  deleted_at: string | null
}

const low = (v: string | null | undefined) => (v ?? '').trim().toLowerCase()
const nameKey = (first: string | null, last: string | null) => (low(first) && low(last) ? `${low(first)} ${low(last)}` : null)

async function pages<T>(read: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await read(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as T[]))
    if ((data ?? []).length < 1000) return out
  }
}

export async function auditContractorLinks(db: SupabaseClient): Promise<AuditedLink[]> {
  const [contractors, members, accounts] = await Promise.all([
    pages<ContractorRow>((from, to) =>
      db.from('contractors').select('id, slug, email, phone, company, first_name, goes_by, last_name, is_listed, shopify_customer_ids').order('id').range(from, to),
    ),
    pages<{ contractor_id: string; pro_user_id: string; status: string }>((from, to) => db.from('contractor_members').select('contractor_id, pro_user_id, status').order('contractor_id').range(from, to)),
    pages<{ id: string; email: string; shopify_customer_id: string | null }>((from, to) => db.from('pro_users').select('id, email, shopify_customer_id').order('id').range(from, to)),
  ])
  const linkedIds = [...new Set(contractors.flatMap((c) => c.shopify_customer_ids ?? []))]
  const customers: CustomerRow[] = []
  for (let i = 0; i < linkedIds.length; i += 200) {
    const { data, error } = await db
      .from('shopify_customers')
      .select('shopify_id, email, verified_email, phone, first_name, last_name, display_name, company:default_address->>company, number_of_orders, amount_spent, deleted_at')
      .in('shopify_id', linkedIds.slice(i, i + 200))
    if (error) throw new Error(error.message)
    customers.push(...((data ?? []) as CustomerRow[]))
  }
  const customerById = new Map(customers.map((c) => [c.shopify_id, c]))
  const accountById = new Map(accounts.map((a) => [a.id, a]))
  const membersOf = new Map<string, string[]>()
  for (const m of members) if (m.status !== 'removed') membersOf.set(m.contractor_id, [...(membersOf.get(m.contractor_id) ?? []), m.pro_user_id])

  const out: AuditedLink[] = []
  for (const d of contractors) {
    const teamIds = membersOf.get(d.id) ?? []
    // Emails that are this contractor's: the one staff set, and their team's sign-in emails.
    const emails = new Set([low(d.email), ...teamIds.map((id) => low(accountById.get(id)?.email))].filter(Boolean))
    const name = d.company?.trim() || [d.first_name, d.last_name].filter(Boolean).join(' ') || d.slug
    for (const shopifyId of d.shopify_customer_ids ?? []) {
      const c = customerById.get(shopifyId)
      const base = { contractor: { id: d.id, slug: d.slug, name, email: d.email, listed: d.is_listed }, portalMembers: teamIds.length }
      if (!c) {
        out.push({ ...base, customer: { shopifyId, name: '(not in the Shopify copy)', email: null, orders: 0, spent: null }, basis: 'customer_missing', matches: [] })
        continue
      }
      const matches: string[] = []
      // The customer's own email when Shopify has verified it, or the email of a Pro Hub account tied
      // to that customer (proven by the account's sign-in link). The same email unverified is noted
      // as such: a buyer can type anyone's address at checkout.
      const provenEmails = [c.verified_email === true ? low(c.email) : '', ...accounts.filter((a) => a.shopify_customer_id === shopifyId).map((a) => low(a.email))].filter(Boolean)
      if (provenEmails.some((e) => emails.has(e))) matches.push('email')
      else if (low(c.email) && emails.has(low(c.email))) matches.push('email_unverified')
      if (phoneKey(c.phone) && phoneKey(c.phone) === phoneKey(d.phone)) matches.push('phone')
      if (companyKey(c.company) && companyKey(c.company) === companyKey(d.company)) matches.push('company')
      const customerName = nameKey(c.first_name, c.last_name)
      if (customerName && (customerName === nameKey(d.first_name, d.last_name) || customerName === nameKey(d.goes_by, d.last_name))) matches.push('name')
      const basis: LinkBasis = c.deleted_at ? 'customer_deleted' : ((matches[0] as LinkBasis | undefined) ?? 'none')
      out.push({
        ...base,
        customer: { shopifyId, name: c.display_name || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || shopifyId, email: c.email, orders: c.number_of_orders ?? 0, spent: c.amount_spent == null ? null : Number(c.amount_spent) },
        basis,
        matches,
      })
    }
  }
  return out
}
