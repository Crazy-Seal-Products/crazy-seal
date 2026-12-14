import { createAdminClient } from '@/lib/supabase/admin'
import { dayKey } from '@/lib/portal/admin/format'
import { LEAD_STATUSES, statusLabel } from '@/lib/portal/admin/lead-stages'
import { isNotMigrated } from '@/lib/portal/admin/lead-settings'
import { parsePeriod, periodLabel, windowFor, type Period } from '@/lib/portal/admin/ranges'
import type { Breakdown } from '@/lib/portal/admin/sales'
import { REGISTRATION_STATUSES } from '@/lib/portal/admin/warranty'
import { lastChange, readChangeRow, reviewIsOn } from '@/lib/warranty/review'
import { changeSentence, decisionLands } from '@/lib/warranty/review-shared'
import { recordHref } from '@/lib/notes/staff-notes'
import { inSections, type Actor, type AgentTool, type ExecuteResult } from '../types'
import { WARRANTY_TOOLS } from './warranty-tools'

/**
 * Curtis Live's reach into the rest of the admin (added 2026-12-13, "a fully permissible
 * administration assistant"): the numbers on Overview, Sales reps, Discounts and Abandoned carts
 * for any dates (the pages' own date bar: today, month to date, year to date or custom), and the
 * buttons on Leads and Warranties (the rest of the warranty buttons are in ./warranty-tools.ts:
 * asking for more, claims, transfers and fixing details). Each tool shows only to roles whose sections hold that page,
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
type LeadInput = { lead_id: string; action: LeadAction; status?: string; rep?: string; owner_seen?: string; expect_owner?: string }

/** Who has a lead now: their staff id and name, or nulls when it's unclaimed. Null when the lead isn't there. */
async function leadOwnerNow(id: string): Promise<{ id: string | null; name: string | null } | null> {
  const { data, error } = await createAdminClient().from('leads').select('owner_staff_id').eq('id', id).maybeSingle()
  if (error) throw new Error(isNotMigrated(error) ? 'Lead owners need the database update for lead owners (058), which hasn’t been applied yet.' : `leads: ${error.message}`)
  if (!data) return null
  const owner = (data.owner_staff_id as string | null) ?? null
  if (!owner) return { id: null, name: null }
  const { ownerMap } = await import('@/lib/portal/admin/lead-owners')
  return { id: owner, name: (await ownerMap()).get(owner)?.name ?? 'another rep' }
}

/** "Ann Lee", "ann", "unclaimed", "nobody": does what the person was shown match who has it now? */
function sameOwner(seen: string, now: string | null): boolean {
  const s = seen.trim().toLowerCase()
  if (!now) return s === '' || ['unclaimed', 'nobody', 'none', 'no one', 'unassigned'].includes(s)
  const n = now.toLowerCase()
  return s === n || n.split(/\s+/).includes(s) || n.includes(s)
}

const result = (r: { ok: boolean; message?: string; error?: string }, fallback: string): ExecuteResult =>
  r.ok ? { ok: true, message: r.message ?? fallback } : { ok: false, error: r.error ?? 'That didn’t work.' }

async function leadName(id: string): Promise<string | null> {
  const { data } = await createAdminClient().from('leads').select('name, email, phone').eq('id', id).maybeSingle()
  return data ? String(data.name || data.email || data.phone || 'This lead') : null
}

const updateLead: AgentTool<LeadInput> = {
  name: 'update_lead',
  description: `Change a lead (from find_leads or find_applications): action status (with status: ${LEAD_STATUSES.map((s) => s.key).join(', ')}), claim (a Sales rep takes an unclaimed lead), release (a rep gives back their own), assign (only an admin gives it to a rep, with rep: their name), unassign (only an admin), or called (they called the person back). For claim, release, assign and unassign, pass owner_seen: who find_leads showed has the lead (their name, or unclaimed), and tell the person who has it before changing that. Never take a lead from the rep who has it unless the person is an admin and said so. Only when the person asks for it.`,
  family: 'actions',
  risk: 'write',
  // Taking a lead from the rep who has it (assign or unassign while it's theirs) is a card the admin
  // presses, saying whose it is now; everything else happens at once, as on the page.
  direct: (input) => !((input.action === 'assign' || input.action === 'unassign') && input.expect_owner !== 'none'),
  allowed: inSections('leads', 'applications'),
  parameters: {
    type: 'object',
    properties: {
      lead_id: { type: 'string' },
      action: { type: 'string', enum: [...LEAD_ACTIONS] },
      status: { type: 'string', enum: LEAD_STATUSES.map((s) => s.key) },
      rep: { type: 'string', description: 'For assign: the sales rep\'s name.' },
      owner_seen: { type: 'string', description: 'For claim, release, assign and unassign: who find_leads showed has this lead (their name), or unclaimed.' },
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
    const ownerSeen = typeof raw.owner_seen === 'string' ? raw.owner_seen.trim().slice(0, 80) : ''
    // Set by propose from the lead as it was when the card was made (a staff id, or 'none').
    const expect = typeof raw.expect_owner === 'string' && (raw.expect_owner === 'none' || UUID_RE.test(raw.expect_owner)) ? raw.expect_owner : ''
    return { lead_id: raw.lead_id, action, ...(status ? { status } : {}), ...(rep ? { rep } : {}), ...(ownerSeen ? { owner_seen: ownerSeen } : {}), ...(expect ? { expect_owner: expect } : {}) }
  },
  // Only status works with Applications alone (dealer inquiries); everything else is the Leads page's.
  scope: async (actor, input) => input.action === 'status' || actor.sections.includes('leads') || 'That needs the Leads page, which this role doesn’t have.',
  propose: async (actor, input) => {
    const name = await leadName(input.lead_id)
    if (!name) return 'That lead wasn’t found.'
    if (input.action === 'claim' || input.action === 'release' || input.action === 'assign' || input.action === 'unassign') {
      const { assignsLeads } = await import('@/lib/portal/admin/lead-owners')
      const now = await leadOwnerNow(input.lead_id)
      if (!now) return 'That lead wasn’t found.'
      const has = now.name ? `${now.name} has it` : 'nobody has it (unclaimed)'
      // What the person was shown is out of date: tell them who has it now, and change nothing.
      if (input.owner_seen && !sameOwner(input.owner_seen, now.name)) {
        return `It changed since you looked: ${has} now, not ${input.owner_seen}. Tell the person who has it now, and change it only if they ask again.`
      }
      if ((input.action === 'assign' || input.action === 'unassign') && !(actor.kind === 'staff' && assignsLeads(actor))) {
        return `Only an admin can give a lead to a rep or take it from one. ${has}. Tell the person that; a Sales rep can claim it only while it's unclaimed.`
      }
      if (input.action === 'claim' && now.name) return `${has}, so it can’t be claimed. Tell the person; an admin can move it if needed.`
      if (input.action === 'assign' || input.action === 'unassign') {
        const taking = now.id ? `Take ${name} from ${now.name}` : ''
        const what = input.action === 'assign' ? (taking ? `${taking} and give it to ${input.rep}` : `Assign ${name} to ${input.rep}`) : taking ? `${taking} (unclaimed again)` : `Unassign ${name}`
        return {
          title: `${what}?`,
          lines: [{ label: 'Has it now', value: now.id ? `${now.name} (they’ll see it’s no longer theirs)` : 'Nobody (unclaimed)' }],
          confirmLabel: now.id ? 'Move it' : 'Save',
          action: `${what} (lead ${input.lead_id}; ${has} now)`,
          input: { ...input, expect_owner: now.id ?? 'none' },
        }
      }
    }
    const what =
      input.action === 'status'
        ? `Move ${name} to ${statusLabel(input.status!)}`
        : input.action === 'claim'
          ? `Claim ${name}`
          : input.action === 'release'
            ? `Release ${name} (unclaimed again)`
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
        // Only over the owner the card showed: if a rep claimed it (or it moved) since, assignLead
        // refuses and says who has it, so a lead is never taken from someone the person didn't see.
        if (!input.expect_owner) return { ok: false, error: 'Look the lead up again first, so you can say who has it now.' }
        const owner = input.expect_owner === 'none' ? null : String(input.expect_owner)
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

type WarrantyInput = { registration_id: string; status: string; reason?: string; seen_status?: string; anyway?: boolean }

/**
 * What Curtis can set a registration to: Approve, Doesn't qualify (with the reason), or back to To
 * review (takes back a Doesn't qualify, or undoes an approval while its certificate email hasn't
 * gone: the page's Put back and Undo approval). Asking the customer for more is request_warranty_info
 * (./warranty-tools.ts), with what's missing.
 */
const CURTIS_WARRANTY_STATUSES = REGISTRATION_STATUSES.filter((s) => s.key === 'approved' || s.key === 'not_approved' || s.key === 'submitted')

/** A status as Curtis read it off find_warranties: its key (submitted) or its label (To review, Doesn't qualify). */
const statusKey = (raw: unknown) => {
  const plain = (v: string) => v.toLowerCase().replace(/[’‘`]/g, "'").replace(/[_\s]+/g, ' ').trim()
  const want = typeof raw === 'string' ? plain(raw) : ''
  return want ? REGISTRATION_STATUSES.find((s) => plain(s.key) === want || plain(s.label) === want)?.key ?? null : null
}

/** What each status Curtis sets does, for "ask whether to … anyway". */
const WARRANTY_DOING: Record<string, { verb: string; decision: 'approve' | 'deny' | 'back' }> = {
  approved: { verb: 'approve it', decision: 'approve' },
  not_approved: { verb: 'mark it Doesn’t qualify', decision: 'deny' },
  submitted: { verb: 'put it back in To review', decision: 'back' },
}

const warrantyStatus: AgentTool<WarrantyInput> = {
  name: 'set_warranty_status',
  description: `Review a warranty registration (from find_warranties, type registration): ${CURTIS_WARRANTY_STATUSES.map((s) => `${s.key} (${s.label})`).join(', ')}. approved emails the customer their certificate when the registration came in under the review. not_approved (Doesn’t qualify) needs the reason in their words: ask for it if they didn't say; it's saved as a staff note, and nobody is emailed. submitted takes back a Doesn’t qualify, or undoes an approval (only while its certificate email hasn’t gone out: that email is then taken back); it goes back to where it was before, and nobody is emailed. To ask the customer for more photos or details, use request_warranty_info. Only when the person asks for it. Always pass seen_status: the registration's status as find_warranties last showed it (like To review). If someone changed it since, nothing happens and you're told who changed it, to what and why: tell the person in those words and ask whether to go ahead anyway; only if they say yes, call again with seen_status set to the status you just told them and anyway true.`,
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
      seen_status: { type: 'string', description: 'The registration’s status as you last showed it (from find_warranties, or the status you told them it changed to), like To review or submitted.' },
      anyway: { type: 'boolean', description: 'Only after you told them someone else changed it and they said to go ahead.' },
    },
    required: ['registration_id', 'status'],
  },
  parse: (raw) => {
    if (typeof raw.registration_id !== 'string' || !UUID_RE.test(raw.registration_id)) return 'registration_id must come from find_warranties.'
    const status = CURTIS_WARRANTY_STATUSES.find((s) => s.key === raw.status)?.key
    if (!status) return `status is one of ${CURTIS_WARRANTY_STATUSES.map((s) => s.key).join(', ')}.`
    const reason = typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 1000) : ''
    if (status === 'not_approved' && !reason) return 'Doesn’t qualify needs a reason: ask them why, then pass it as reason.'
    // The status Curtis showed them: a change since is told before anything happens.
    const seen = statusKey(raw.seen_status)
    if (raw.seen_status != null && raw.seen_status !== '' && !seen) return `seen_status is the status find_warranties showed: one of ${REGISTRATION_STATUSES.map((s) => `${s.key} (${s.label})`).join(', ')}.`
    const check = seen ? { seen_status: seen, ...(raw.anyway === true ? { anyway: true } : {}) } : {}
    return status === 'not_approved' ? { registration_id: raw.registration_id, status, reason, ...check } : { registration_id: raw.registration_id, status, ...check }
  },
  propose: async (actor, input) => {
    const reviewOn = await reviewIsOn()
    const { data } = await createAdminClient()
      .from('warranty_registrations')
      .select(reviewOn ? 'name, email, status, review_required' : 'name, email, status')
      .eq('id', input.registration_id)
      .maybeSingle<{ name: string | null; email: string | null; status: string | null; review_required?: boolean | null }>()
    if (!data) return 'That warranty registration wasn’t found.'
    const label = REGISTRATION_STATUSES.find((s) => s.key === input.status)!.label
    const who = String(data.name || data.email || 'this registration')
    // Someone else changed it since Curtis showed it: no card and nothing done. He tells them who
    // changed it, to what and why, and asks (the owner's decision of 2026-12-14: they can go ahead anyway).
    const now = data.status ?? 'submitted'
    if (input.seen_status && now !== input.seen_status) {
      const row = await readChangeRow(input.registration_id)
      const change = await lastChange(row ?? { id: input.registration_id, status: now }, actor.email)
      const doing = WARRANTY_DOING[input.status]
      const nowLabel = REGISTRATION_STATUSES.find((s) => s.key === change.status)?.label ?? change.status
      const lands = decisionLands(doing.decision, change.status, reviewOn && (row?.review_required ?? data.review_required) === true)
      return lands
        ? `Not done, and no card: ${who}’s registration changed since you showed it. ${changeSentence(change)} It’s ${nowLabel} now. Tell them that, and ask whether to ${doing.verb} anyway. Only if they say yes, call set_warranty_status again with seen_status "${change.status}" and anyway true.`
        : `Not done: ${who}’s registration changed since you showed it. ${changeSentence(change)} It’s ${nowLabel} now, so you can’t ${doing.verb} from here. Tell them.`
    }
    // Approving one filed under the review emails the certificate: the card says so, and to whom.
    const emails = input.status === 'approved' && reviewOn && data.review_required === true
    // Back to To review is the page's Undo approval, or Put back on a Doesn't qualify.
    const undo = input.status === 'submitted' && data.status === 'approved'
    const putBack = input.status === 'submitted' && data.status === 'not_approved'
    return {
      title: undo
        ? `Undo the approval of ${who}’s warranty registration?`
        : putBack
          ? `Take back Doesn’t qualify on ${who}’s warranty registration?`
          : input.status === 'submitted'
            ? `Put ${who}’s warranty registration back in To review?`
            : `Mark ${who}’s warranty registration ${label}?`,
      lines: input.reason ? [{ label: 'Why', value: input.reason }] : emails ? [{ label: 'Emails', value: String(data.email ?? 'the customer') }] : [],
      ...(input.reason
        ? { note: 'The reason is saved as a staff note on the registration. Nothing is emailed.' }
        : emails
          ? { note: 'Approving emails the customer their warranty certificate (and the installer a copy). A sent email can’t be taken back.' }
          : undo
            ? { note: 'Only while its certificate email hasn’t gone out: that email is taken back. Nothing is emailed.' }
            : { note: 'Nothing is emailed.' }),
      confirmLabel: emails ? 'Approve and email' : 'Save',
      action:
        (undo
          ? `Undo the approval of warranty registration ${input.registration_id} (${who}), taking back its certificate email if it hasn’t gone`
          : putBack
            ? `Take back Doesn’t qualify on warranty registration ${input.registration_id} (${who})`
            : `Set warranty registration ${input.registration_id} (${who}) to ${input.status}${input.reason ? ` because: ${input.reason}` : ''}`) +
        (input.anyway ? ', after being told someone else had changed it' : ''),
      input,
    }
  },
  execute: async (_actor, input) => {
    const label = REGISTRATION_STATUSES.find((s) => s.key === input.status)?.label ?? String(input.status)
    const { setRegistrationStatus } = await import('@/lib/portal/admin/warranty-actions')
    // With the status Curtis showed: a change made after the card or the yes is refused and says who.
    const check = input.seen_status ? { seen: String(input.seen_status), anyway: input.anyway === true } : null
    const r = await setRegistrationStatus(String(input.registration_id), String(input.status), input.reason ?? null, 'curtis_live', check)
    return r.ok
      ? { ok: true, message: r.message ?? `Marked ${label}.`, link: { href: recordHref('warranty', String(input.registration_id)) ?? '/portal/admin/warranties/', label: 'Open the registration' } }
      : { ok: false, error: r.error ?? 'Could not save.' }
  },
  label: 'Updating the warranty…',
}

export const ADMIN_TOOLS = [salesNumbers, repStandings, discounts, abandoned, updateLead, warrantyStatus, ...WARRANTY_TOOLS] as AgentTool[]

/** For the prompt: what these let this person do, in a few words each. */
export function adminCapabilities(actor: Pick<Actor, 'sections' | 'role'>): string[] {
  const has = (...s: Parameters<typeof inSections>) => inSections(...s)(actor as Actor)
  return [
    has('overview', 'history') ? 'sales numbers for any dates' : null,
    has('sales_reps') ? 'the sales reps’ standings' : null,
    has('discounts') ? 'discount codes and their use' : null,
    has('abandoned') ? 'abandoned carts' : null,
    has('leads') ? 'move, claim, assign and mark leads called back' : has('applications') ? 'move dealer applications along' : null,
    has('warranties') ? 'review warranty registrations: approve one, ask the customer for more (or send that request again), mark one doesn’t qualify with a reason, or undo either' : null,
    has('warranties') ? 'move warranty claims and transfers along with their notes, and fix the details on any warranty' : null,
    has('warranties')
      ? 'anything about a warranty that emails a customer or installer (an approval, a request for more, a claim update, the certificate again) only with the button on its card (a spoken yes can’t do it: tell them to press it)'
      : null,
    ['admin', 'developer'].includes(String((actor as Actor).role)) && has('orders') ? 'refund or cancel Shopify orders, each only with the button on its card (a spoken yes can’t do it: tell them to press it)' : null,
  ].filter((x): x is string => Boolean(x))
}
