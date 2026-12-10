import { cache } from 'react'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAllRows, memo } from './cache'
import { dayKey } from './format'
import { windowFor, type Period } from './ranges'
import { allCustomers, inWindow } from './sales'

/**
 * Website leads (the `leads` table): purchase quotes, dealer / partner
 * inquiries and general contact messages. Every lead is also pushed to Zoho
 * CRM when it is submitted; the status here is the site's own follow-up flag.
 */

export const LEAD_STATUSES = [
  { key: 'new', label: 'New' },
  { key: 'contacted', label: 'Contacted' },
  { key: 'qualified', label: 'Qualified' },
  { key: 'closed', label: 'Closed' },
  { key: 'spam', label: 'Spam' },
] as const
export type LeadStatus = (typeof LEAD_STATUSES)[number]['key']

export const LEAD_TYPES = [
  { key: 'all', label: 'All leads' },
  { key: 'quote', label: 'Purchase quotes' },
  { key: 'business', label: 'Dealer / partner' },
  { key: 'contact', label: 'Contact' },
] as const
export type LeadTypeFilter = (typeof LEAD_TYPES)[number]['key']

export const LEAD_STATUS_FILTERS = [{ key: 'open', label: 'Open' }, { key: 'all', label: 'Any status' }, ...LEAD_STATUSES] as const
export type LeadStatusFilter = (typeof LEAD_STATUS_FILTERS)[number]['key']

export interface LeadRow {
  id: string
  created_at: string
  name: string | null
  email: string | null
  phone: string | null
  lead_type: string | null
  status: string | null
  source_page: string | null
  location: string | null
  message: string | null
  project_type: string | null
  square_footage: string | null
  rv_year: string | null
  rv_make: string | null
  rv_model: string | null
  rv_length: string | null
  business_name: string | null
  business_type: string | null
  how_heard: string | null
  website: string | null
  photo_urls: string[] | null
  first_utm_source: string | null
  first_utm_medium: string | null
  first_utm_campaign: string | null
  first_landing_page: string | null
  first_referrer: string | null
  texting_consent: boolean | null
  zoho_lead_id: string | null
  zoho_synced_at: string | null
  /** Set for a quote request from a contractor's page (those aren't sent to Zoho). */
  contractor_id: string | null
}

const LEAD_COLS =
  'id, created_at, name, email, phone, lead_type, status, source_page, location, message, project_type, square_footage, rv_year, rv_make, rv_model, rv_length, business_name, business_type, how_heard, website, photo_urls, first_utm_source, first_utm_medium, first_utm_campaign, first_landing_page, first_referrer, texting_consent, zoho_lead_id, zoho_synced_at, contractor_id'

export function leadType(r: Pick<LeadRow, 'lead_type'>): 'quote' | 'business' | 'contact' {
  return r.lead_type === 'business' ? 'business' : r.lead_type === 'quote' ? 'quote' : 'contact'
}

export function leadStatus(r: Pick<LeadRow, 'status'>): LeadStatus {
  return (LEAD_STATUSES.find((s) => s.key === r.status)?.key ?? 'new') as LeadStatus
}

/** What the person asked about, in a few words. */
export function leadInterest(r: LeadRow): string {
  if (leadType(r) === 'business') return [r.business_name, r.business_type].filter(Boolean).join(' · ') || 'Dealer inquiry'
  const rv = [r.rv_year, r.rv_make, r.rv_model].filter(Boolean).join(' ')
  if (rv) return `${rv}${r.rv_length ? ` · ${r.rv_length} ft` : ''}`
  // Some forms send the size with its unit already ("600-700 SQ FT"): add “sq ft” only when it isn't there.
  const size = r.square_footage ? (/sq\.?\s*f(ee)?t|square|ft²/i.test(r.square_footage) ? r.square_footage : `${r.square_footage} sq ft`) : null
  return [r.project_type, size].filter(Boolean).join(' · ') || '—'
}

function allLeads(): Promise<LeadRow[]> {
  // Short-lived: new leads from the site show up within 30 seconds.
  return memo('leads', 30_000, () => {
    const supabase = createAdminClient()
    return fetchAllRows<LeadRow>((from, to) =>
      supabase.from('leads').select(LEAD_COLS).order('created_at', { ascending: false }).range(from, to).returns<LeadRow[]>(),
    )
  })
}

const PAGE_SIZE = 50

/**
 * One page of leads. `period` picks the days they came in on (store time; no
 * period: every day), and the list, its tab counts and the summary follow it,
 * except `untouched`: the leads still marked New, which counts every date (a
 * to-do), with `untouchedElsewhere` of them from outside the dates.
 * `elsewhere` counts the leads that match the same tabs and search on other
 * dates, so nothing still open (or searched for) is out of sight.
 */
export async function getLeads(opts: { type: LeadTypeFilter; status: LeadStatusFilter; q?: string; page: number; period?: Period }) {
  const every = await allLeads()
  const today = dayKey(new Date())
  const oldest = every.reduce<string | null>((min, r) => (!min || r.created_at < min ? r.created_at : min), null)
  const firstDay = oldest ? dayKey(oldest) : null
  const window = windowFor(opts.period ?? { key: 'custom', to: today, sinceStart: true }, { today, firstDay })
  const inDates = (r: LeadRow) => !opts.period || inWindow(r.created_at, window)
  const rows = every.filter(inDates)
  const untouched = every.filter((r) => leadStatus(r) === 'new')
  const q = opts.q?.toLowerCase()
  const matches = (r: LeadRow) => !q || [r.name, r.email, r.phone, r.location, r.business_name, r.message, r.rv_make, r.project_type].some((v) => v?.toLowerCase().includes(q))
  const searched = rows.filter(matches)
  const byType = (t: LeadTypeFilter) => (r: LeadRow) => t === 'all' || leadType(r) === t
  const byStatus = (s: LeadStatusFilter) => (r: LeadRow) =>
    s === 'all' ? true : s === 'open' ? ['new', 'contacted', 'qualified'].includes(leadStatus(r)) : leadStatus(r) === s
  const typed = searched.filter(byType(opts.type))
  const filtered = typed.filter(byStatus(opts.status))
  const elsewhere = every.filter((r) => !inDates(r) && matches(r) && byType(opts.type)(r) && byStatus(opts.status)(r)).length

  return {
    rows: filtered.slice((opts.page - 1) * PAGE_SIZE, opts.page * PAGE_SIZE),
    total: filtered.length,
    elsewhere,
    pages: Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)),
    typeCounts: Object.fromEntries(LEAD_TYPES.map((t) => [t.key, searched.filter(byType(t.key)).filter(byStatus(opts.status)).length])) as Record<LeadTypeFilter, number>,
    statusCounts: Object.fromEntries(LEAD_STATUS_FILTERS.map((s) => [s.key, typed.filter(byStatus(s.key)).length])) as Record<LeadStatusFilter, number>,
    summary: {
      total: rows.length,
      untouched: untouched.length,
      untouchedElsewhere: opts.period ? untouched.filter((r) => !inWindow(r.created_at, window)).length : 0,
      quotes: rows.filter((r) => leadType(r) === 'quote').length,
      business: rows.filter((r) => leadType(r) === 'business').length,
      inZoho: rows.filter((r) => r.zoho_lead_id).length,
    },
    window,
    firstDay,
  }
}

export const getLead = cache(async (id: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const supabase = createAdminClient()
  const { data } = await supabase.from('leads').select(LEAD_COLS).eq('id', id).maybeSingle<LeadRow>()
  if (!data) return null
  const email = data.email?.toLowerCase()
  const customer = email ? (await allCustomers()).find((c) => c.email?.toLowerCase() === email) ?? null : null
  return { lead: data, customer }
})
