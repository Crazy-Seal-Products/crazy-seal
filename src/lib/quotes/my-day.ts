import { createAdminClient } from '@/lib/supabase/admin'
import type { PortalAdmin } from '@/lib/portal/admin/auth'
import { toQuote } from './data'
import { EXPIRING_SOON_HOURS } from './send-state'
import type { QuoteRow } from './types'

/**
 * Your day (Admin > Your day): a sales rep's start page. Their quotes, split
 * into what needs them (expiring soon), what's waiting on the customer, and
 * what's been ordered, plus their leads. Server only; the page checks the
 * admin first.
 *
 * "My quotes" are the quotes whose rep is them (quotes.rep_id), and for staff
 * with no rep roster row the ones they made (created_by_staff).
 *
 * "My leads" uses the lead owner from Wave 1's lead claiming work (branch
 * wave1/2-lead-claiming-kanban, migration 058): leads.owner_staff_id, the
 * staff.id of the rep who claimed it. Until that column exists (PostgREST
 * PGRST204 or Postgres 42703), it falls back to the leads of the rep's own
 * quotes (quotes.lead_id) and says so.
 */

/** Thread 2's lead owner column (staff.id of the owner), from migration 058. */
export const LEAD_OWNER_COLUMN = 'owner_staff_id'
/** Lead stages still being worked (058 adds quoted, won and lost; won and lost are closed). */
const OPEN_LEAD_STATUSES = ['new', 'contacted', 'qualified', 'quoted']

const DAY = 86_400_000

export interface MyLead {
  id: string
  created_at: string
  name: string | null
  email: string | null
  phone: string | null
  status: string | null
  project_type: string | null
  message: string | null
}

export interface MyDay {
  /** Open or at checkout, price still locked, ending within EXPIRING_SOON_HOURS. */
  expiring: QuoteRow[]
  /** Open or at checkout, the rest (an ended lock included, to reprice). */
  open: QuoteRow[]
  /** Ordered in the last 30 days. */
  ordered: QuoteRow[]
  orderedTotal: number
  openTotal: number
  leads: MyLead[]
  /** 'owner': leads they own (058); 'quotes': leads of their quotes (before 058). */
  leadsBy: 'owner' | 'quotes'
}

const isMissingColumn = (e: { code?: string } | null) => e?.code === 'PGRST204' || e?.code === '42703'

export async function getMyDay(admin: Pick<PortalAdmin, 'email'>, repId: string | null, now = Date.now()): Promise<MyDay> {
  const db = createAdminClient()
  // The email is quoted: an or() value with a comma or a bracket would otherwise end it early.
  const me = `created_by_staff.eq."${admin.email.replace(/["\\]/g, '')}"`
  const mine = repId && /^[0-9a-f-]{36}$/i.test(repId) ? `rep_id.eq.${repId},${me}` : me
  const since = new Date(now - 30 * DAY).toISOString()
  const [active, ordered] = await Promise.all([
    db.from('quotes').select('*').or(mine).in('status', ['open', 'checkout']).order('expires_at', { ascending: true }).limit(200),
    db.from('quotes').select('*').or(mine).eq('status', 'ordered').gte('ordered_at', since).order('ordered_at', { ascending: false }).limit(100),
  ])
  if (active.error) throw new Error(`quotes: ${active.error.message}`)
  if (ordered.error) throw new Error(`quotes: ${ordered.error.message}`)
  const activeRows = (active.data ?? []).map((r) => toQuote(r as Record<string, unknown>))
  const soon = now + EXPIRING_SOON_HOURS * 3_600_000
  const expiring = activeRows.filter((q) => Date.parse(q.expires_at) > now && Date.parse(q.expires_at) <= soon)
  const open = activeRows.filter((q) => !expiring.includes(q)).sort((a, b) => b.created_at.localeCompare(a.created_at))
  const orderedRows = (ordered.data ?? []).map((r) => toQuote(r as Record<string, unknown>))

  const { leads, leadsBy } = await myLeads(admin, activeRows.concat(orderedRows))
  return {
    expiring,
    open,
    ordered: orderedRows,
    orderedTotal: orderedRows.reduce((n, q) => n + q.total, 0),
    openTotal: activeRows.reduce((n, q) => n + q.total, 0),
    leads,
    leadsBy,
  }
}

const LEAD_COLS = 'id, created_at, name, email, phone, status, project_type, message'

async function myLeads(admin: Pick<PortalAdmin, 'email'>, quotes: QuoteRow[]): Promise<{ leads: MyLead[]; leadsBy: 'owner' | 'quotes' }> {
  const db = createAdminClient()
  const { data: staff } = await db.from('staff').select('id').ilike('email', admin.email.replace(/[\\%_]/g, '\\$&')).eq('is_active', true).maybeSingle()
  if (staff?.id) {
    const { data, error } = await db
      .from('leads')
      .select(LEAD_COLS)
      .eq(LEAD_OWNER_COLUMN, String(staff.id))
      .or(`status.is.null,status.in.(${OPEN_LEAD_STATUSES.join(',')})`)
      .order('created_at', { ascending: false })
      .limit(25)
    if (!error) return { leads: (data ?? []) as MyLead[], leadsBy: 'owner' }
    if (!isMissingColumn(error)) console.error('[your day] leads by owner', error.message)
    else console.info(`[your day] leads.${LEAD_OWNER_COLUMN} isn't there yet (migration 058); showing the leads of the rep's own quotes`)
  }
  const ids = [...new Set(quotes.map((q) => q.lead_id).filter((x): x is string => Boolean(x)))].slice(0, 100)
  if (!ids.length) return { leads: [], leadsBy: 'quotes' }
  const { data, error } = await db.from('leads').select(LEAD_COLS).in('id', ids).order('created_at', { ascending: false }).limit(25)
  if (error) {
    console.error('[your day] leads of quotes', error.message)
    return { leads: [], leadsBy: 'quotes' }
  }
  // Every status but the closed ones: before 058 a lead's status is new, contacted, qualified, closed or spam.
  return { leads: ((data ?? []) as MyLead[]).filter((l) => !['closed', 'spam', 'won', 'lost'].includes(String(l.status ?? 'new'))), leadsBy: 'quotes' }
}
