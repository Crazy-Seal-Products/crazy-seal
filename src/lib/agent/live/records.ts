import { createAdminClient } from '@/lib/supabase/admin'
import { contactName, type ContractorRow } from '@/lib/contractors/types'
import { getRepRoster, repForAdmin } from '@/lib/portal/admin/reps'
import { fetchAllRows } from '@/lib/portal/admin/cache'
import { getShopifyProducts } from '@/lib/portal/admin/catalog'
import { leadInterest, leadStatus, leadType, type LeadRow } from '@/lib/portal/admin/leads'
import type { AdminQuoteProject } from '@/lib/quotes/admin-builder'
import type { QuoteRow } from '@/lib/quotes/types'
import { recordHref } from '@/lib/notes/staff-notes'
import { jobTypeOf, REGISTRATION_STATUSES } from '@/lib/warranty/classification'
import { dateLong, dayKey, money } from '@/lib/portal/admin/format'
import type { CustomerDetail, OrderDetail } from '@/lib/portal/admin/details'
import type { Claim, Registration, Transfer } from '@/lib/portal/admin/warranty'
import { categoryLabel, type Project } from '@/lib/projects'
import { inSections, type Actor, type AgentTool } from '../types'
import { filtered, parseSearch, search, windowFor, type Results, type Search } from './record-search'
import { PAGE_SIZE, RECORD_SECTIONS, WARRANTY_TYPES, type LiveRecord, type RecordKind, type WarrantyType } from './work'

const summary = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ')
const fields = (values: Record<string, string | null | undefined>) =>
  Object.fromEntries(Object.entries(values).flatMap(([key, value]) => value?.trim() ? [[key, value.trim().slice(0, 600)]] : []))

// Only select display columns. The full admin detail queries also join other sections,
// large histories, private notes and account credentials which don't belong in a lookup.
function customers(input: Search) {
  return search<CustomerDetail['row']>(
    { table: 'shopify_customers', columns: ['display_name', 'email', 'phone', 'default_address->>company', 'default_address->>name', 'default_address->>phone', 'default_address->>address1', 'default_address->>city', 'default_address->>zip'] }, input,
    'legacy_resource_id, display_name, email, phone, default_address, number_of_orders, amount_spent, is_dealer, is_commercial, shopify_created_at',
    (r) => {
      const id = String(r.legacy_resource_id)
      const a = r.default_address
      return {
        id,
        title: r.display_name || a?.name || r.email || 'Customer',
        subtitle: summary(r.email, r.phone || a?.phone),
        admin_link: recordHref('customer', id),
        fields: fields({
          Company: a?.company,
          Address: [a?.address1, a?.address2, a?.city, a?.provinceCode || a?.province, a?.zip, a?.country].filter(Boolean).join(', '),
          Orders: String(r.number_of_orders ?? 0),
          'Lifetime spend': money(r.amount_spent),
          'Customer since': dateLong(r.shopify_created_at),
          Account: summary(r.is_dealer ? 'Dealer' : null, r.is_commercial ? 'Commercial' : null),
        }),
      }
    },
  )
}

/** A named contractor's jobs come from the staff quote builder. A project
 * story on the website has no relationship to a contractor's private work. */
async function projects(input: Search) {
  if (input.contractor_id) {
    return search<AdminQuoteProject>(
      { table: 'contractor_projects', columns: ['name', 'site->>name', 'site->>company', 'site->>street', 'site->>city'] }, input,
      'id, name, stage, roof_type, sqft, seams, color, site',
      (p) => ({
        id: p.id,
        title: p.name,
        subtitle: summary('Contractor job', p.stage.replaceAll('_', ' '), p.site?.city),
        fields: fields({
          'Roof type': p.roof_type,
          Area: p.sqft != null ? `${p.sqft.toLocaleString('en-US')} sq ft` : null,
          Seams: p.seams != null ? `${p.seams} ft` : null,
          Color: p.color,
          Site: [p.site?.street, p.site?.street2, p.site?.city, p.site?.state, p.site?.zip].filter(Boolean).join(', '),
        }),
      }),
    )
  }
  return search<Project>(
    { table: 'projects', columns: ['title', 'location', 'project_type', 'category', 'spotlight_title', 'slug', 'products_used'] }, input,
    'id, project_number, title, category, location, project_type, customer_type, products_used, spotlight_title, published, created_at',
    (r) => ({
      id: r.id,
      title: r.project_number == null ? r.title : `#${r.project_number} · ${r.title}`,
      subtitle: summary(categoryLabel(r.category), r.location),
      admin_link: recordHref('project', r.id),
      fields: fields({
        Visibility: r.published ? 'Published' : 'Hidden',
        'Project type': r.project_type,
        Customer: r.customer_type,
        Products: r.products_used,
        Spotlight: r.spotlight_title,
        Added: dateLong(r.created_at),
      }),
    }),
  )
}

const ownerColumns = ['name', 'email', 'phone', 'order_number']
const warrantySources = {
  registration: { table: 'warranty_registrations', columns: [...ownerColumns, 'installer_email', 'installer_name', 'installer_phone', 'customer_details', 'install_type'] },
  claim: { table: 'warranty_claims', columns: [...ownerColumns, 'failure_description', 'resolution_notes'] },
  transfer: { table: 'warranty_transfers', columns: ['new_owner_name', 'new_owner_email', 'new_owner_phone', 'original_owner_email', 'order_number'] },
}

// Merge the matching indexes before paging. Counts and status breakdowns cover every
// matching record, even past PostgREST's 1,000-row cap. Fetch details only for this page.
async function warranties(input: Search): Promise<Results> {
  const types = input.type ? [input.type] : WARRANTY_TYPES
  const counts: Results['counts'] = {}
  const indexes = await Promise.all(types.map(async (type) => {
    const rows = await fetchAllRows<Pick<Registration, 'id' | 'status' | 'created_at'>>((from, to) =>
      filtered(warrantySources[type], input, 'id, status, created_at').range(from, to).returns<Pick<Registration, 'id' | 'status' | 'created_at'>[]>(),
    Number.POSITIVE_INFINITY)
    const statuses: Record<string, number> = Object.create(null)
    for (const r of rows) statuses[r.status] = (statuses[r.status] ?? 0) + 1
    counts[type] = statuses
    return rows.map(({ id, created_at }) => ({ type, id, time: Date.parse(created_at) }))
  }))
  const matches = indexes.flat().sort((a, b) => (input.oldest ? a.time - b.time : b.time - a.time) || a.id.localeCompare(b.id))
  const { start, end } = windowFor(input, matches.length)
  const page = matches.slice(start, end)
  const records = await Promise.all(types.map(async (type) => {
    const ids = page.filter((r) => r.type === type).map((r) => r.id)
    if (!ids.length) return []
    return warrantyDetails(type, ids)
  }))
  const byId = new Map(records.flat().map((r) => [r.id, r]))
  return { total: matches.length, counts, rows: page.flatMap(({ id }) => byId.get(id) ?? []) }
}

function warrantyDetails(type: WarrantyType, ids: string[]) {
  async function read<T>(select: string, present: (r: T) => LiveRecord) {
    const { data, error } = await createAdminClient().from(warrantySources[type].table).select(select).in('id', ids).returns<T[]>()
    if (error) throw new Error('The warranty details could not be read.')
    return (data ?? []).map(present)
  }
  const details = (r: Pick<Registration, 'id' | 'order_number' | 'status'>) => ({
    id: r.id, type,
    subtitle: summary(type === 'registration' ? 'Registration' : type === 'claim' ? 'Claim' : 'Transfer', r.order_number && `Order #${r.order_number.replace(/^#/, '')}`, type === 'registration' ? REGISTRATION_STATUSES.find((s) => s.key === r.status)?.label ?? r.status : r.status?.replaceAll('_', ' ')),
    admin_link: type === 'registration' ? recordHref('warranty', r.id) : `/portal/admin/warranties/?tab=${type}s&case=${r.id}#case-${r.id}`,
  })
  if (type === 'transfer') {
    return read<Transfer>(
      'id, new_owner_name, new_owner_email, new_owner_phone, original_owner_email, order_number, status, created_at',
      (r) => ({
        ...details(r), title: r.new_owner_name,
        fields: fields({ Filed: dateLong(r.created_at), 'New owner': r.new_owner_email, Phone: r.new_owner_phone, 'Original owner': r.original_owner_email }),
      }),
    )
  }
  if (type === 'claim') {
    return read<Claim>(
      'id, name, email, phone, order_number, status, created_at, failure_description, resolution_notes',
      (r) => ({
        ...details(r), title: r.name,
        fields: fields({ Filed: dateLong(r.created_at), Email: r.email, Phone: r.phone, Issue: r.failure_description, Resolution: r.resolution_notes }),
      }),
    )
  }
  return read<Registration>(
    'id, name, email, phone, order_number, install_type, installer_name, installer_email, installer_phone, status, created_at, rating, image_type, customer_details, source, gf_entry_id',
    (r) => ({
      ...details(r), title: r.name,
      fields: fields({
        Registered: dateLong(r.created_at), Email: r.email, Phone: r.phone, Installation: r.install_type,
        Source: r.source, 'Original entry': r.gf_entry_id == null ? null : String(r.gf_entry_id),
        Rating: r.rating == null ? null : String(r.rating), 'Job type': jobTypeOf(r),
        Installer: r.installer_name, 'Installer email': r.installer_email, 'Installer phone': r.installer_phone,
      }),
    }),
  )
}

function orders(input: Search) {
  return search<OrderDetail['row']>(
    { table: 'shopify_orders', columns: ['name', 'email', 'phone', 'customer_display_name', 'shipping_address->>company', 'shipping_address->>city', 'po_number'] }, input,
    'legacy_resource_id, name, email, phone, customer_display_name, financial_status, fulfillment_status, cancelled_at, processed_at, current_total_price, total_price, total_refunded, shipping_address',
    (r) => ({
      id: String(r.legacy_resource_id), title: summary(r.name, r.customer_display_name),
      subtitle: summary(dateLong(r.processed_at), money(r.current_total_price ?? r.total_price), r.cancelled_at ? 'Cancelled' : r.fulfillment_status || 'Unfulfilled'),
      admin_link: recordHref('order', r.legacy_resource_id),
      fields: fields({
        Email: r.email, Phone: r.phone, Payment: r.financial_status, Refunded: r.total_refunded ? money(r.total_refunded) : null,
        'Ship to': summary(r.shipping_address?.city, r.shipping_address?.provinceCode, r.shipping_address?.zip),
      }),
    }),
  )
}

async function quotes(input: Search, actor: Actor) {
  const repId = actor.role === 'sales_rep' ? repForAdmin(actor, await getRepRoster())?.id ?? null : undefined
  return search<QuoteRow>(
    { table: 'quotes', columns: ['number', 'name', 'email', 'phone', 'company'], repId }, input,
    'id, number, name, email, phone, company, status, total, created_at, expires_at, audience',
    (r) => ({
      id: r.id, title: summary(r.number, r.name), subtitle: summary(r.status, money(r.total), r.company),
      admin_link: recordHref('quote', r.id),
      fields: fields({ Email: r.email, Phone: r.phone, Audience: r.audience, Created: dateLong(r.created_at), 'Price expires': dateLong(r.expires_at) }),
    }),
  )
}

function leads(input: Search, actor: Actor, application = false) {
  return search<LeadRow>(
    { table: 'leads', columns: ['name', 'email', 'phone', 'business_name', 'business_type', 'message', 'location', 'project_type', 'rv_make'], application }, input,
    'id, name, email, phone, business_name, business_type, location, status, lead_type, created_at, project_type, square_footage, rv_year, rv_make, rv_model, rv_length, message',
    (r) => ({
      id: r.id, title: r.name || r.business_name || r.email || 'Lead',
      subtitle: summary(r.business_name, r.location, leadStatus(r), dateLong(r.created_at)),
      admin_link: actor.sections.includes('leads') ? recordHref('lead', r.id) : '/portal/admin/dealers/applications/',
      fields: fields({ Email: r.email, Phone: r.phone, Type: leadType(r), Interest: leadInterest(r), Message: r.message }),
    }),
  )
}

function contractors(input: Search) {
  return search<ContractorRow>(
    { table: 'contractors', columns: ['company', 'first_name', 'goes_by', 'last_name', 'phone', 'phone_alt', 'email', 'city', 'state', 'zip'] }, input,
    'id, company, first_name, goes_by, last_name, email, phone, phone_alt, street, city, state, zip, segment, service_mode, is_listed',
    (r) => ({
      id: r.id, title: r.company || contactName(r) || 'Contractor', subtitle: summary(r.company ? contactName(r) : null, r.city, r.state),
      admin_link: recordHref('contractor', r.id),
      fields: fields({
        Email: r.email, Phone: summary(r.phone, r.phone_alt), Address: summary(r.street, r.city, r.state, r.zip),
        Service: summary(r.segment, r.service_mode), Listing: r.is_listed ? 'Listed' : 'Unlisted',
      }),
    }),
  )
}

async function products(input: Search): Promise<Results> {
  const q = input.query?.toLowerCase()
  const rows = (await getShopifyProducts()).filter((p) => {
    if (input.status && input.status !== p.status.toLowerCase()) return false
    if (input.from && dayKey(p.createdAt) < input.from || input.to && dayKey(p.createdAt) > input.to) return false
    if (q?.startsWith('id:')) return p.legacyResourceId === q.slice(3)
    return !q || [p.title, p.handle, p.productType, p.legacyResourceId, ...p.variants.nodes.map((v) => v.sku)].some((v) => v?.toLowerCase().includes(q))
  }).sort((a, b) => (input.oldest ? 1 : -1) * a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  const { start, end } = windowFor(input, rows.length)
  return {
    total: rows.length,
    rows: rows.slice(start, end).map((p) => ({
      id: p.legacyResourceId, title: p.title, subtitle: summary(p.productType, p.status),
      admin_link: `/portal/admin/products/${p.legacyResourceId}/`,
      fields: fields({
        Vendor: p.vendor, Stock: p.tracksInventory ? String(p.totalInventory ?? 0) : 'Not tracked',
        Variants: p.variants.nodes.map((v) => summary(v.title, v.sku, money(Number(v.price)))).join('\n'),
      }),
    })),
  }
}

function lookup(kind: RecordKind, description: string, find: (input: Search, actor: Actor) => Promise<Results>): AgentTool<Search> {
  const section = RECORD_SECTIONS[kind]
  return {
    name: `find_${section}`,
    description: `${description} Opens real records. No identifier needed. Use {} to browse and count all, mode "any" for one random example or "latest" for the newest. Select by query "id:<record id>".`,
    family: 'lookup',
    risk: 'read',
    allowed: inSections(section),
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional search term. Omit for all records.' },
        mode: { type: 'string', enum: ['list', 'any', 'latest'] },
        page: { type: 'integer', minimum: 1, description: '10 per page, starting at page 1. Repeat the same filters.' },
        oldest: { type: 'boolean', description: 'List oldest first instead of newest first.' },
        from: { type: 'string', description: 'First day, YYYY-MM-DD, store time.' },
        to: { type: 'string', description: 'Last day, YYYY-MM-DD, store time.' },
        ...(['warranty', 'saved_quote', 'order', 'lead_record', 'product', 'application'].includes(kind) ? { status: { type: 'string', description: 'Optional exact status, e.g. approved or in_review.' } } : {}),
        ...(kind === 'project' ? { contractor_id: { type: 'string', description: 'For open contractor jobs only, use the contractor id from find_contractors or find_buyer.' } } : {}),
        ...(kind === 'warranty' ? { type: { type: 'string', enum: WARRANTY_TYPES, description: 'Omit to search all three types.' } } : {}),
      },
    },
    parse: (raw) => parseSearch(kind, raw),
    scope: async (actor, input) => !input.contractor_id || actor.sections.includes('quotes') || 'The quote builder is required to see contractor jobs.',
    run: async (actor, input, ctx) => {
      const { rows, total, counts } = await find(input, actor)
      const { mode, contractor_id, ...filters } = input
      const pages = Math.ceil(total / PAGE_SIZE)
      if (!rows.length) return total ? `There are ${total} matches across ${pages} pages. Try an earlier page.` : `No matching ${input.type ?? section} found (0). No panel opened.`
      const list = mode === 'list' && total > 1
      const id = `${kind}-${list ? 'matches' : rows[0].id}`
      const contractor = contractor_id ? { contractorId: contractor_id } : {}
      ctx.live?.emit({ kind, id, rows, ...contractor, ...(list ? { browse: { ...filters, total } } : {}) })
      const choices = rows.map(({ id, title, subtitle, type }) => ({ id, title, subtitle, type }))
      return JSON.stringify({
        panel_id: id, total, counts, ...contractor,
        ...(list ? { page: input.page, pages, [input.query ? 'ask_which' : 'records']: choices } : { record: rows[0] }),
      })
    },
    label: `Finding ${section}…`,
  }
}

export const RECORD_TOOLS = [
  lookup('customer', 'Find customers by name, company, email, phone, address or Shopify customer ID.', customers),
  lookup('warranty', 'Scan warranties across registrations, claims and transfers, with counts by type and status. Search owner, installer, email, phone, order number, issue or resolution.', warranties),
  lookup('project', 'Find website projects by number, title, location, type, product, category or slug. Include contractor_id to see their active roof jobs instead.', projects),
  lookup('order', 'Find orders by order number, customer, email, phone, company or city. Use get_order for items and tracking.', orders),
  lookup('saved_quote', 'Find saved quotes by number, buyer, email, phone or company within your quote permissions.', quotes),
  lookup('lead_record', 'Find leads by name, email, phone, business, location, project or message.', leads),
  lookup('application', 'Find dealer applications by name, business, place, phone, email or message.', (input, actor) => leads(input, actor, true)),
  lookup('contractor', 'Find contractors or dealers by contact, company, email, phone, city, state or ZIP.', contractors),
  lookup('product', 'Find Shopify products by name, type, handle or SKU with price and inventory.', products),
]
