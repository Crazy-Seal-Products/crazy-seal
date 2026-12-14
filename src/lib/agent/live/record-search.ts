import { searchTerms } from '@/lib/portal/admin/search-terms'
import { createAdminClient } from '@/lib/supabase/admin'
import { dayStartIso } from '@/lib/portal/admin/format'
import { shiftDay } from '@/lib/portal/admin/ranges'
import { repQuoteFilter } from '@/lib/quotes/data'
import { PAGE_SIZE, WARRANTY_TYPES, type LiveRecord, type RecordKind, type RecordPage, type WarrantyType } from './work'

export type Search = Omit<RecordPage, 'total'> & { mode: 'list' | 'any' | 'latest'; contractor_id?: string }
export type Results = { rows: LiveRecord[]; total: number; counts?: Partial<Record<WarrantyType, Record<string, number>>> }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NUMERIC = /^\d{1,24}$/
const MODES = ['list', 'any', 'latest'] as const
const day = (v: unknown): v is string => typeof v === 'string' && /^(19|20)\d\d-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().startsWith(v)

export function parseSearch(kind: RecordKind, raw: Record<string, unknown>): Search | string {
  if (raw.query != null && typeof raw.query !== 'string') return 'Use text for the search or omit it to browse.'
  let query = String(raw.query ?? '').trim().replace(/\s+/g, ' ').slice(0, 100)
  const sample = /^(?:any(?: one)?|random|sample|example|one|show me one)(?: (?:record|warranty|customer|project|order|quote|contractor|lead|application|product))?$/i.test(query)
  const latest = /^(latest|newest|most recent)$/i.test(query)
  if (latest || sample || /^(all|browse|list|recent|\*)$/i.test(query)) query = ''
  const mode = MODES.find((m) => m === (raw.mode ?? (sample ? 'any' : latest ? 'latest' : 'list')))
  if (!mode) return 'Choose list, any or latest.'
  const page = raw.page ?? 1
  if (typeof page !== 'number' || !Number.isInteger(page) || page < 1 || page > 1_000_000) return 'Use a page number starting at 1.'
  const input: Search = { mode, page: mode === 'list' ? page : 1 }
  if (raw.oldest === true && mode === 'list') input.oldest = true
  if (query) {
    if (UUID.test(query)) query = 'id:' + query
    if (/^id:/i.test(query)) {
      const id = query.slice(3).trim()
      if (!(['customer', 'order', 'product'].includes(kind) ? NUMERIC : UUID).test(id)) return 'Use the record id from the list or admin page.'
      query = 'id:' + id
    } else if (!/[\p{L}\p{N}]/u.test(query)) return 'Give a search term or leave query out to browse.'
    input.query = query
  }
  if (kind === 'project' && raw.contractor_id != null) {
    if (typeof raw.contractor_id !== 'string' || !UUID.test(raw.contractor_id)) return 'Find the contractor first and use their id.'
    input.contractor_id = raw.contractor_id
  }
  if (kind === 'warranty' && raw.type != null && raw.type !== 'all') {
    const type = WARRANTY_TYPES.find((t) => t === raw.type)
    if (!type) return 'Choose registration, claim or transfer, or leave type out for all.'
    input.type = type
  }
  if (raw.status != null && raw.status !== 'all') {
    if (!['warranty', 'saved_quote', 'lead_record', 'application', 'product', 'order'].includes(kind) ||
        typeof raw.status !== 'string' || !/^[a-z_ ]{1,40}$/i.test(raw.status)) return 'Choose a valid status for this section.'
    input.status = raw.status.trim().toLowerCase().replace(/ +/g, '_')
  }
  for (const key of ['from', 'to'] as const) {
    const value = raw[key]
    if (value == null) continue
    if (!day(value)) return 'Use YYYY-MM-DD for dates.'
    input[key] = value
  }
  if (input.from && input.to && input.from > input.to) return 'Choose an end date on or after the start date.'
  return input
}

export function windowFor(input: Search, total: number) {
  const start = input.mode === 'any' ? Math.floor(Math.random() * total) : (input.page - 1) * PAGE_SIZE
  return { start, end: start + (input.mode === 'list' ? PAGE_SIZE : 1) }
}

type Source = {
  table: string
  columns: string[]
  repId?: string | null
  application?: boolean
}

export function filtered(source: Source, input: Search, select: string, count = false, head = false) {
  const { table, repId } = source
  const db = createAdminClient()
  const shopify = table.startsWith('shopify_')
  const id = shopify ? 'legacy_resource_id' : 'id'
  const date = shopify ? 'shopify_created_at' : table === 'contractor_projects' ? 'updated_at' : 'created_at'
  let req = db.from(table).select(select, count ? { count: 'exact', head } : {})
  if (shopify) req = req.is('deleted_at', null).not(id, 'is', null)
  if (source.application) req = req.eq('lead_type', 'business')
  if (input.contractor_id) req = req.eq('contractor_id', input.contractor_id).neq('stage', 'complete').neq('stage', 'lost')
  if (input.from) req = req.gte(date, dayStartIso(input.from))
  if (input.to) req = req.lt(date, dayStartIso(shiftDay(input.to, 1)))

  const groups: string[] = []
  if (repId !== undefined) groups.push(repQuoteFilter(repId))
  if (input.status) {
    if (table === 'shopify_orders') {
      const s = input.status.toUpperCase()
      if (s === 'CANCELLED') req = req.not('cancelled_at', 'is', null)
      else groups.push(`financial_status.eq.${s},fulfillment_status.eq.${s}`)
    } else if (table === 'leads' && input.status === 'new') groups.push('status.is.null,status.eq.new')
    else req = req.eq('status', input.status)
  }
  const query = input.query
  if (query?.startsWith('id:')) req = req.eq(id, query.slice(3))
  else if (query && table === 'projects' && /^(?:project\s+)?#?\d{1,9}$/i.test(query)) req = req.eq('project_number', Number(query.replace(/\D/g, '')))
  else if (query && /^#\d+$/.test(query) && table === 'shopify_orders') req = req.eq('name', query)
  else if (query && /^#\d+$/.test(query) && table.startsWith('warranty_')) req = req.in('order_number', [query, query.slice(1)])
  else if (query) groups.push(searchTerms(source, query))
  if (groups.length) req = req.or(groups.length === 1 ? groups[0] : `and(${groups.map((g) => `or(${g})`).join(',')})`)
  return req.order(date, { ascending: Boolean(input.oldest) }).order(id)
}

export async function search<T>(source: Source, input: Search, select: string, present: (r: T) => LiveRecord): Promise<Results> {
  let size = 0
  if (input.mode === 'any') {
    const { count, error } = await filtered(source, input, select, true, true)
    if (error) throw new Error('Could not count the matching records.')
    size = count ?? 0
    if (!size) return { rows: [], total: 0 }
  }
  const { start, end } = windowFor(input, size)
  const { data, count, error } = await filtered(source, input, select, true).range(start, end - 1).returns<T[]>()
  if (error) throw new Error(error.code === 'PGRST103' ? 'No more pages. Try an earlier page.' : 'The records could not be checked. Try again.')
  return { rows: (data ?? []).map(present), total: count ?? 0 }
}
