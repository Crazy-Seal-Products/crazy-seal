import { createAdminClient } from '@/lib/supabase/admin'
import { formatKnowledge, searchKnowledge } from '@/lib/ai/knowledge'
import { loadAccountSummary } from '@/lib/contractor/account-summary'
import { listCustomers } from '@/lib/contractor/customers'
import { getDashboard } from '@/lib/contractor/dashboard'
import { listJobs } from '@/lib/contractor/jobs'
import { loadPortalOrders } from '@/lib/contractor/orders'
import { loadContractorPricing } from '@/lib/contractor/product-pricing'
import { listProjects } from '@/lib/contractor/projects'
import { can, ROLE_INFO, type Capability } from '@/lib/contractor/roles'
import { listTeam } from '@/lib/contractor/team-data'
import { INSTALL_STEP_LABEL, PROJECT_STAGE_LABEL, PROJECT_STAGES, type ProjectStage } from '@/lib/contractor/types'
import { loadPortalWarranties, registrationForOrder } from '@/lib/contractor/warranties'
import { registrationStatusLabel } from '@/lib/contractor/warranty-status'
import { PRO_STATUS_LABEL } from '@/lib/pro/config'
import { PRODUCT_INFO } from '@/lib/pricing/price-list-2027'
import { listContractorQuotes } from '@/lib/quotes/data'
import { projectNames } from '@/lib/quotes/portal'
import { QUOTE_STATUS_LABEL } from '@/lib/quotes/types'
import { addTicketReply, createTicket, getTicket as fullTicket, getTicketMessages, kindLabel, statusLabel, type Ticket } from '@/lib/support/tickets'
import { linkAttachments, readAttachments } from '@/lib/support/attachments'
import { MAX_ATTACHMENTS } from '@/lib/support/staff-types'
import { loadRoofWorkspace } from '@/lib/contractor/roofs'
import { CONDITION_LABEL, conditionOf, DEFICIENCY_STATUS_LABEL, isOpenDeficiency, bySeverity, SEVERITY_LABEL } from '@/lib/contractor/roof-shared'
import { getProgramContent } from '@/lib/portal/accelerator'
import { lessonKey } from '@/lib/portal/modules'
import type { AgentTool, ContractorActor, ExecuteResult, Proposal } from '../types'
import { searchPortalGuide } from './guide'
import { DEMO_REFUSAL, isDemoEmail } from '@/lib/contractor/demo'
import { onboardingHold } from '@/lib/onboarding/hold'
import { GET_STARTED } from '@/lib/onboarding/steps'

/**
 * Crazy Curtis's tools for contractors (docs/agents/architecture.md, section 7).
 *
 * Every lookup reads through the function the portal's own page uses, with the
 * viewer the page would have, so it sees exactly what the person's screen
 * shows and nothing more: their company's records, scoped to their role
 * (a sales rep's own customers, projects and quotes), never another company's
 * and never Crazy Seal's own notes, costs or other contractors. Each tool is
 * open to the same capability as its page (src/lib/contractor/roles.ts). The
 * two writes (a new support request, a reply on one) only propose: the person
 * confirms the card. Someone held at Get started can still use every lookup
 * and both writes; any other write refuses for them (refuseWhileHeld).
 */

type Tool<I extends Record<string, unknown> = Record<string, unknown>> = AgentTool<I, ContractorActor>

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const money = (n: number | null | undefined) => (n == null ? null : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : null)
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
/** Only the fields with something in them, so the model reads less. */
const compact = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)))
const json = (v: unknown) => JSON.stringify(v)

/** Matches a typed search against some of a record's words (spacing and punctuation don't count). */
function matcher(query: string): (...values: Array<string | null | undefined>) => boolean {
  const q = query.toLowerCase().replace(/^#/, '').trim()
  const squash = (v: string) => v.toLowerCase().replace(/[^a-z0-9@]/g, '')
  const qs = squash(q)
  return (...values) => !q || values.some((v) => !!v && (v.toLowerCase().includes(q) || (!!qs && squash(v).includes(qs))))
}

/**
 * A company page: on a contractor's team, with the person's capability (requirePortal). The whole
 * person, can(viewer, …): a Team member's switches count, as on their own pages (roles.ts).
 */
const company = (capability: Capability) => (a: ContractorActor) => Boolean(a.viewer) && can(a.viewer, capability)

/**
 * A page every account has (orders, warranties, rewards): on a team, the person’s capability; in the
 * personal portal, always (requireAccount). A base view has no account to look up.
 */
const account = (capability: Capability) => (a: ContractorActor) => a.account.hasAccount && (a.viewer ? can(a.viewer, capability) : true)

const QUERY = { type: 'string', description: 'Optional: a name, number or word to narrow the list' }

// ─── Help ────────────────────────────────────────────────────────────────

const portalHelp: Tool<{ question: string }> = {
  name: 'portal_help',
  description:
    'The portal guide: what each page in this contractor portal is for, how to do everyday jobs (register a warranty, make a quote, invite a teammate, check rewards…), and every “?” help note on every page (what a number, column, button or word means). Use it for every “how do I…” and “what does … mean” question about the portal before answering. The page they’re on counts first. It also says when their role can’t open a page.',
  family: 'help',
  risk: 'read',
  parameters: { type: 'object', properties: { question: { type: 'string', description: 'The question in a few words, e.g. "register a warranty"' } }, required: ['question'] },
  parse: (raw) => (str(raw.question, 300) ? { question: str(raw.question, 300) } : 'Say what to look up.'),
  allowed: () => true,
  run: async (actor, input, ctx) => searchPortalGuide(input.question, { who: actor.viewer, role: actor.contractorRole, currentPath: ctx.page.path }),
  label: 'Checking the portal guide…',
}

const productKnowledge: Tool<{ query: string }> = {
  name: 'search_knowledge',
  description:
    'Search Crazy Seal’s product and installation material (website pages, dealer notes): prep, coverage, cure times, which products go together, warranty terms. Use short keyword queries when the reference material you were given doesn’t cover the question.',
  family: 'help',
  risk: 'read',
  parameters: { type: 'object', properties: { query: { type: 'string', description: 'Keywords, e.g. "EPDM primer cure time"' } }, required: ['query'] },
  parse: (raw) => (str(raw.query, 200) ? { query: str(raw.query, 200) } : 'Give a search query.'),
  allowed: () => true,
  run: async (_actor, { query }) => formatKnowledge(await searchKnowledge(query, true, 5)),
  label: 'Searching Crazy Seal’s product info…',
}

// ─── Their account and company ───────────────────────────────────────────

const myAccount: Tool = {
  name: 'my_account',
  description:
    'Their account and company: their name and role, the company’s name, their Crazy Seal statuses (Member, Pro, Commercial, High volume), how many orders they’ve placed (this year too), warranties filed and orders still missing one, and how close they are to their next rebate (the Rewards page).',
  family: 'lookup',
  risk: 'read',
  parameters: { type: 'object', properties: {} },
  parse: () => ({}),
  // The Rewards page's own check (requireAccount('dashboard.view')).
  allowed: account('dashboard.view'),
  run: async (actor) => {
    const summary = await loadAccountSummary(actor.account.user)
    const role = actor.contractorRole ? ROLE_INFO[actor.contractorRole] : null
    return json(
      compact({
        name: actor.name,
        email: actor.email,
        company: actor.viewer?.contractorName ?? summary.businessName ?? null,
        role: role ? `${role.label}: ${role.summary}` : 'Not on a company team (personal portal)',
        statuses: summary.statuses.map((s) => PRO_STATUS_LABEL[s]),
        orders: summary.stats.orderCount,
        orders_this_year: summary.stats.orderCountThisYear,
        warranties_filed: summary.stats.warrantiesFiled,
        orders_missing_a_warranty: summary.stats.warrantiesMissing,
        orders_missing_a_warranty_list: summary.missingOrders.slice(0, 10).map((o) => `${o.name} (${day(o.createdAt)}${o.firstItem ? `, ${o.firstItem}` : ''})`),
        rebate: summary.rebate ? `${summary.rebate.remaining} more order${summary.rebate.remaining === 1 ? '' : 's'} to the next rebate (at ${summary.rebate.next} orders)` : null,
        rewards_page: '/portal/rewards/',
        note: summary.shopifyError ? 'Order numbers are temporarily unavailable.' : null,
      }),
    )
  },
  label: 'Checking your account…',
}

const myDashboard: Tool = {
  name: 'my_dashboard',
  description:
    'What needs doing and how the business is going (the Dashboard): pipeline value, open quotes, jobs installing, warranties waiting, new website quote requests, their own open work, jobs underway and the latest quotes. Use it for “what should I do today?” or “how are we doing?”.',
  family: 'lookup',
  risk: 'read',
  parameters: { type: 'object', properties: {} },
  parse: () => ({}),
  allowed: company('dashboard.view'),
  run: async (actor) => {
    const d = await getDashboard(actor.viewer!)
    // Without See prices the page leaves jobs' values out (they come back as 0): so does Curtis.
    const prices = can(actor.viewer, 'prices.view')
    const project = (p: { id: string; name: string; stage: ProjectStage; customer_name: string | null; value: number }) =>
      compact({ name: p.name, stage: PROJECT_STAGE_LABEL[p.stage], customer: p.customer_name, value: prices ? money(p.value) : null, link: `/portal/projects/${p.id}/` })
    return json(
      compact({
        pipeline: d.pipeline ? `${count(d.pipeline.count, 'open project')}${prices ? ` worth ${money(d.pipeline.value)}` : ''}` : null,
        open_quotes: d.openQuotes,
        installing: d.installing,
        warranties_waiting: d.warrantiesAwaiting,
        new_website_requests: d.newRequestCount,
        newest_website_requests: d.newRequests?.slice(0, 5).map(project),
        my_open_work: d.myWork?.slice(0, 8).map(project),
        underway: d.underway?.slice(0, 8).map(project),
        stages: d.stages?.filter((s) => s.count).map((s) => `${PROJECT_STAGE_LABEL[s.stage]}: ${s.count}${prices ? ` (${money(s.value)})` : ''}`),
        customers: d.customers,
        team: d.team,
        latest_quotes: d.recentQuotes?.slice(0, 5).map((q) => compact({ number: q.number, name: q.name, total: money(q.total), status: q.label, link: `/portal/quotes/${q.id}/` })),
      }),
    )
  },
  label: 'Checking your dashboard…',
}

const myTeam: Tool = {
  name: 'my_team',
  description: 'The people on their company’s portal team: name, email, role, whether they’re active or invited, and when they last signed in (the Team page).',
  family: 'lookup',
  risk: 'read',
  parameters: { type: 'object', properties: { query: QUERY } },
  parse: (raw) => ({ query: str(raw.query, 100) }),
  allowed: company('team.view'),
  run: async (actor, input) => {
    const match = matcher(String(input.query ?? ''))
    const team = (await listTeam(actor.viewer!.contractor.id)).filter((m) => match(m.name, m.email, m.title))
    if (!team.length) return 'No one on the team matches that.'
    return json(
      team.slice(0, 40).map((m) => compact({ name: m.name, email: m.email, role: ROLE_INFO[m.role]?.label ?? m.role, title: m.title, status: m.status, last_sign_in: day(m.last_login_at) })),
    )
  },
  label: 'Looking at your team…',
}

// ─── Orders ──────────────────────────────────────────────────────────────

type Fulfillment = { status?: string; displayStatus?: string; createdAt?: string; deliveredAt?: string; trackingInfo?: { company?: string; number?: string; url?: string }[] }

const myOrders: Tool<{ order: string; query: string; limit: number }> = {
  name: 'my_orders',
  description:
    'Their Crazy Seal orders, newest first (the Orders page): order number, date, total, payment, shipping, items, the projects each is linked to, and whether a warranty is registered for it. Give an order number to see that one with its shipments and tracking numbers.',
  family: 'lookup',
  risk: 'read',
  parameters: {
    type: 'object',
    properties: {
      order: { type: 'string', description: 'One order number, e.g. "#12345"' },
      query: { type: 'string', description: 'Optional: a product or customer name to narrow the list' },
      limit: { type: 'number', description: 'How many orders (default 10, at most 30)' },
    },
  },
  parse: (raw) => ({ order: str(raw.order, 30).replace(/^#/, ''), query: str(raw.query, 100), limit: Math.min(30, Math.max(1, Number(raw.limit) || 10)) }),
  allowed: account('orders.view'),
  run: async (actor, input) => {
    const { orders, shopifyError } = await loadPortalOrders(actor.account.user, actor.viewer?.contractor ?? null)
    if (!orders.length) return shopifyError ? `Orders can’t be loaded right now (${shopifyError}). Suggest trying again later.` : 'This account has no Crazy Seal orders yet.'
    const { registrations } = await loadPortalWarranties(actor.account.user, actor.viewer?.contractor ?? null, { orders, canAddInfo: !actor.viewer || can(actor.viewer, 'warranties.edit') })
    const row = (o: (typeof orders)[number]) =>
      compact({
        order: o.name,
        date: day(o.createdAt),
        total: money(o.total),
        payment: o.financialStatus,
        shipping: o.cancelled ? 'Cancelled' : (o.fulfillmentStatus ?? 'Unfulfilled'),
        customer: o.customerName,
        items: o.lines.map((l) => `${l.quantity} × ${l.title}`),
        projects: o.projects.map((p) => p.name),
        warranty: registrationForOrder(o.name, registrations) ? 'registered' : 'none yet',
      })
    if (input.order) {
      const o = orders.find((x) => x.name.replace(/^#/, '') === input.order)
      if (!o) return `Order #${input.order} isn’t one of this account’s orders. Check the number, or it may be newer than the last update.`
      // Shipments and tracking, from the store copy of this very order (already known to be theirs).
      const { data } = await createAdminClient().from('shopify_orders').select('payload').eq('shopify_id', o.shopifyId).maybeSingle()
      const fulfillments = ((data?.payload as { fulfillments?: Fulfillment[] } | null)?.fulfillments ?? []).map((f) =>
        compact({
          status: f.displayStatus ?? f.status ?? null,
          shipped: day(f.createdAt),
          delivered: day(f.deliveredAt),
          tracking: (f.trackingInfo ?? []).map((t) => [t.company, t.number, t.url].filter(Boolean).join(' ')),
        }),
      )
      return json({ ...row(o), shipments: fulfillments.length ? fulfillments : 'No shipments yet.' })
    }
    const match = matcher(input.query)
    const list = orders.filter((o) => match(o.name, o.customerName, ...o.lines.map((l) => l.title))).slice(0, input.limit)
    return list.length ? json({ total_orders: orders.length, showing: list.map(row) }) : 'No orders match that.'
  },
  label: 'Looking up your orders…',
}

// ─── Warranties ──────────────────────────────────────────────────────────

const CLAIM_STATUS: Record<string, string> = { submitted: 'Submitted', in_review: 'In review', resolved: 'Resolved', denied: 'Denied' }
const TRANSFER_STATUS: Record<string, string> = { submitted: 'Submitted', processed: 'Processed', denied: 'Denied' }

const myWarranties: Tool<{ query: string }> = {
  name: 'my_warranties',
  description:
    'Their warranty registrations, claims and transfers with their status (the Warranties page): the customer, the order number, when it was filed and by whom, the project, and the certificate link. Registration statuses: Pending review (Crazy Seal is reviewing it; the owner gets the certificate once it’s approved), Needs more info (Crazy Seal asked for more photos or details: the Warranties page has an Add photos link), Approved, Doesn’t qualify (Crazy Seal’s team found it doesn’t qualify; they never say why here). needs_more_info counts the ones waiting on more photos or details.',
  family: 'lookup',
  risk: 'read',
  parameters: { type: 'object', properties: { query: QUERY } },
  parse: (raw) => ({ query: str(raw.query, 100) }),
  allowed: account('warranties.view'),
  run: async (actor, input) => {
    const w = await loadPortalWarranties(actor.account.user, actor.viewer?.contractor ?? null, { canAddInfo: !actor.viewer || can(actor.viewer, 'warranties.edit') })
    const match = matcher(input.query)
    const registrations = w.registrations.filter((r) => match(r.name, r.orderNumber, r.project?.name))
    const claims = w.claims.filter((c) => match(c.name, c.orderNumber, c.project?.name))
    const transfers = w.transfers.filter((t) => match(t.newOwnerName, t.orderNumber))
    if (!registrations.length && !claims.length && !transfers.length) return input.query ? 'No warranties match that.' : 'No warranties filed yet.'
    return json(
      compact({
        page: '/portal/warranties/',
        registrations: registrations.slice(0, 25).map((r) =>
          compact({ customer: r.name, order: r.orderNumber, status: registrationStatusLabel(r.status), filed: day(r.createdAt), filed_by: r.filedBy, project: r.project?.name, certificate: r.certificateUrl }),
        ),
        claims: claims.slice(0, 15).map((c) => compact({ customer: c.name, order: c.orderNumber, status: CLAIM_STATUS[c.status] ?? c.status, filed: day(c.createdAt), what_failed: c.summary?.slice(0, 200), project: c.project?.name })),
        transfers: transfers.slice(0, 15).map((t) => compact({ new_owner: t.newOwnerName, order: t.orderNumber, status: TRANSFER_STATUS[t.status] ?? t.status, filed: day(t.createdAt) })),
        needs_more_info: w.registrations.filter((r) => r.status === 'flagged').length || null,
      }),
    )
  },
  label: 'Looking up your warranties…',
}

// ─── Selling ─────────────────────────────────────────────────────────────

const myQuotes: Tool<{ query: string; status: string }> = {
  name: 'my_quotes',
  description:
    'Their Crazy Seal material quotes, newest first (the Quote builder’s list): number, customer, project, status (Open, At checkout, Ordered, Lost, Cancelled), total, and when the price runs out. A sales rep sees the quotes they made; roles that see the whole company see all.',
  family: 'lookup',
  risk: 'read',
  parameters: {
    type: 'object',
    properties: { query: QUERY, status: { type: 'string', enum: ['open', 'checkout', 'ordered', 'lost', 'cancelled'], description: 'Optional: only quotes with this status' } },
  },
  parse: (raw) => ({ query: str(raw.query, 100), status: str(raw.status, 20) }),
  allowed: company('quotes.view'),
  run: async (actor, input) => {
    const v = actor.viewer!
    const mine = !can(v, 'sales.view_all')
    const quotes = await listContractorQuotes(v.contractor.id, { createdBy: mine ? v.proUserId : null })
    const names = await projectNames(v.contractor.id, quotes.map((q) => q.project_id ?? ''))
    const match = matcher(input.query)
    const now = Date.now()
    const list = quotes.filter((q) => (!input.status || q.status === input.status) && match(q.number, q.name, q.company, q.email, names.get(q.project_id ?? '')))
    if (!list.length) return quotes.length ? 'No quotes match that.' : 'No quotes yet. They make one with Sell › Quote builder.'
    return json({
      total_quotes: quotes.length,
      showing: list.slice(0, 20).map((q) =>
        compact({
          number: q.number,
          customer: [q.name, q.company].filter(Boolean).join(', '),
          project: names.get(q.project_id ?? '') ?? null,
          status: QUOTE_STATUS_LABEL[q.status] ?? q.status,
          total: money(q.total),
          priced: day(q.priced_at),
          price_holds_until: q.status === 'open' || q.status === 'checkout' ? (Date.parse(q.expires_at) > now ? day(q.expires_at) : 'ended: refresh the price') : null,
          link: `/portal/quotes/${q.id}/`,
        }),
      ),
    })
  },
  label: 'Looking up your quotes…',
}

const myCustomers: Tool<{ query: string }> = {
  name: 'my_customers',
  description: 'Their customers (the Customers page): name, type, contact person, phone, email, town, who on the team has them, and how many projects (open and in all). A sales rep sees only their own.',
  family: 'lookup',
  risk: 'read',
  parameters: { type: 'object', properties: { query: QUERY } },
  parse: (raw) => ({ query: str(raw.query, 100) }),
  allowed: company('customers.view'),
  run: async (actor, input) => {
    const all = await listCustomers(actor.viewer!)
    const match = matcher(input.query)
    const list = all.filter((c) => match(c.name, c.contact_name, c.email, c.phone, c.city))
    if (!list.length) return all.length ? 'No customers match that.' : 'No customers yet.'
    return json({
      total_customers: all.length,
      showing: list.slice(0, 20).map((c) =>
        compact({
          name: c.name,
          type: c.type,
          contact: c.contact_name,
          phone: c.phone,
          email: c.email,
          town: [c.city, c.state].filter(Boolean).join(', '),
          assigned_to: c.owner_name,
          projects: `${c.open_projects} open of ${c.projects}`,
          link: `/portal/customers/${c.id}/`,
        }),
      ),
    })
  },
  label: 'Looking up your customers…',
}

const myProjects: Tool<{ query: string; stage: string; include_lost: boolean }> = {
  name: 'my_projects',
  description:
    'Their pipeline (the Pipeline page): each project’s name, stage (Lead, Quoted, Won, Materials ordered, Installing, Complete, Lost), value, customer, who has it, roof type and size, and the dates. A sales rep sees their own. Lost ones only when asked.',
  family: 'lookup',
  risk: 'read',
  parameters: {
    type: 'object',
    properties: {
      query: QUERY,
      stage: { type: 'string', enum: [...PROJECT_STAGES], description: 'Optional: only this stage' },
      include_lost: { type: 'boolean', description: 'Include lost projects' },
    },
  },
  parse: (raw) => ({ query: str(raw.query, 100), stage: (PROJECT_STAGES as readonly string[]).includes(String(raw.stage)) ? String(raw.stage) : '', include_lost: raw.include_lost === true || raw.stage === 'lost' }),
  allowed: company('projects.view'),
  run: async (actor, input) => {
    const all = await listProjects(actor.viewer!, { includeLost: input.include_lost })
    // Without See prices the page leaves each job's value out (it comes back as 0): so does Curtis.
    const prices = can(actor.viewer, 'prices.view')
    const match = matcher(input.query)
    const list = all.filter((p) => (!input.stage || p.stage === input.stage) && match(p.name, p.customer_name, p.assignee_name, p.roof_type))
    if (!list.length) return all.length ? 'No projects match that.' : 'No projects yet.'
    return json({
      total_projects: all.length,
      showing: list.slice(0, 20).map((p) =>
        compact({
          name: p.name,
          stage: PROJECT_STAGE_LABEL[p.stage],
          install_step: p.install_step ? INSTALL_STEP_LABEL[p.install_step] : null,
          value: prices ? money(p.value) : null,
          customer: p.customer_name,
          assigned_to: p.assignee_name,
          roof: [p.roof_type, p.sqft ? `${p.sqft.toLocaleString('en-US')} sq ft` : null].filter(Boolean).join(', '),
          expected_close: p.expected_close,
          start_date: p.start_date,
          completed_on: p.completed_on,
          source: p.source,
          link: `/portal/projects/${p.id}/`,
        }),
      ),
    })
  },
  label: 'Looking at your pipeline…',
}

const myJobs: Tool<{ query: string }> = {
  name: 'my_jobs',
  description:
    'Jobs they’ve won and are doing (the Jobs page): stage, install step (Clean & prep, Seams & details, First coat, Second coat), crew, start and finish dates, the operations lead, how many orders are linked, and whether the warranty is registered.',
  family: 'lookup',
  risk: 'read',
  parameters: { type: 'object', properties: { query: QUERY } },
  parse: (raw) => ({ query: str(raw.query, 100) }),
  allowed: company('projects.view'),
  run: async (actor, input) => {
    const all = await listJobs(actor.viewer!)
    const match = matcher(input.query)
    const list = all.filter((j) => match(j.name, j.customer_name, j.crew, j.ops_lead_name))
    if (!list.length) return all.length ? 'No jobs match that.' : 'No jobs yet: a project becomes a job once it’s won.'
    return json(
      list.slice(0, 20).map((j) =>
        compact({
          name: j.name,
          stage: PROJECT_STAGE_LABEL[j.stage],
          install_step: j.install_step ? INSTALL_STEP_LABEL[j.install_step] : null,
          customer: j.customer_name,
          crew: j.crew,
          operations_lead: j.ops_lead_name,
          start_date: j.start_date,
          completed_on: j.completed_on,
          orders_linked: j.orders,
          warranty: j.warranty_registered ? 'registered' : 'not yet',
          link: `/portal/projects/${j.id}/`,
        }),
      ),
    )
  },
  label: 'Looking at your jobs…',
}

const myPrices: Tool = {
  name: 'my_prices',
  description:
    'Crazy Seal’s prices for their company (the Catalog page): the price list (small-project prices, prices per gallon by roof size, totes, caulk, clean and tape), the discount their quotes get and why, how many orders they have, and the free-shipping line. For a whole roof’s price, point them to the Quote builder.',
  family: 'lookup',
  risk: 'read',
  parameters: { type: 'object', properties: {} },
  parse: () => ({}),
  allowed: company('catalog.view'),
  run: async (actor) => {
    // The page's own read: it holds Crazy Seal's costs, so only the browser-safe parts go on.
    const p = await loadContractorPricing(actor.viewer!)
    const l = p.priceList
    return json(
      compact({
        their_discount: p.discount ? `${p.discount.pct}% (${p.discount.name})` : 'none right now',
        their_orders: p.orderCount,
        order_count_discounts: p.settings.job_discounts?.map((d) => `${d.pct}% from ${d.minOrders} orders`),
        small_projects_and_rv: compact({
          [PRODUCT_INFO.seal.name]: l.retail.seal ? `${money(l.retail.seal)} a gallon` : null,
          [PRODUCT_INFO.patch.name]: l.retail.patch ? `${money(l.retail.patch)} a gallon` : null,
          [PRODUCT_INFO.caulk.name]: l.retail.caulk ? `${money(l.retail.caulk)} a tube` : null,
        }),
        by_roof_size: l.bands.map((b) => `${b.minSqft.toLocaleString('en-US')}${b.maxSqft ? `–${b.maxSqft.toLocaleString('en-US')}` : '+'} sq ft: ${money(b.perGallon)} a gallon of Crazy Seal or Crazy Patch`),
        tote: `${l.tote.gallons}-gallon tote of Crazy Seal: ${money(l.tote.perGallon)} a gallon`,
        project_prices: `${PRODUCT_INFO.caulk.name} ${money(l.project.caulk)} a tube, ${PRODUCT_INFO.clean.name} ${money(l.project.clean)} a gallon, ${PRODUCT_INFO.tape.name} ${money(l.project.tape)} a ${PRODUCT_INFO.tape.unit}`,
        free_shipping: p.settings.free_shipping_over ? `on direct orders over ${money(p.settings.free_shipping_over)}` : null,
        note: 'List prices before their discount. The Quote builder gives a roof’s exact price.',
        catalog_page: '/portal/catalog/',
      }),
    )
  },
  label: 'Checking your prices…',
}

// ─── Support requests ────────────────────────────────────────────────────

const TICKET_COLS = 'id, number, kind, status, subject, pro_user_id, pro_unread, resolution, created_at, updated_at, last_reply_at'
type TicketRow = Pick<Ticket, 'id' | 'number' | 'kind' | 'status' | 'subject' | 'pro_user_id' | 'pro_unread' | 'resolution' | 'created_at' | 'updated_at' | 'last_reply_at'>

/** One of this account's own requests, by its number. */
async function ownTicket(actor: ContractorActor, number: number): Promise<TicketRow | null> {
  const { data } = await createAdminClient().from('support_tickets').select(TICKET_COLS).eq('number', number).eq('pro_user_id', actor.proUserId).maybeSingle<TicketRow>()
  return data ?? null
}

const TICKET_NUMBER = { type: 'number', description: 'The request number, e.g. 104' }
const ticketNumber = (raw: Record<string, unknown>) => {
  const n = Number(String(raw.number ?? '').replace(/^#/, ''))
  return Number.isInteger(n) && n > 0 ? n : null
}

const myTickets: Tool = {
  name: 'my_support_requests',
  description: 'Their requests to the Crazy Seal team: number, subject, type, status, and whether there’s a reply they haven’t read. To show a reply, open that request with get_support_request.',
  family: 'tickets',
  risk: 'read',
  parameters: { type: 'object', properties: {} },
  parse: () => ({}),
  allowed: (a) => a.account.hasAccount,
  run: async (actor) => {
    const { data } = await createAdminClient().from('support_tickets').select(TICKET_COLS).eq('pro_user_id', actor.proUserId).order('updated_at', { ascending: false }).limit(20).returns<TicketRow[]>()
    if (!data?.length) return 'They have no support requests yet.'
    return json(
      data.map((t) => compact({ number: t.number, subject: t.subject, type: kindLabel(t.kind), status: statusLabel(t.status), new_reply: t.pro_unread || null, updated: day(t.updated_at), page: '/portal/support/' })),
    )
  },
  label: 'Checking your support requests…',
}

const getTicket: Tool<{ number: number }> = {
  name: 'get_support_request',
  description: 'One of their requests to the Crazy Seal team in full: its status and every reply (never staff’s internal notes).',
  family: 'tickets',
  risk: 'read',
  parameters: { type: 'object', properties: { number: TICKET_NUMBER }, required: ['number'] },
  parse: (raw) => {
    const number = ticketNumber(raw)
    return number ? { number } : 'Give the request number, e.g. 104.'
  },
  allowed: (a) => a.account.hasAccount,
  run: async (actor, { number }) => {
    const t = await ownTicket(actor, number)
    if (!t) return `Request #${number} isn’t one of theirs.`
    const messages = await getTicketMessages(t.id, false)
    // Curtis showing them the request counts as reading it, as opening it on the page does. Not in a
    // View as (staff looking leave it unread), and only while nothing new has come in since this read.
    if (t.pro_unread && !actor.viewAs) {
      let clear = createAdminClient().from('support_tickets').update({ pro_unread: false }).eq('id', t.id).eq('updated_at', t.updated_at)
      clear = t.last_reply_at ? clear.eq('last_reply_at', t.last_reply_at) : clear.is('last_reply_at', null)
      await clear
    }
    return json(
      compact({
        number: t.number,
        subject: t.subject,
        type: kindLabel(t.kind),
        status: statusLabel(t.status),
        resolution: t.status === 'resolved' || t.status === 'wont_fix' ? t.resolution : null,
        new_reply: t.pro_unread || null,
        messages: messages.slice(-12).map((m) => ({ from: m.author_type === 'staff' ? m.author_name || 'Crazy Seal Support' : m.author_type === 'pro' ? 'They wrote' : m.author_name || 'Support agent', at: day(m.created_at), text: m.body.slice(0, 1200) })),
      }),
    )
  },
  label: 'Opening that request…',
}

const REQUEST_TYPES = [
  { key: 'dealer_support', label: 'Question or problem' },
  { key: 'feature_request', label: 'Idea for the portal' },
  { key: 'general_feedback', label: 'Feedback' },
] as const
type RequestType = (typeof REQUEST_TYPES)[number]['key']
const URGENCY = [
  { key: 'normal', label: 'Normal' },
  { key: 'high', label: 'Urgent' },
] as const

type RequestInput = { subject: string; details: string; kind: RequestType; urgency: 'normal' | 'high'; page: string; attachments: string[] }

const handles = (v: unknown) => (Array.isArray(v) ? v.filter((h): h is string => typeof h === 'string').slice(0, 20) : [])
const photoLabel = (list: { kind: string }[]) => {
  const photos = list.filter((a) => a.kind !== 'video').length
  const videos = list.length - photos
  return [photos ? count(photos, 'photo') : '', videos ? count(videos, 'video') : ''].filter(Boolean).join(' and ')
}

/** Who filed it and from where, at the end of what Crazy Seal reads. Staff in View as are named. */
function filedFrom(actor: ContractorActor, page: string): string {
  return [
    '',
    '—',
    `Sent with Crazy Curtis from the contractor portal${page ? ` (${page})` : ''}.`,
    actor.viewer ? `Company: ${actor.viewer.contractorName} · ${ROLE_INFO[actor.viewer.role].label}` : 'Personal portal (not on a company team).',
    ...(actor.viewAs ? [`Filed by Crazy Seal staff (${actor.viewAs.adminName}, ${actor.viewAs.adminEmail}) while using this account with View as.`] : []),
  ].join('\n')
}

const openRequest: Tool<RequestInput> = {
  name: 'open_support_request',
  description:
    'Send a request to the Crazy Seal team for them: a question or problem a person needs to handle (an order problem, a pricing or account change, a warranty decision, anything you can’t answer), an idea for the portal, or feedback. Only after they’ve said they want it sent. Write the subject and details so a teammate can act without reading the chat (order numbers, customer, what they already tried). A card shows it; they press Send request.',
  family: 'tickets',
  risk: 'write',
  parameters: {
    type: 'object',
    properties: {
      subject: { type: 'string', description: 'One line, e.g. "Order #12345 arrived with a damaged pail"' },
      details: { type: 'string', description: 'What they need, what you already checked, numbers involved' },
      kind: { type: 'string', enum: REQUEST_TYPES.map((t) => t.key), description: 'dealer_support for a question or problem; feature_request for an idea; general_feedback for feedback' },
      urgent: { type: 'boolean', description: 'True only if a job is blocked or a roof is leaking now' },
    },
    required: ['subject', 'details'],
  },
  parse: (raw) => {
    const subject = str(raw.subject, 150)
    const details = str(raw.details, 4000)
    if (!subject || !details) return 'Give a one-line subject and the details.'
    const kind = REQUEST_TYPES.some((t) => t.key === raw.kind) ? (raw.kind as RequestType) : 'dealer_support'
    const urgency = raw.urgency === 'high' || raw.urgent === true ? 'high' : 'normal'
    return { subject, details, kind, urgency, page: str(raw.page, 300), attachments: handles(raw.attachments) }
  },
  allowed: (a) => a.account.hasAccount,
  // The card's type and urgency can change before sending, and photos added (or taken out) after it showed up.
  editable: ['kind', 'urgency', 'attachments', 'removedAttachments'],
  mergeEdits: (saved, changes) => {
    const removed = new Set(handles(changes.removedAttachments))
    const attachments = [...new Set([...handles(changes.attachments), ...handles(saved.attachments)])].filter((h) => !removed.has(h)).slice(0, MAX_ATTACHMENTS)
    const merged: Record<string, unknown> = { ...saved, ...changes, attachments }
    delete merged.removedAttachments
    return merged
  },
  propose: async (actor, input, ctx): Promise<Proposal> => {
    // The photos they added below the chat (only ones signed for this account).
    const photos = readAttachments(ctx.attachments, actor.email)
    return {
      title: 'Send this to the Crazy Seal team?',
      lines: [
        { label: 'Subject', value: input.subject },
        { label: 'Details', value: input.details },
        ...(photos.length ? [{ label: 'With', value: photoLabel(photos) }] : []),
      ],
    fields: [
      { name: 'kind', label: 'Type', options: REQUEST_TYPES.map((t) => ({ key: t.key, label: t.label })), value: input.kind },
      { name: 'urgency', label: 'Urgency', options: URGENCY.map((u) => ({ key: u.key, label: u.label })), value: input.urgency, help: 'Urgent is for a job that’s stuck or a roof leaking now.' },
    ],
      note: 'The team answers by email, and Curtis can show you their answer any time.',
      confirmLabel: 'Send request',
      action: `Send a ${REQUEST_TYPES.find((t) => t.key === input.kind)!.label.toLowerCase()} to the Crazy Seal team: "${input.subject}"`,
      input: { ...input, page: ctx.page.path, attachments: photos.length ? ctx.attachments.filter((h) => readAttachments([h], actor.email).length > 0).slice(0, MAX_ATTACHMENTS) : [] },
    }
  },
  execute: async (actor, input, ctx): Promise<ExecuteResult> => {
    // A View as New contractor demo (src/lib/contractor/demo.ts) sends the team nothing: say so plainly.
    if (isDemoEmail(actor.email)) return { ok: false, error: DEMO_REFUSAL }
    const user = actor.account.user
    const ticket = await createTicket({
      kind: input.kind,
      subject: input.subject,
      body: `${input.details}${filedFrom(actor, input.page)}`,
      author: { type: 'pro', name: user.business_name || user.display_name || actor.name, email: actor.email },
      conversationId: ctx.conversationId,
      proUserId: actor.proUserId,
      contact: { name: user.business_name || user.display_name || actor.name, email: actor.email, phone: user.phone },
      priority: input.urgency,
    })
    if (!ticket) return { ok: false, error: 'The request couldn’t be sent. Ask Curtis to try again.' }
    // Their photos go on the request (only ones signed for this account; a photo already on another request stays there).
    const photos = readAttachments(input.attachments, actor.email)
    const linked = photos.length ? await linkAttachments({ ticketId: ticket.id, conversationId: ctx.conversationId, attachments: photos }) : { linked: 0, keys: [], fallback: null }
    if (linked.fallback) await addTicketReply(ticket, { authorType: 'pro', name: user.business_name || user.display_name || actor.name, email: actor.email, body: `Photos:\n${linked.fallback}` }).catch(() => undefined)
    // Only the photos on this request (one already on another of their requests stays there).
    const on = linked.fallback ? photos : photos.filter((p) => linked.keys.includes(p.key))
    const withPhotos = on.length ? ` with ${photoLabel(on)}` : ''
    return { ok: true, message: `Sent as request #${ticket.number}${withPhotos}. The team answers by email, and Curtis can show you their answer any time.` }
  },
  label: 'Getting your request ready…',
}

const replyToRequest: Tool<{ number: number; reply: string }> = {
  name: 'reply_to_support_request',
  description: 'Add their reply to one of their own requests to the Crazy Seal team (to answer the team, or add details). Only when they ask. A card shows it; they press Send reply.',
  family: 'tickets',
  risk: 'write',
  parameters: { type: 'object', properties: { number: TICKET_NUMBER, reply: { type: 'string', description: 'Their reply, in their words' } }, required: ['number', 'reply'] },
  parse: (raw) => {
    const number = ticketNumber(raw)
    const reply = str(raw.reply, 4000)
    return number && reply ? { number, reply } : 'Give the request number and the reply.'
  },
  allowed: (a) => a.account.hasAccount,
  scope: async (actor, { number }) => ((await ownTicket(actor, number)) ? true : `Request #${number} isn’t one of theirs.`),
  propose: async (_actor, input) => ({
    title: `Reply on request #${input.number}?`,
    lines: [{ label: 'Your reply', value: input.reply }],
    confirmLabel: 'Send reply',
    note: 'The Crazy Seal team sees it under the request.',
    action: `Add their reply to their support request #${input.number}`,
    input,
  }),
  execute: async (actor, { number, reply }) => {
    const own = await ownTicket(actor, number)
    // The whole ticket (who it's assigned to): a reply moves it back to In progress and tells them.
    const t = own ? await fullTicket(own.id) : null
    if (!t) return { ok: false, error: `Request #${number} isn’t one of theirs.` }
    const user = actor.account.user
    const note = actor.viewAs ? `\n\n— Added by Crazy Seal staff (${actor.viewAs.adminName}) with View as.` : ''
    await addTicketReply(t, { authorType: 'pro', name: user.business_name || user.display_name || actor.name, email: actor.email, body: `${reply}${note}` })
    return { ok: true, message: `Your reply is on request #${number}.` }
  },
  label: 'Getting your reply ready…',
}

// ─── Roofs and training ──────────────────────────────────────────────────

const condition = (score: number | null) => (score == null ? 'not scored yet' : `${CONDITION_LABEL[conditionOf(score)]} (${score})`)
const NO_ROOFS = 'The roof records aren’t switched on for this portal yet.'

const myRoofs: Tool<{ query: string }> = {
  name: 'my_roofs',
  description:
    'The buildings and roofs they look after (Roofs › Roof assets and Portfolio): each roof’s building and customer, type, system and size, its condition from the latest inspection (Good, Fair, Poor, Critical, with the 0–100 score), when it was last inspected and when the next inspection is due (overdue ones marked), and how many problems are still open. A sales rep sees their own.',
  family: 'lookup',
  risk: 'read',
  parameters: { type: 'object', properties: { query: QUERY } },
  parse: (raw) => ({ query: str(raw.query, 100) }),
  allowed: company('roofs.view'),
  run: async (actor, input) => {
    const loaded = await loadRoofWorkspace(actor.viewer!)
    if (!loaded.ready) return NO_ROOFS
    const w = loaded.data
    const match = matcher(input.query)
    const roofs = w.roofs.filter((r) => match(r.name, r.tag, r.facility_name, r.customer_name, r.roof_type, r.system))
    if (!roofs.length) return w.roofs.length ? 'No roofs match that.' : 'No roofs added yet. They add a building and its roofs under Roofs › Portfolio.'
    const overdue = w.roofs.filter((r) => r.next_inspection_on && r.next_inspection_on < w.today)
    return json(
      compact({
        buildings: w.facilities.length,
        roofs: w.roofs.length,
        inspections_overdue: overdue.length || null,
        condition_scale: 'Condition score 0 to 100 from the latest inspection: 80 and up Good, 60–79 Fair, 40–59 Poor, under 40 Critical.',
        showing: roofs.slice(0, 20).map((r) =>
          compact({
            roof: r.tag ? `${r.name} (${r.tag})` : r.name,
            building: r.facility_name,
            customer: r.customer_name,
            type: [r.roof_type, r.system].filter(Boolean).join(', '),
            size: r.area_sqft ? `${r.area_sqft.toLocaleString('en-US')} sq ft` : null,
            installed: r.year_installed,
            condition: condition(r.condition_score),
            last_inspected: r.last_inspected_on,
            next_inspection: r.next_inspection_on ? `${r.next_inspection_on}${r.next_inspection_on < w.today ? ' (overdue)' : ''}` : null,
            open_problems: r.open_deficiencies || null,
            looked_after_by: r.owner_name,
            link: `/portal/roofs/${r.id}/`,
          }),
        ),
      }),
    )
  },
  label: 'Looking at your roofs…',
}

const myInspections: Tool<{ query: string }> = {
  name: 'my_inspections',
  description:
    'Roof check-ups (Roofs › Inspections): the latest inspections (kind, date, roof, who did it, the score and summary), the roofs due or overdue for one, and the problems found that still need work, worst first (severity, status, estimated cost). A sales rep sees their own roofs’.',
  family: 'lookup',
  risk: 'read',
  parameters: { type: 'object', properties: { query: QUERY } },
  parse: (raw) => ({ query: str(raw.query, 100) }),
  allowed: company('roofs.view'),
  run: async (actor, input) => {
    const loaded = await loadRoofWorkspace(actor.viewer!, { inspections: true, deficiencies: true })
    if (!loaded.ready) return NO_ROOFS
    const w = loaded.data
    const roofName = new Map(w.roofs.map((r) => [r.id, r.tag ? `${r.name} (${r.tag})` : r.name]))
    const building = new Map(w.roofs.map((r) => [r.id, r.facility_name]))
    const match = matcher(input.query)
    const onRoof = (id: string) => match(roofName.get(id), building.get(id))
    const soon = new Date(Date.parse(`${w.today}T12:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10)
    const due = w.roofs
      .filter((r) => r.next_inspection_on && r.next_inspection_on <= soon && onRoof(r.id))
      .sort((a, b) => String(a.next_inspection_on).localeCompare(String(b.next_inspection_on)))
    const inspections = w.inspections.filter((i) => onRoof(i.roof_asset_id)).sort((a, b) => b.inspected_on.localeCompare(a.inspected_on))
    const problems = w.deficiencies.filter((d) => isOpenDeficiency(d) && onRoof(d.roof_asset_id)).sort(bySeverity)
    if (!due.length && !inspections.length && !problems.length) return w.roofs.length ? 'Nothing matches that: no inspections, none due, and no open problems.' : 'No roofs added yet, so no inspections.'
    return json(
      compact({
        page: '/portal/roofs/inspections/',
        due_in_the_next_30_days_or_overdue: due.slice(0, 15).map((r) => compact({ roof: roofName.get(r.id), building: r.facility_name, due: r.next_inspection_on, overdue: r.next_inspection_on! < w.today || null, link: `/portal/roofs/${r.id}/` })),
        latest_inspections: inspections.slice(0, 10).map((i) =>
          compact({ roof: roofName.get(i.roof_asset_id), building: building.get(i.roof_asset_id), kind: i.kind, date: i.inspected_on, inspector: i.inspector_name, condition: condition(i.condition_score), summary: i.summary?.slice(0, 200), link: `/portal/roofs/${i.roof_asset_id}/` }),
        ),
        open_problems: problems.slice(0, 15).map((d) =>
          compact({ problem: d.title, roof: roofName.get(d.roof_asset_id), where_on_the_roof: d.location, severity: SEVERITY_LABEL[d.severity], status: DEFICIENCY_STATUS_LABEL[d.status], estimated_cost: money(d.est_cost) }),
        ),
      }),
    )
  },
  label: 'Checking your inspections…',
}

const myTraining: Tool = {
  name: 'my_training',
  description:
    'The training program (Grow › Training): each module and its lessons (title, kind, minutes), which lessons they’ve finished on this device, and the next lesson to do, with its link. Progress is saved in their browser, so another phone or computer may show a different count.',
  family: 'lookup',
  risk: 'read',
  parameters: { type: 'object', properties: {} },
  parse: () => ({}),
  allowed: account('training.view'),
  run: async (_actor, _input, ctx) => {
    const { program, modules } = await getProgramContent()
    const done = new Set(ctx.portal?.training ?? [])
    let next: { module: string; lesson: string; link: string } | null = null
    const rows = modules.map((m) => {
      const lessons = m.lessons.map((l) => ({ l, finished: done.has(lessonKey(m.slug, l.id)) }))
      const first = lessons.find((x) => !x.finished)
      if (!next && first) next = { module: m.title, lesson: first.l.title, link: `/portal/training/${m.slug}/` }
      return compact({
        module: `${m.number}. ${m.title}`,
        what_you_learn: m.outcome,
        finished: `${lessons.filter((x) => x.finished).length} of ${lessons.length} lessons`,
        lessons: lessons.map((x) => `${x.finished ? '✓' : '○'} ${x.l.title} (${x.l.kind}, ${x.l.minutes} min)`),
        link: `/portal/training/${m.slug}/`,
      })
    })
    const total = modules.reduce((n, m) => n + m.lessons.length, 0)
    const finished = modules.reduce((n, m) => n + m.lessons.filter((l) => done.has(lessonKey(m.slug, l.id))).length, 0)
    return json(
      compact({
        program: program.name,
        finished: `${finished} of ${total} lessons on this device`,
        next_lesson: next ?? (total ? 'All done!' : null),
        modules: rows,
        page: '/portal/training/',
      }),
    )
  },
  label: 'Checking your training…',
}

// ─── Held at Get started ─────────────────────────────────────────────────

/**
 * What Curtis is told, and the card's error says, when someone held at Get
 * started (src/lib/onboarding/hold.ts) asks him to make or change something.
 * The user, 2026-12-14: a new contractor finishes Get started before the rest
 * of the portal, and Curtis isn't a way round it.
 */
export const HELD_REFUSAL = `Finish Get started first: it takes about 10 minutes. Open Get started in the menu (${GET_STARTED}). When it’s done, the rest of the portal opens.`

/**
 * The writes still open while held: a request to the Crazy Seal team and a
 * reply on one (someone stuck getting started needs to reach the team).
 */
export const OPEN_WHILE_HELD_TOOLS: ReadonlySet<string> = new Set(['open_support_request', 'reply_to_support_request'])

/**
 * Every other write (one that makes or changes something real: a quote, an
 * order, a warranty, a project, a customer…) refuses while the person is
 * held at Get started, saying HELD_REFUSAL. The check is the tool's scope(),
 * which the registry runs before the card is made (chatToolsFor) and again
 * when its button is pressed (decideAction), with the hold read fresh each
 * time. Lookups and answers are never held. A tool added to DEALER_TOOLS gets
 * this whatever it is, so a new write can't forget it.
 */
export function refuseWhileHeld(tool: Tool): Tool {
  if (tool.risk === 'read' || OPEN_WHILE_HELD_TOOLS.has(tool.name)) return tool
  const own = tool.scope
  return {
    ...tool,
    // A personal-portal account (no company) is never held (onboardingHold); staff in View as are, as the pages hold them.
    scope: async (actor, input) => (actor.viewer && (await onboardingHold(actor.viewer)) ? HELD_REFUSAL : own ? own(actor, input) : true),
  }
}

export const DEALER_TOOLS = ([
  portalHelp,
  productKnowledge,
  myAccount,
  myDashboard,
  myOrders,
  myWarranties,
  myQuotes,
  myCustomers,
  myProjects,
  myJobs,
  myPrices,
  myTeam,
  myRoofs,
  myInspections,
  myTraining,
  myTickets,
  getTicket,
  openRequest,
  replyToRequest,
] as unknown as Tool[]).map(refuseWhileHeld)
