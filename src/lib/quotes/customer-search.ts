import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAllRows, memo } from '@/lib/portal/admin/cache'
import { allCustomers, customerName, type CustomerLite } from '@/lib/portal/admin/sales'
import { contactName } from '@/lib/contractors/types'
import type { ShipTo } from '@/lib/pricing/types'
import { repSeesQuote, type QuoteStatus } from './types'

/**
 * "Who's calling?", the staff builder's first step: one search over the
 * people a sales rep may be talking to, by name, email, phone or company.
 *
 *   - Shopify customers (the store copy), for roles that can open Customers.
 *   - Contractors (every one, as the builder always listed them).
 *   - Past quotes, the ones this admin can open (a Sales rep: their own and
 *     the website's that no rep has yet; see repSeesQuote).
 *
 * The same person found in more than one place (by email) is one result that
 * says where they were found. Server only; the route checks the admin first.
 */

export interface QuoteCustomerHit {
  /** Stable key for the list. */
  key: string
  name: string
  company: string | null
  email: string | null
  phone: string | null
  /** Where to ship, from their Shopify address or their last quote, to fill in. */
  shipTo: ShipTo | null
  customer: { shopifyId: string; legacyId: string | null; orders: number; spent: number | null; isDealer: boolean } | null
  contractor: { id: string; place: string | null; mine: boolean } | null
  quotes: { count: number; lastId: string; lastNumber: string; lastTotal: number; lastStatus: QuoteStatus; lastAt: string } | null
}

export interface SearchScope {
  /** The Customers section: Shopify customers are searched only with it. */
  customers: boolean
  /** A Sales rep's roster id (null with none linked); undefined for other roles (every quote). */
  repId: string | null | undefined
}

const MAX = 8

const digitsOf = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '')

/** Every term is in the text, or (for a number of 4+ digits) the phone has it. */
function matcher(q: string) {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean)
  const digits = digitsOf(q)
  const phoneOnly = digits.length >= 4 && /^[\d\s()+.-]+$/.test(q.trim())
  return (text: string, phone: string | null) => {
    if (phoneOnly) return digitsOf(phone).includes(digits.length > 10 && digits.startsWith('1') ? digits.slice(1) : digits)
    const hay = text.toLowerCase()
    return terms.every((t) => hay.includes(t))
  }
}

type ContractorLite = {
  id: string
  company: string | null
  first_name: string | null
  goes_by: string | null
  last_name: string | null
  email: string | null
  phone: string | null
  city: string | null
  state: string | null
  zip: string | null
  rep_id: string | null
}

function allContractors(): Promise<ContractorLite[]> {
  return memo('quote-search:contractors', 60_000, () => {
    const db = createAdminClient()
    return fetchAllRows<ContractorLite>((from, to) =>
      db.from('contractors').select('id, company, first_name, goes_by, last_name, email, phone, city, state, zip, rep_id').order('id').range(from, to).returns<ContractorLite[]>(),
    )
  })
}

type QuoteLite = {
  id: string
  number: string
  name: string
  email: string
  phone: string | null
  company: string | null
  ship_to: ShipTo | null
  total: number
  status: QuoteStatus
  created_at: string
  rep_id: string | null
  audience: 'public' | 'contractor'
}

/** The most recent 3,000 quotes, read 1,000 at a time (PostgREST returns at most 1,000 rows a read). */
function recentQuotes(): Promise<QuoteLite[]> {
  return memo('quote-search:quotes', 30_000, async () => {
    const rows: QuoteLite[] = []
    for (let from = 0; from < 3000; from += 1000) {
      const { data, error } = await createAdminClient()
        .from('quotes')
        .select('id, number, name, email, phone, company, ship_to, total, status, created_at, rep_id, audience')
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, from + 999)
      if (error) throw new Error(`quotes: ${error.message}`)
      rows.push(...((data ?? []) as QuoteLite[]).map((r) => ({ ...r, total: Number(r.total) || 0 })))
      if ((data ?? []).length < 1000) break
    }
    return rows
  })
}

/** Their Shopify default address as a ship-to. */
function addressOf(raw: unknown, name: string): ShipTo | null {
  if (!raw || typeof raw !== 'object') return null
  const a = raw as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const ship: ShipTo = {
    name,
    company: str(a.company),
    street: str(a.address1),
    street2: str(a.address2),
    city: str(a.city),
    state: str(a.provinceCode) ?? str(a.province),
    zip: str(a.zip),
  }
  return ship.street || ship.city || ship.zip ? ship : null
}

export async function searchQuoteCustomers(raw: string, scope: SearchScope): Promise<QuoteCustomerHit[]> {
  const q = String(raw ?? '').trim().slice(0, 80)
  if (q.replace(/[\s@.]/g, '').length < 2) return []
  const match = matcher(q)
  const wanted = q.toLowerCase()

  const [customers, contractors, quotes] = await Promise.all([
    scope.customers
      ? allCustomers().catch((err) => {
          console.error('[quote search] customers', err)
          return [] as CustomerLite[]
        })
      : Promise.resolve([] as CustomerLite[]),
    allContractors().catch((err) => {
      console.error('[quote search] contractors', err)
      return [] as ContractorLite[]
    }),
    recentQuotes().catch((err) => {
      console.error('[quote search] quotes', err)
      return [] as QuoteLite[]
    }),
  ])

  const byKey = new Map<string, QuoteCustomerHit>()
  const keyFor = (email: string | null | undefined, fallback: string) => (email?.trim() ? `e:${email.trim().toLowerCase()}` : fallback)
  const hitFor = (key: string, base: Omit<QuoteCustomerHit, 'key' | 'customer' | 'contractor' | 'quotes'>): QuoteCustomerHit => {
    let hit = byKey.get(key)
    if (!hit) {
      hit = { key, ...base, customer: null, contractor: null, quotes: null }
      byKey.set(key, hit)
    }
    hit.company ??= base.company
    hit.phone ??= base.phone
    hit.shipTo ??= base.shipTo
    return hit
  }

  // Contractors first, so a contractor's own name and company lead their result.
  for (const c of contractors) {
    const person = contactName(c) || null
    const name = person || c.company?.trim() || c.email || 'Contractor'
    if (!match([name, c.company, c.email, c.phone, c.city, c.state].filter(Boolean).join(' '), c.phone)) continue
    const hit = hitFor(keyFor(c.email, `c:${c.id}`), { name, company: c.company?.trim() || null, email: c.email?.toLowerCase() ?? null, phone: c.phone, shipTo: null })
    hit.contractor = { id: c.id, place: [c.city, c.state].filter(Boolean).join(', ') || null, mine: Boolean(scope.repId && c.rep_id === scope.repId) }
  }

  const customerHits: CustomerLite[] = []
  for (const c of customers) {
    const name = customerName(c)
    if (!match([name, c.email, c.phone, c.company, c.city, c.province].filter(Boolean).join(' '), c.phone)) continue
    customerHits.push(c)
  }
  customerHits.sort((a, b) => b.number_of_orders - a.number_of_orders)
  for (const c of customerHits.slice(0, 40)) {
    const hit = hitFor(keyFor(c.email, `s:${c.shopify_id}`), { name: customerName(c), company: c.company, email: c.email?.toLowerCase() ?? null, phone: c.phone, shipTo: null })
    hit.customer = { shopifyId: c.shopify_id, legacyId: c.legacy_resource_id, orders: c.number_of_orders, spent: c.amount_spent, isDealer: c.is_dealer }
  }

  for (const r of quotes) {
    if (scope.repId !== undefined && !repSeesQuote(r, scope.repId)) continue
    if (!match([r.name, r.email, r.phone, r.company, r.number].filter(Boolean).join(' '), r.phone)) continue
    const hit = hitFor(keyFor(r.email, `q:${r.id}`), { name: r.name, company: r.company, email: r.email?.toLowerCase() ?? null, phone: r.phone, shipTo: r.ship_to?.street ? r.ship_to : null })
    // Newest first, so the first one seen is the last quote.
    if (!hit.quotes) hit.quotes = { count: 0, lastId: r.id, lastNumber: r.number, lastTotal: r.total, lastStatus: r.status, lastAt: r.created_at }
    hit.quotes.count++
  }

  const exact = (h: QuoteCustomerHit) => (h.email === wanted || (digitsOf(q).length >= 7 && digitsOf(h.phone).endsWith(digitsOf(q).slice(-10))) ? 1 : 0)
  const weight = (h: QuoteCustomerHit) => (h.contractor ? 2 : 0) + (h.customer && h.customer.orders > 0 ? 1 : 0) + (h.quotes ? 1 : 0)
  const hits = [...byKey.values()]
    .sort((a, b) => exact(b) - exact(a) || weight(b) - weight(a) || (b.quotes?.lastAt ?? '').localeCompare(a.quotes?.lastAt ?? '') || (b.customer?.orders ?? 0) - (a.customer?.orders ?? 0) || a.name.localeCompare(b.name))
    .slice(0, MAX)

  // Ship-to for the Shopify customers shown, from their default address (not in the cached list).
  const need = hits.filter((h) => h.customer && !h.shipTo)
  if (need.length) {
    const { data } = await createAdminClient()
      .from('shopify_customers')
      .select('shopify_id, default_address')
      .in(
        'shopify_id',
        need.map((h) => h.customer!.shopifyId),
      )
    for (const row of (data ?? []) as { shopify_id: string; default_address: unknown }[]) {
      const hit = need.find((h) => h.customer!.shopifyId === row.shopify_id)
      if (hit) hit.shipTo = addressOf(row.default_address, hit.name)
    }
  }
  return hits
}
