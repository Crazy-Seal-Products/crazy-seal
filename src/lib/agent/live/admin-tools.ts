import { createAdminClient } from '@/lib/supabase/admin'
import { dayKey } from '@/lib/portal/admin/format'
import { LEAD_STATUSES, statusLabel } from '@/lib/portal/admin/lead-stages'
import { isNotMigrated } from '@/lib/portal/admin/lead-settings'
import { parsePeriod, periodLabel, windowFor, type Period } from '@/lib/portal/admin/ranges'
import type { Breakdown } from '@/lib/portal/admin/sales'
import { REGISTRATION_STATUSES } from '@/lib/portal/admin/warranty'
import { reviewIsOn } from '@/lib/warranty/review'
import { recordHref } from '@/lib/notes/staff-notes'
import { inSections, type Actor, type AgentTool, type ExecuteResult } from '../types'

/**
 * Curtis Live's reach into the rest of the admin (added 2026-12-13, "a fully permissible
 * administration assistant"): the numbers on Overview, Sales reps, Discounts and Abandoned carts
 * for any dates (the pages' own date bar: today, month to date, year to date or custom), and the
 * buttons on Leads and Warranties. Each tool shows only to roles whose sections hold that page,
 * and each change goes through the page's own server action, which checks the signed-in person's
 * role again (a Sales rep changes only their own and unclaimed leads, only admins assign). Changes
 * that touch only the back office are direct writes: still only when the person asked in their own
 * words (the policy check), recorded and audited. Approving a warranty registration isn't one: it
 * can email the customer their certificate, so it shows its card, as the photo viewer asks for a
 * second press and the registration's page for a confirm.
 *
 * The pages' data and actions are loaded when a tool runs, not with Curtis: his tools load on every
 * message, and some tests stand in for those modules with only what they need.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const round = (n: number) => Math.round(n * 100) / 100
const pct = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 1000) / 10 : null)

// ─── Dates, as on the pages' date bar ───

type Dates = { range?: string; from?: string; to?: string }

const DATES = {
  range: { type: 'string', enum: ['today', 'mtd', 'ytd', 'custom'], description: 'today, mtd (month to date, the default), ytd (year to date), or custom with from and to.' },
  from: { type: 'string', description: 'Custom only: first day, YYYY-MM-DD (store time).' },
  to: { type: 'string', description: 'Custom only: last day, YYYY-MM-DD (store time).' },
}

function parseDates(raw: Record<string, unknown>): Dates | string {
  const range = typeof raw.range === 'string' ? raw.range : 'mtd'
  if (!['today', 'mtd', 'ytd', 'custom'].includes(range)) return 'range is today, mtd, ytd or custom.'
  const from = typeof raw.from === 'string' && DAY_RE.test(raw.from) ? raw.from : undefined
  const to = typeof raw.to === 'string' && DAY_RE.test(raw.to) ? raw.to : undefined
  if (range === 'custom' && !from) return 'A custom range needs from (and to), as YYYY-MM-DD.'
  return { range, ...(from ? { from } : {}), ...(to ? { to } : {}) }
}

function periodOf(d: Dates): { period: Period; today: string } {
  const today = dayKey(new Date())
  return { period: parsePeriod({ range: d.range, from: d.from, to: d.to ?? d.from }, { today }), today }
}

const rows = (list: Breakdown[], n: number) => list.slice(0, n).map((b) => ({ name: b.label, sales: round(b.sales), orders: b.orders, ...(b.units != null ? { units: b.units } : {}) }))

// ─── Numbers ───

const salesNumbers: AgentTool<Dates> = {
  name: 'sales_numbers',
  description: 'Sales totals for dates (Overview): sales, orders, average order, units, discounts, refunds and customers, compared with the period before and last year; plus channels, top products, top states, discount codes and how many orders still need shipping. Use for "how are sales", "how did we do yesterday", "best sellers this month".',
  family: 'lookup',
  risk: 'read',
  allowed: inSections('overview', 'history'),
  parameters: { type: 'object', properties: DATES },
  parse: parseDates,
  run: async (_actor, input) => {
    const { period, today } = periodOf(input)
    const { getSalesOverview } = await import('@/lib/portal/admin/sales')
    const o = await getSalesOverview(period)
    const t = o.totals
    return JSON.stringify({
      dates: { label: periodLabel(o.key, o.window, today), from: o.window.from, to: o.window.to },
      totals: { sales: round(t.sales), orders: t.orders, average_order: round(t.aov), units: t.units, discounts: round(t.discounts), refunds: round(t.refunds), customers: t.buyers },
      compared: o.compare.flatMap((c) =>
        c.totals ? [{ with: c.label, from: c.window.from, to: c.window.to, sales: round(c.totals.sales), orders: c.totals.orders, sales_change_pct: pct(t.sales, c.totals.sales), orders_change_pct: pct(t.orders, c.totals.orders) }] : [],
      ),
      channels: rows(o.channels, 4),
      top_products: rows(o.products, 6),
      top_states: rows(o.states, 5),
      discount_codes: rows(o.discountCodes, 5),
      orders_to_ship: o.openCount,
      note: 'Sales include tax and shipping, refunds taken off; cancelled and test orders left out. Say amounts naturally.',
    })
  },
  label: 'Adding up sales…',
}

const repStandings: AgentTool<Dates & { rep?: string }> = {
  name: 'sales_rep_standings',
  description: 'The sales reps for dates (Sales reps page): each rep\'s rank, sales, orders, average order, accounts, new accounts and share of the team; their month so far against their goal; the team total. Optional rep to focus on one person.',
  family: 'lookup',
  risk: 'read',
  allowed: inSections('sales_reps'),
  parameters: { type: 'object', properties: { ...DATES, rep: { type: 'string', description: 'Optional: one rep\'s name.' } } },
  parse: (raw) => {
    const d = parseDates(raw)
    if (typeof d === 'string') return d
    const rep = typeof raw.rep === 'string' ? raw.rep.trim().slice(0, 80) : ''
    return rep ? { ...d, rep } : d
  },
  run: async (_actor, input) => {
    const { period, today } = periodOf(input)
    const { getRepReport } = await import('@/lib/portal/admin/reps')
    const r = await getRepReport({ period, type: 'all', rep: null, page: 1 })
    const want = input.rep?.toLowerCase()
    const standings = r.standings.filter((s) => !want || s.name.toLowerCase().includes(want))
    if (want && !standings.length) return `No sales rep matches "${input.rep}". The reps are: ${r.standings.map((s) => s.name).join(', ')}.`
    return JSON.stringify({
      dates: { label: periodLabel(r.key, r.window, today), from: r.window.from, to: r.window.to },
      team: { sales: round(r.team.sales), orders: r.team.orders, average_order: round(r.team.aov), month_sales: round(r.team.month.sales), month_goal: r.team.month.goal, month_projected: r.team.month.projected != null ? round(r.team.month.projected) : null },
      reps: standings.map((s) => ({
        rank: s.rank,
        name: s.name,
        sales: round(s.sales),
        orders: s.orders,
        average_order: round(s.aov),
        accounts: s.accounts,
        new_accounts: s.newAccounts,
        share_pct: Math.round(s.share * 1000) / 10,
        month_sales: round(s.month.sales),
        month_goal: s.month.goal,
        month_projected: s.month.projected != null ? round(s.month.projected) : null,
      })),
      note: 'Orders count for a rep when they are tagged with the rep\'s name in Shopify.',
    })
  },
  label: 'Checking the sales reps…',
}

const discounts: AgentTool<{ query?: string; active_only?: boolean }> = {
  name: 'find_discounts',
  description: 'Discount codes and automatic discounts (Discounts page): title, codes, status, what it gives, start and end, how often it was used, and the orders and sales that used it. Optional query (title or code) and active_only.',
  family: 'lookup',
  risk: 'read',
  allowed: inSections('discounts'),
  parameters: { type: 'object', properties: { query: { type: 'string' }, active_only: { type: 'boolean' } } },
  parse: (raw) => ({
    ...(typeof raw.query === 'string' && raw.query.trim() ? { query: raw.query.trim().slice(0, 60) } : {}),
    ...(raw.active_only === true ? { active_only: true } : {}),
  }),
  run: async (_actor, input) => {
    const q = input.query?.toLowerCase()
    const { getDiscounts } = await import('@/lib/portal/admin/catalog')
    const list = (await getDiscounts())
      .filter((d) => !input.active_only || d.status.toLowerCase() === 'active')
      .filter((d) => !q || d.title.toLowerCase().includes(q) || d.codes.some((c) => c.toLowerCase().includes(q)))
      .sort((a, b) => b.sales - a.sales || (b.usageCount ?? 0) - (a.usageCount ?? 0))
    if (!list.length) return q ? `No discount matches "${input.query}".` : 'No discounts found.'
    return JSON.stringify({
      total: list.length,
      discounts: list.slice(0, 20).map((d) => ({
        title: d.title,
        codes: d.codes,
        kind: d.kind,
        status: d.status.toLowerCase(),
        gives: d.summary,
        starts: d.startsAt?.slice(0, 10) ?? null,
        ends: d.endsAt?.slice(0, 10) ?? null,
        times_used: d.usageCount,
        orders: d.orders,
        sales: round(d.sales),
      })),
    })
  },
  label: 'Looking at discounts…',
}

const abandoned: AgentTool<Dates> = {
  name: 'abandoned_carts',
  description: 'Shoppers who started checkout but didn\'t finish (Abandoned carts page), for dates: how many, and the newest with who, when, total, items and place. Use to find someone to call back.',
  family: 'lookup',
  risk: 'read',
  allowed: inSections('abandoned'),
  parameters: { type: 'object', properties: DATES },
  parse: parseDates,
  run: async (_actor, input) => {
    const { period, today } = periodOf(input)
    const w = windowFor(period, { today })
    const { getAbandonedCheckouts } = await import('@/lib/portal/admin/catalog')
    const { count, rows: carts, capped } = await getAbandonedCheckouts(w)
    return JSON.stringify({
      dates: { label: periodLabel(period.key, w, today), from: w.from, to: w.to },
      count,
      ...(capped ? { note: 'Only the newest 500 in these dates were read.' } : {}),
      newest: carts.slice(0, 12).map((c) => ({
        checkout: c.name,
        at: c.createdAt,
        customer: c.customer?.displayName ?? null,
        email: c.customer?.defaultEmailAddress?.emailAddress ?? null,
        customer_link: c.customer ? recordHref('customer', c.customer.legacyResourceId) : null,
        total: round(Number(c.totalPriceSet.shopMoney.amount)),
        items: c.lineItems.nodes.map((l) => `${l.quantity} × ${l.title}${l.variantTitle ? ` (${l.variantTitle})` : ''}`).slice(0, 5),
        place: [c.billingAddress?.city, c.billingAddress?.provinceCode].filter(Boolean).join(', ') || null,
      })),
    })
  },
  label: 'Checking abandoned carts…',
}

// ─── Leads ───

const LEAD_ACTIONS = ['status', 'claim', 'release', 'assign', 'unassign', 'called'] as const
type LeadAction = (typeof LEAD_ACTIONS)[number]
type LeadInput = { lead_id: string; action: LeadAction; status?: string; rep?: string }

const result = (r: { ok: boolean; message?: string; error?: string }, fallback: string): ExecuteResult =>
  r.ok ? { ok: true, message: r.message ?? fallback } : { ok: false, error: r.error ?? 'That didn’t work.' }

async function leadName(id: string): Promise<string | null> {
  const { data } = await createAdminClient().from('leads').select('name, email, phone').eq('id', id).maybeSingle()
  return data ? String(data.name || data.email || data.phone || 'This lead') : null
}

const updateLead: AgentTool<LeadInput> = {
  name: 'update_lead',
  description: `Change a lead (from find_leads or find_applications): action status (with status: ${LEAD_STATUSES.map((s) => s.key).join(', ')}), claim (a Sales rep takes it), release (gives it back), assign (an admin gives it to a rep, with rep: their name), unassign, or called (they called the person back). Only when the person asks for it.`,
  family: 'actions',
  risk: 'write',
  direct: true,
  allowed: inSections('leads', 'applications'),
  parameters: {
    type: 'object',
    properties: {
      lead_id: { type: 'string' },
      action: { type: 'string', enum: [...LEAD_ACTIONS] },
      status: { type: 'string', enum: LEAD_STATUSES.map((s) => s.key) },
      rep: { type: 'string', description: 'For assign: the sales rep\'s name.' },
    },
    required: ['lead_id', 'action'],
  },
  parse: (raw) => {
    if (typeof raw.lead_id !== 'string' || !UUID_RE.test(raw.lead_id)) return 'lead_id must come from find_leads or find_applications.'
    const action = LEAD_ACTIONS.find((a) => a === raw.action)
    if (!action) return `action is one of ${LEAD_ACTIONS.join(', ')}.`
    const status = LEAD_STATUSES.find((s) => s.key === raw.status)?.key
    if (action === 'status' && !status) return `Pick a status: ${LEAD_STATUSES.map((s) => s.key).join(', ')}.`
    const rep = typeof raw.rep === 'string' ? raw.rep.trim().slice(0, 80) : ''
    if (action === 'assign' && !rep) return 'Say which sales rep to assign it to.'
    return { lead_id: raw.lead_id, action, ...(status ? { status } : {}), ...(rep ? { rep } : {}) }
  },
  // Only status works with Applications alone (dealer inquiries); everything else is the Leads page's.
  scope: async (actor, input) => input.action === 'status' || actor.sections.includes('leads') || 'That needs the Leads page, which this role doesn’t have.',
  propose: async (_actor, input) => {
    const name = await leadName(input.lead_id)
    if (!name) return 'That lead wasn’t found.'
    const what =
      input.action === 'status'
        ? `Move ${name} to ${statusLabel(input.status!)}`
        : input.action === 'claim'
          ? `Claim ${name}`
          : input.action === 'release'
            ? `Release ${name} (unclaimed again)`
            : input.action === 'assign'
              ? `Assign ${name} to ${input.rep}`
              : input.action === 'unassign'
                ? `Unassign ${name}`
                : `Mark ${name} as called back`
    return { title: `${what}?`, lines: [], confirmLabel: 'Save', action: `${what} (lead ${input.lead_id})`, input }
  },
  execute: async (_actor, input) => {
    const { assignLead, claimLead, markLeadCalled, releaseLead, setLeadStatus } = await import('@/lib/portal/admin/lead-actions')
    const id = String(input.lead_id)
    switch (input.action as LeadAction) {
      case 'status':
        return result(await setLeadStatus(id, String(input.status)), `Moved to ${statusLabel(String(input.status))}.`)
      case 'claim':
        return result(await claimLead(id), 'Claimed: it’s yours.')
      case 'release':
        return result(await releaseLead(id), 'Released.')
      case 'called':
        return result(await markLeadCalled(id), 'Marked as called back.')
      case 'assign':
      case 'unassign': {
        const { data, error } = await createAdminClient().from('leads').select('owner_staff_id').eq('id', id).maybeSingle()
        if (error && isNotMigrated(error)) return { ok: false, error: 'Assigning leads needs the database update for lead owners (058), which hasn’t been applied yet.' }
        if (!data) return { ok: false, error: 'That lead wasn’t found.' }
        const owner = (data.owner_staff_id as string | null) ?? null
        if (input.action === 'unassign') return result(await assignLead(id, null, owner), 'Unassigned.')
        const want = String(input.rep).toLowerCase()
        const { salesReps } = await import('@/lib/portal/admin/lead-owners')
        const reps = (await salesReps()).filter((r) => r.active)
        // Their full name, or a part of it that only one rep's name has ("Mike").
        const exact = reps.filter((r) => r.name.toLowerCase() === want)
        const partial = reps.filter((r) => r.name.toLowerCase().includes(want))
        const pick = exact.length === 1 ? exact[0] : partial.length === 1 ? partial[0] : null
        if (!pick) {
          return { ok: false, error: partial.length ? `More than one rep matches "${input.rep}": ${partial.map((r) => r.name).join(', ')}. Which one?` : `No active sales rep is called "${input.rep}". The reps are: ${reps.map((r) => r.name).join(', ') || 'none'}.` }
        }
        return result(await assignLead(id, pick.id, owner), `Assigned to ${pick.name}.`)
      }
    }
  },
  label: 'Updating the lead…',
}

// ─── Warranties ───

type WarrantyInput = { registration_id: string; status: string; reason?: string }

/**
 * What Curtis can set a registration to: Approve, Doesn't qualify (with the reason), or back to To
 * review (takes back a Doesn't qualify, or an approval while it can be undone). Asking the customer
 * for more is on the registration's page, where the reviewer ticks what's missing.
 */
const CURTIS_WARRANTY_STATUSES = REGISTRATION_STATUSES.filter((s) => s.key === 'approved' || s.key === 'not_approved' || s.key === 'submitted')

const warrantyStatus: AgentTool<WarrantyInput> = {
  name: 'set_warranty_status',
  description: `Review a warranty registration (from find_warranties, type registration): ${CURTIS_WARRANTY_STATUSES.map((s) => `${s.key} (${s.label})`).join(', ')}. approved emails the customer their certificate when the registration came in under the review. not_approved (Doesn’t qualify) needs the reason in their words: ask for it if they didn't say; it's saved as a staff note, and nobody is emailed. submitted puts it back in To review. To ask the customer for more photos or details, send them to the registration's page. Only when the person asks for it.`,
  family: 'actions',
  risk: 'write',
  // Doesn't qualify and back to To review email nobody, so they happen at once. An approval can email
  // the certificate, which can't be taken back: its card ("Approve and email") is pressed first.
  direct: (input) => input.status !== 'approved',
  allowed: inSections('warranties'),
  parameters: {
    type: 'object',
    properties: {
      registration_id: { type: 'string' },
      status: { type: 'string', enum: CURTIS_WARRANTY_STATUSES.map((s) => s.key) },
      reason: { type: 'string', description: 'Why it doesn’t qualify. Required for not_approved.' },
    },
    required: ['registration_id', 'status'],
  },
  parse: (raw) => {
    if (typeof raw.registration_id !== 'string' || !UUID_RE.test(raw.registration_id)) return 'registration_id must come from find_warranties.'
    const status = CURTIS_WARRANTY_STATUSES.find((s) => s.key === raw.status)?.key
    if (!status) return `status is one of ${CURTIS_WARRANTY_STATUSES.map((s) => s.key).join(', ')}.`
    const reason = typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 1000) : ''
    if (status === 'not_approved' && !reason) return 'Doesn’t qualify needs a reason: ask them why, then pass it as reason.'
    return status === 'not_approved' ? { registration_id: raw.registration_id, status, reason } : { registration_id: raw.registration_id, status }
  },
  propose: async (_actor, input) => {
    const reviewOn = await reviewIsOn()
    const { data } = await createAdminClient()
      .from('warranty_registrations')
      .select(reviewOn ? 'name, email, status, review_required' : 'name, email, status')
      .eq('id', input.registration_id)
      .maybeSingle<{ name: string | null; email: string | null; status: string | null; review_required?: boolean | null }>()
    if (!data) return 'That warranty registration wasn’t found.'
    const label = REGISTRATION_STATUSES.find((s) => s.key === input.status)!.label
    const who = String(data.name || data.email || 'this registration')
    // Approving one filed under the review emails the certificate: the card says so, and to whom.
    const emails = input.status === 'approved' && reviewOn && data.review_required === true
    return {
      title: input.status === 'submitted' ? `Put ${who}’s warranty registration back in To review?` : `Mark ${who}’s warranty registration ${label}?`,
      lines: input.reason ? [{ label: 'Why', value: input.reason }] : emails ? [{ label: 'Emails', value: String(data.email ?? 'the customer') }] : [],
      ...(input.reason
        ? { note: 'The reason is saved as a staff note on the registration. Nothing is emailed.' }
        : emails
          ? { note: 'Approving emails the customer their warranty certificate (and the installer a copy). A sent email can’t be taken back.' }
          : { note: 'Nothing is emailed.' }),
      confirmLabel: emails ? 'Approve and email' : 'Save',
      action: `Set warranty registration ${input.registration_id} (${who}) to ${input.status}${input.reason ? ` because: ${input.reason}` : ''}`,
      input,
    }
  },
  execute: async (_actor, input) => {
    const label = REGISTRATION_STATUSES.find((s) => s.key === input.status)?.label ?? String(input.status)
    const { setRegistrationStatus } = await import('@/lib/portal/admin/warranty-actions')
    const r = await setRegistrationStatus(String(input.registration_id), String(input.status), input.reason ?? null, 'curtis_live')
    return r.ok
      ? { ok: true, message: r.message ?? `Marked ${label}.`, link: { href: recordHref('warranty', String(input.registration_id)) ?? '/portal/admin/warranties/', label: 'Open the registration' } }
      : { ok: false, error: r.error ?? 'Could not save.' }
  },
  label: 'Updating the warranty…',
}

export const ADMIN_TOOLS = [salesNumbers, repStandings, discounts, abandoned, updateLead, warrantyStatus] as AgentTool[]

/** For the prompt: what these let this person do, in a few words each. */
export function adminCapabilities(actor: Pick<Actor, 'sections' | 'role'>): string[] {
  const has = (...s: Parameters<typeof inSections>) => inSections(...s)(actor as Actor)
  return [
    has('overview', 'history') ? 'sales numbers for any dates' : null,
    has('sales_reps') ? 'the sales reps’ standings' : null,
    has('discounts') ? 'discount codes and their use' : null,
    has('abandoned') ? 'abandoned carts' : null,
    has('leads') ? 'move, claim, assign and mark leads called back' : has('applications') ? 'move dealer applications along' : null,
    has('warranties') ? 'approve warranty registrations, or mark one doesn’t qualify with a reason' : null,
    ['admin', 'developer'].includes(String((actor as Actor).role)) && has('orders') ? 'refund or cancel Shopify orders, each only with the button on its card (a spoken yes can’t do it: tell them to press it)' : null,
  ].filter((x): x is string => Boolean(x))
}
