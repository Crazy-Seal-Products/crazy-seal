import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAllRows, memo } from './cache'
import { dayKey, dayLabel, monthKey, storeHour, weekdayLabel } from './format'

/**
 * Sales data for the Crazy Seal Admin, read from the Supabase copy of Shopify
 * (shopify_orders / shopify_order_line_items / shopify_customers). The copy
 * keeps every order it has ever seen, so history keeps growing past the 60
 * days Shopify's API exposes without the read_all_orders scope.
 *
 * "Sales" = order total after refunds and edits (Shopify's current total,
 * including tax and shipping), excluding test and cancelled orders.
 */

// ─── Orders ───────────────────────────────────────────────────────────────

export interface OrderLite {
  shopify_id: string
  legacy_resource_id: string | null
  name: string
  email: string | null
  customer_shopify_id: string | null
  customer_display_name: string | null
  financial_status: string | null
  fulfillment_status: string | null
  cancelled_at: string | null
  total_price: number | null
  current_total_price: number | null
  subtotal_price: number | null
  total_tax: number | null
  total_discounts: number | null
  total_shipping: number | null
  total_refunded: number | null
  source_name: string | null
  province: string | null
  city: string | null
  discount_codes: string[]
  /** Order tags. Sales reps tag dealer orders "Dealer" plus their own name. */
  tags: string[]
  shopify_created_at: string
}

const ORDER_LITE_COLS =
  'shopify_id, legacy_resource_id, name, email, customer_shopify_id, customer_display_name, financial_status, fulfillment_status, cancelled_at, total_price, current_total_price, subtotal_price, total_tax, total_discounts, total_shipping, total_refunded, source_name, province:shipping_address->>provinceCode, city:shipping_address->>city, discount_codes, tags, shopify_created_at'

export function orderSales(o: Pick<OrderLite, 'cancelled_at' | 'current_total_price' | 'total_price'>): number {
  if (o.cancelled_at) return 0
  return Number(o.current_total_price ?? o.total_price ?? 0)
}

export function allOrders(): Promise<OrderLite[]> {
  return memo('orders', 60_000, async () => {
    const supabase = createAdminClient()
    const rows = await fetchAllRows<OrderLite>((from, to) =>
      supabase
        .from('shopify_orders')
        .select(ORDER_LITE_COLS)
        .is('deleted_at', null)
        .eq('test', false)
        .not('shopify_created_at', 'is', null)
        .order('shopify_created_at', { ascending: false })
        .order('id')
        .range(from, to)
        .returns<OrderLite[]>(),
    )
    return rows.map((o) => ({ ...o, discount_codes: o.discount_codes ?? [], tags: o.tags ?? [] }))
  })
}

export interface LineItemLite {
  order_shopify_id: string
  product_shopify_id: string | null
  variant_shopify_id: string | null
  product_title: string | null
  title: string | null
  variant_title: string | null
  sku: string | null
  quantity: number | null
  current_quantity: number | null
  discounted_total: number | null
}

export function allLineItems(): Promise<LineItemLite[]> {
  return memo('line-items', 60_000, async () => {
    const supabase = createAdminClient()
    return fetchAllRows<LineItemLite>((from, to) =>
      supabase
        .from('shopify_order_line_items')
        .select('order_shopify_id, product_shopify_id, variant_shopify_id, product_title, title, variant_title, sku, quantity, current_quantity, discounted_total')
        .order('id')
        .range(from, to)
        .returns<LineItemLite[]>(),
    )
  })
}

/** Units still on the order after refunds/edits. */
export function lineUnits(li: LineItemLite): number {
  return Number(li.current_quantity ?? li.quantity ?? 0)
}

/** Line revenue scaled down when units were refunded off the order. */
export function lineSales(li: LineItemLite): number {
  const total = Number(li.discounted_total ?? 0)
  const q = Number(li.quantity ?? 0)
  if (!q) return 0
  return (total * lineUnits(li)) / q
}

export const CHANNEL_LABELS: Record<string, string> = {
  web: 'Online store',
  shopify_draft_order: 'Draft orders (phone & specialists)',
  pos: 'Point of sale',
}

export function channelLabel(source: string | null): string {
  if (!source) return 'Other'
  return CHANNEL_LABELS[source] ?? (/^\d+$/.test(source) ? 'Sales channel app' : source)
}

// ─── Date ranges ──────────────────────────────────────────────────────────

/**
 * Every date filter in the admin offers Daily: one store-time day, today
 * unless a `day` param (YYYY-MM-DD) picks another; and Custom: any dates,
 * from the `from` param to the `to` param (YYYY-MM-DD, both included; the
 * last 30 days until they're picked).
 */
export const RANGES = [
  { key: 'day', label: 'Daily', days: 1 },
  { key: '7d', label: '7 days', days: 7 },
  { key: '30d', label: '30 days', days: 30 },
  { key: '90d', label: '90 days', days: 90 },
  { key: 'ytd', label: 'Year to date', days: null },
  { key: 'all', label: 'All history', days: null },
  { key: 'custom', label: 'Custom', days: null },
] as const

export type RangeKey = (typeof RANGES)[number]['key']

/** RangeKey plus month to date, which only the Sales reps page offers. */
export type PeriodKey = RangeKey | 'mtd'

export function parseRange(raw: string | string[] | undefined, fallback: RangeKey = '30d'): RangeKey {
  const v = Array.isArray(raw) ? raw[0] : raw
  return RANGES.some((r) => r.key === v) ? (v as RangeKey) : fallback
}

/** A `day` param: a real YYYY-MM-DD no later than today (store time), else undefined. */
export function parseDay(raw: string | string[] | undefined): string | undefined {
  const v = (Array.isArray(raw) ? raw[0] : raw)?.trim()
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined
  if (shiftDay(v, 0) !== v) return undefined // e.g. 2026-02-31
  return v <= dayKey(new Date()) ? v : undefined
}

/** The day a Daily range shows, or the dates a Custom range covers (YYYY-MM-DD, store time). */
export interface PeriodPick {
  day?: string | null
  from?: string | null
  to?: string | null
}

/** The page's `day`, `from` and `to` params, checked (from and to swap when given the wrong way round). */
export function parsePick(sp: Record<string, string | string[] | undefined>): { day?: string; from?: string; to?: string } {
  let from = parseDay(sp.from)
  let to = parseDay(sp.to)
  if (from && to && from > to) [from, to] = [to, from]
  return { day: parseDay(sp.day), from, to }
}

/** How many days back a Custom range starts until dates are picked. */
const CUSTOM_DEFAULT_DAYS = 30

export interface Window {
  from: string // YYYY-MM-DD inclusive
  to: string // YYYY-MM-DD inclusive
  days: number
}

export function shiftDay(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return dt.toISOString().slice(0, 10)
}

export function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = a.split('-').map(Number)
  const [y2, m2, d2] = b.split('-').map(Number)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000)
}

/**
 * The days a range covers. `pick` is the day for Daily (default today), or a
 * Custom range's dates (default the last 30 days; never past today). A plain
 * string is a Daily day.
 */
export function windowFor(range: PeriodKey, firstDay: string | null, pick?: string | PeriodPick | null): Window {
  const today = dayKey(new Date())
  const p: PeriodPick = typeof pick === 'string' ? { day: pick } : (pick ?? {})
  if (range === 'day') {
    const d = p.day && p.day <= today ? p.day : today
    return { from: d, to: d, days: 1 }
  }
  if (range === 'custom') {
    const to = p.to && p.to <= today ? p.to : today
    const from = p.from && p.from <= to ? p.from : shiftDay(to, -(CUSTOM_DEFAULT_DAYS - 1))
    return { from, to, days: daysBetween(from, to) + 1 }
  }
  const to = today
  const preset = RANGES.find((r) => r.key === range)
  let from: string
  if (preset?.days) from = shiftDay(to, -(preset.days - 1))
  else if (range === 'ytd') from = `${to.slice(0, 4)}-01-01`
  else if (range === 'mtd') from = `${to.slice(0, 7)}-01`
  else from = firstDay ?? to
  return { from, to, days: daysBetween(from, to) + 1 }
}

/**
 * The period a range is compared with: the day before for Daily, the same
 * days of last month for month to date, else the same number of days right
 * before.
 */
export function previousWindow(range: PeriodKey, w: Window): Window {
  if (range === 'mtd') {
    const [y, m] = w.from.split('-').map(Number)
    const from = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10)
    const sameDay = `${from.slice(0, 8)}${w.to.slice(8)}`
    const lastOfMonth = shiftDay(w.from, -1)
    // Nov 30 → Oct 30; Mar 31 → Feb 28. A string compare also catches "02-31".
    const to = sameDay > lastOfMonth || shiftDay(sameDay, 0) !== sameDay ? lastOfMonth : sameDay
    return { from, to, days: daysBetween(from, to) + 1 }
  }
  return { from: shiftDay(w.from, -w.days), to: shiftDay(w.from, -1), days: w.days }
}

/** "Nov 3 – Dec 2", or with years when either date isn't this year ("Dec 1, 2025 – Jan 4, 2026"). */
export function datesLabel(from: string, to: string): string {
  const year = dayKey(new Date()).slice(0, 4)
  const withYear = from.slice(0, 4) !== year || to.slice(0, 4) !== year
  const one = (k: string) => (withYear ? `${dayLabel(k)}, ${k.slice(0, 4)}` : dayLabel(k))
  return from === to ? one(from) : `${one(from)} – ${one(to)}`
}

/** "Today", "Yesterday" or "Thu, Nov 12" for Daily; the dates for Custom; the range's own label otherwise. */
export function periodLabel(range: PeriodKey, w: Pick<Window, 'from'> & Partial<Pick<Window, 'to'>>): string {
  if (range === 'mtd') return 'This month'
  if (range === 'custom') return datesLabel(w.from, w.to ?? w.from)
  if (range !== 'day') return RANGES.find((r) => r.key === range)!.label
  const today = dayKey(new Date())
  if (w.from === today) return 'Today'
  if (w.from === shiftDay(today, -1)) return 'Yesterday'
  return weekdayLabel(w.from)
}

/** "vs the day before" / "vs prior 30 days", for stat deltas. */
export function compareLabel(range: PeriodKey, w: Pick<Window, 'days'>): string {
  if (range === 'day') return 'vs the day before'
  if (range === 'mtd') return 'vs same days last month'
  return `vs prior ${w.days} days`
}

export function inWindow(iso: string, w: { from: string; to: string }) {
  const k = dayKey(iso)
  return k >= w.from && k <= w.to
}

// ─── Overview ─────────────────────────────────────────────────────────────

export interface Totals {
  sales: number
  orders: number
  aov: number
  units: number
  refunds: number
  discounts: number
  shipping: number
  tax: number
  buyers: number
}

export interface SeriesPoint {
  key: string
  start: string
  sales: number
  orders: number
}

export interface Breakdown {
  key: string
  label: string
  sales: number
  orders: number
  units?: number
  href?: string
}

export function totalsFor(orders: OrderLite[], itemsByOrder: Map<string, LineItemLite[]>): Totals {
  let sales = 0
  let units = 0
  let refunds = 0
  let discounts = 0
  let shipping = 0
  let tax = 0
  let counted = 0
  const buyers = new Set<string>()
  for (const o of orders) {
    if (o.cancelled_at) continue
    counted++
    sales += orderSales(o)
    refunds += Number(o.total_refunded ?? 0)
    discounts += Number(o.total_discounts ?? 0)
    shipping += Number(o.total_shipping ?? 0)
    tax += Number(o.total_tax ?? 0)
    buyers.add(o.customer_shopify_id ?? o.email ?? o.shopify_id)
    for (const li of itemsByOrder.get(o.shopify_id) ?? []) units += lineUnits(li)
  }
  return { sales, orders: counted, aov: counted ? sales / counted : 0, units, refunds, discounts, shipping, tax, buyers: buyers.size }
}

export function groupItems(items: LineItemLite[]) {
  const map = new Map<string, LineItemLite[]>()
  for (const li of items) {
    const list = map.get(li.order_shopify_id)
    if (list) list.push(li)
    else map.set(li.order_shopify_id, [li])
  }
  return map
}

export type Bucket = 'hour' | 'day' | 'week' | 'month'

/** Hours for a single day, then days, weeks or months as the window grows. */
export function bucketFor(days: number): Bucket {
  return days <= 1 ? 'hour' : days <= 92 ? 'day' : days <= 400 ? 'week' : 'month'
}

/** The bucket a day falls in. Hour buckets need the order's time: see seriesFor. */
export function bucketKey(day: string, bucket: Bucket): string {
  if (bucket === 'day' || bucket === 'hour') return day
  if (bucket === 'month') return day.slice(0, 7)
  const [y, m, d] = day.split('-').map(Number)
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7 // Monday = 0
  return shiftDay(day, -dow)
}

/** Sales and order counts per bucket, zero-filled across the window. */
export function seriesFor(
  orders: Pick<OrderLite, 'cancelled_at' | 'current_total_price' | 'total_price' | 'shopify_created_at'>[],
  w: Window,
  bucket: Bucket,
): SeriesPoint[] {
  const points = new Map<string, SeriesPoint>()
  const hourKey = (day: string, h: number) => `${day}T${String(h).padStart(2, '0')}`
  for (let day = w.from; day <= w.to; day = shiftDay(day, 1)) {
    if (bucket === 'hour') {
      for (let h = 0; h < 24; h++) points.set(hourKey(day, h), { key: hourKey(day, h), start: day, sales: 0, orders: 0 })
      continue
    }
    const k = bucketKey(day, bucket)
    if (!points.has(k)) points.set(k, { key: k, start: bucket === 'month' ? `${k}-01` : k, sales: 0, orders: 0 })
  }
  for (const o of orders) {
    if (o.cancelled_at) continue
    const day = dayKey(o.shopify_created_at)
    const p = points.get(bucket === 'hour' ? hourKey(day, storeHour(o.shopify_created_at)) : bucketKey(day, bucket))
    if (!p) continue
    p.sales += orderSales(o)
    p.orders += 1
  }
  return [...points.values()].sort((a, b) => a.key.localeCompare(b.key))
}

export function productBreakdown(orders: OrderLite[], itemsByOrder: Map<string, LineItemLite[]>): Breakdown[] {
  const map = new Map<string, Breakdown & { orderIds: Set<string> }>()
  for (const o of orders) {
    if (o.cancelled_at) continue
    for (const li of itemsByOrder.get(o.shopify_id) ?? []) {
      const key = li.product_shopify_id ?? `title:${li.title ?? 'Custom item'}`
      const row = map.get(key) ?? {
        key,
        label: li.product_title ?? li.title ?? 'Custom item',
        sales: 0,
        orders: 0,
        units: 0,
        orderIds: new Set<string>(),
        href: li.product_shopify_id ? `/portal/admin/products/${li.product_shopify_id.split('/').pop()}/` : undefined,
      }
      row.sales += lineSales(li)
      row.units = (row.units ?? 0) + lineUnits(li)
      row.orderIds.add(o.shopify_id)
      map.set(key, row)
    }
  }
  return [...map.values()]
    .map(({ orderIds, ...r }) => ({ ...r, orders: orderIds.size }))
    .sort((a, b) => b.sales - a.sales)
}

export function breakdownBy(orders: OrderLite[], keyOf: (o: OrderLite) => string, labelOf: (k: string) => string): Breakdown[] {
  const map = new Map<string, Breakdown>()
  for (const o of orders) {
    if (o.cancelled_at) continue
    const key = keyOf(o)
    const row = map.get(key) ?? { key, label: labelOf(key), sales: 0, orders: 0 }
    row.sales += orderSales(o)
    row.orders += 1
    map.set(key, row)
  }
  return [...map.values()].sort((a, b) => b.sales - a.sales)
}

export const OPEN_FULFILLMENT = ['UNFULFILLED', 'PARTIALLY_FULFILLED', 'ON_HOLD', 'IN_PROGRESS', 'SCHEDULED', 'PENDING_FULFILLMENT', 'OPEN']
export const UNPAID_FINANCIAL = ['PENDING', 'AUTHORIZED', 'PARTIALLY_PAID', 'EXPIRED']

export function isOpenOrder(o: OrderLite) {
  return !o.cancelled_at && OPEN_FULFILLMENT.includes(o.fulfillment_status ?? '')
}

export interface Coverage {
  first: string | null
  last: string | null
  orders: number
}

export async function getCoverage(): Promise<Coverage> {
  const orders = await allOrders()
  return {
    first: orders.at(-1)?.shopify_created_at ?? null,
    last: orders[0]?.shopify_created_at ?? null,
    orders: orders.length,
  }
}

export async function getSalesOverview(range: RangeKey, pick?: string | PeriodPick) {
  const [orders, items] = await Promise.all([allOrders(), allLineItems()])
  const itemsByOrder = groupItems(items)
  const firstDay = orders.length ? dayKey(orders[orders.length - 1].shopify_created_at) : null
  const w = windowFor(range, firstDay, pick)
  const current = orders.filter((o) => inWindow(o.shopify_created_at, w))

  // The period right before this one, only when the copy covers it.
  const prevW = previousWindow(range, w)
  const comparable = range !== 'all' && firstDay != null && firstDay <= prevW.from
  const previous = comparable ? totalsFor(orders.filter((o) => inWindow(o.shopify_created_at, prevW)), itemsByOrder) : null

  const bucket = bucketFor(w.days)
  const open = orders.filter(isOpenOrder)
  // Daily and Custom list their own orders; the other ranges, which end today, the latest ones.
  const recent = range === 'day' || range === 'custom' ? current : orders

  return {
    window: w,
    bucket,
    coverage: { first: orders.at(-1)?.shopify_created_at ?? null, last: orders[0]?.shopify_created_at ?? null, orders: orders.length },
    totals: totalsFor(current, itemsByOrder),
    previous,
    series: seriesFor(current, w, bucket),
    products: productBreakdown(current, itemsByOrder),
    channels: breakdownBy(current, (o) => o.source_name ?? 'other', (k) => channelLabel(k === 'other' ? null : k)),
    states: breakdownBy(current, (o) => o.province ?? '—', (k) => k),
    discountCodes: breakdownBy(
      current.filter((o) => o.discount_codes.length),
      (o) => o.discount_codes[0].toUpperCase(),
      (k) => k,
    ),
    recent: recent.slice(0, 8).map((o) => ({ ...o, items: itemSummary(itemsByOrder.get(o.shopify_id) ?? []) })),
    recentCount: recent.length,
    open: open.slice(0, 6).map((o) => ({ ...o, items: itemSummary(itemsByOrder.get(o.shopify_id) ?? []) })),
    openCount: open.length,
  }
}

export function itemSummary(items: LineItemLite[]): string {
  if (!items.length) return '—'
  const first = items[0].product_title ?? items[0].title ?? 'Item'
  const more = items.length - 1
  return more > 0 ? `${first} +${more}` : first
}

// ─── History ──────────────────────────────────────────────────────────────

export type HistoryBucket = 'day' | 'week' | 'month'

/**
 * Totals per day, week (from Monday) or month across the whole history kept
 * here, or only the orders placed in `within` (store-time days, both
 * included). Days and weeks are zero-filled so quiet ones still show.
 */
export async function getHistory(bucket: HistoryBucket = 'month', within?: Pick<Window, 'from' | 'to'> | null) {
  const [orders, items] = await Promise.all([allOrders(), allLineItems()])
  const itemsByOrder = groupItems(items)
  type Row = { key: string; sales: number; orders: number; units: number; buyers: Set<string>; refunds: number; discounts: number }
  const empty = (key: string): Row => ({ key, sales: 0, orders: 0, units: 0, buyers: new Set<string>(), refunds: 0, discounts: 0 })
  const rows = new Map<string, Row>()
  if (bucket !== 'month' && orders.length) {
    const first = dayKey(orders[orders.length - 1].shopify_created_at)
    const today = dayKey(new Date())
    const start = within && within.from > first ? within.from : first
    const end = within && within.to < today ? within.to : today
    for (let day = start; day <= end; day = shiftDay(day, 1)) {
      const k = bucketKey(day, bucket)
      if (!rows.has(k)) rows.set(k, empty(k))
    }
  }
  for (const o of orders) {
    if (o.cancelled_at) continue
    if (within && !inWindow(o.shopify_created_at, within)) continue
    const k = bucket === 'month' ? monthKey(o.shopify_created_at) : bucketKey(dayKey(o.shopify_created_at), bucket)
    const m = rows.get(k) ?? empty(k)
    m.sales += orderSales(o)
    m.orders += 1
    m.refunds += Number(o.total_refunded ?? 0)
    m.discounts += Number(o.total_discounts ?? 0)
    m.buyers.add(o.customer_shopify_id ?? o.email ?? o.shopify_id)
    for (const li of itemsByOrder.get(o.shopify_id) ?? []) m.units += lineUnits(li)
    rows.set(k, m)
  }
  return [...rows.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map(({ buyers, ...m }) => ({ ...m, buyers: buyers.size, aov: m.orders ? m.sales / m.orders : 0 }))
}

export function getMonthlyHistory() {
  return getHistory('month')
}

// ─── Orders list ──────────────────────────────────────────────────────────

export const ORDER_TABS = [
  { key: 'all', label: 'All' },
  { key: 'open', label: 'Unfulfilled' },
  { key: 'unpaid', label: 'Unpaid' },
  { key: 'refunded', label: 'Refunded' },
  { key: 'draft', label: 'Draft orders' },
  { key: 'web', label: 'Online store' },
] as const

export type OrderTab = (typeof ORDER_TABS)[number]['key']

function matchesTab(o: OrderLite, tab: OrderTab) {
  switch (tab) {
    case 'open':
      return isOpenOrder(o)
    case 'unpaid':
      return !o.cancelled_at && UNPAID_FINANCIAL.includes(o.financial_status ?? '')
    case 'refunded':
      return Number(o.total_refunded ?? 0) > 0
    case 'draft':
      return o.source_name === 'shopify_draft_order'
    case 'web':
      return o.source_name === 'web'
    default:
      return true
  }
}

export const PAGE_SIZE = 50

export async function getOrdersPage(opts: { q?: string; tab?: OrderTab; range?: RangeKey; pick?: PeriodPick; page?: number }) {
  const [orders, items] = await Promise.all([allOrders(), allLineItems()])
  const itemsByOrder = groupItems(items)
  const firstDay = orders.length ? dayKey(orders[orders.length - 1].shopify_created_at) : null
  const w = windowFor(opts.range ?? 'all', firstDay, opts.pick)
  const q = (opts.q ?? '').trim().toLowerCase().replace(/^#/, '')

  const inRange = orders.filter((o) => inWindow(o.shopify_created_at, w))
  const searched = q
    ? inRange.filter((o) =>
        [o.name.replace('#', ''), o.email, o.customer_display_name, o.city, o.province, ...(itemsByOrder.get(o.shopify_id) ?? []).map((li) => li.title)]
          .some((v) => v?.toLowerCase().includes(q)),
      )
    : inRange

  const counts = Object.fromEntries(ORDER_TABS.map((t) => [t.key, searched.filter((o) => matchesTab(o, t.key)).length])) as Record<OrderTab, number>
  const filtered = searched.filter((o) => matchesTab(o, opts.tab ?? 'all'))
  const page = Math.max(1, opts.page ?? 1)
  const rows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((o) => {
    const lis = itemsByOrder.get(o.shopify_id) ?? []
    return { ...o, items: itemSummary(lis), units: lis.reduce((n, li) => n + lineUnits(li), 0) }
  })

  return {
    rows,
    total: filtered.length,
    counts,
    page,
    pages: Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)),
    sum: filtered.reduce((n, o) => n + orderSales(o), 0),
    window: w,
    firstDay,
  }
}

// ─── Customers ────────────────────────────────────────────────────────────

export interface CustomerLite {
  shopify_id: string
  legacy_resource_id: string | null
  display_name: string | null
  first_name: string | null
  last_name: string | null
  email: string | null
  /** Whether Shopify has verified the email (the contractor sync only links on a verified one). */
  verified_email: boolean | null
  phone: string | null
  number_of_orders: number
  amount_spent: number | null
  is_dealer: boolean
  is_commercial: boolean
  tags: string[]
  email_marketing_state: string | null
  province: string | null
  city: string | null
  company: string | null
  last_order_at: string | null
  shopify_created_at: string | null
  shopify_updated_at: string | null
}

export function allCustomers(): Promise<CustomerLite[]> {
  return memo('customers', 5 * 60_000, async () => {
    const supabase = createAdminClient()
    const rows = await fetchAllRows<CustomerLite>((from, to) =>
      supabase
        .from('shopify_customers')
        .select(
          'shopify_id, legacy_resource_id, display_name, first_name, last_name, email, verified_email, phone, number_of_orders, amount_spent, is_dealer, is_commercial, tags, email_marketing_state, province:default_address->>provinceCode, city:default_address->>city, company:default_address->>company, last_order_at:payload->lastOrder->>createdAt, shopify_created_at, shopify_updated_at',
        )
        .is('deleted_at', null)
        .order('id')
        .range(from, to)
        .returns<CustomerLite[]>(),
    )
    return rows.map((c) => ({ ...c, tags: c.tags ?? [], amount_spent: c.amount_spent == null ? null : Number(c.amount_spent) }))
  })
}

export function customerName(c: Pick<CustomerLite, 'display_name' | 'email' | 'first_name' | 'last_name'>): string {
  const full = [c.first_name, c.last_name].filter(Boolean).join(' ')
  return c.display_name?.trim() || full || c.email || 'Unnamed customer'
}

export const CUSTOMER_SEGMENTS = [
  { key: 'all', label: 'All' },
  { key: 'buyers', label: 'Purchased' },
  { key: 'repeat', label: 'Repeat' },
  { key: 'dealers', label: 'Dealers' },
  { key: 'commercial', label: 'Commercial' },
  { key: 'subscribed', label: 'Email subscribers' },
  { key: 'new', label: 'New (30 days)' },
] as const

export type CustomerSegment = (typeof CUSTOMER_SEGMENTS)[number]['key']

export const CUSTOMER_SORTS = [
  { key: 'spent', label: 'Lifetime spend' },
  { key: 'orders', label: 'Orders' },
  { key: 'recent', label: 'Last order' },
  { key: 'newest', label: 'Newest' },
] as const

export type CustomerSort = (typeof CUSTOMER_SORTS)[number]['key']

function inSegment(c: CustomerLite, seg: CustomerSegment, since30: string) {
  switch (seg) {
    case 'buyers':
      return c.number_of_orders > 0
    case 'repeat':
      return c.number_of_orders > 1
    case 'dealers':
      return c.is_dealer
    case 'commercial':
      return c.is_commercial
    case 'subscribed':
      return c.email_marketing_state === 'SUBSCRIBED'
    case 'new':
      return (c.shopify_created_at ?? '') >= since30
    default:
      return true
  }
}

export async function getCustomersPage(opts: { q?: string; segment?: CustomerSegment; sort?: CustomerSort; page?: number }) {
  const customers = await allCustomers()
  const q = (opts.q ?? '').trim().toLowerCase()
  const since30 = new Date(Date.now() - 30 * 86_400_000).toISOString()

  const searched = q
    ? customers.filter((c) =>
        [customerName(c), c.email, c.phone, c.company, c.city, c.province, ...c.tags].some((v) => v?.toLowerCase().includes(q)),
      )
    : customers

  const counts = Object.fromEntries(
    CUSTOMER_SEGMENTS.map((s) => [s.key, searched.filter((c) => inSegment(c, s.key, since30)).length]),
  ) as Record<CustomerSegment, number>
  const filtered = searched.filter((c) => inSegment(c, opts.segment ?? 'all', since30))

  const sort = opts.sort ?? 'spent'
  filtered.sort((a, b) => {
    if (sort === 'orders') return b.number_of_orders - a.number_of_orders || (b.amount_spent ?? 0) - (a.amount_spent ?? 0)
    if (sort === 'recent') return (b.last_order_at ?? '').localeCompare(a.last_order_at ?? '')
    if (sort === 'newest') return (b.shopify_created_at ?? '').localeCompare(a.shopify_created_at ?? '')
    return (b.amount_spent ?? 0) - (a.amount_spent ?? 0)
  })

  const page = Math.max(1, opts.page ?? 1)
  return {
    rows: filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    total: filtered.length,
    counts,
    page,
    pages: Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)),
    spent: filtered.reduce((n, c) => n + (c.amount_spent ?? 0), 0),
  }
}

export async function getCustomerInsights() {
  const customers = await allCustomers()
  const buyers = customers.filter((c) => c.number_of_orders > 0)
  const repeat = buyers.filter((c) => c.number_of_orders > 1)
  const lifetime = buyers.reduce((n, c) => n + (c.amount_spent ?? 0), 0)
  const now = new Date()

  // New customer accounts per month, last 24 months (complete history from Shopify)
  const months: { key: string; customers: number; buyers: number }[] = []
  for (let i = 23; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 15))
    months.push({ key: d.toISOString().slice(0, 7), customers: 0, buyers: 0 })
  }
  const byMonth = new Map(months.map((m) => [m.key, m]))
  const byYear = new Map<string, { key: string; customers: number; buyers: number; spent: number }>()
  for (const c of customers) {
    if (!c.shopify_created_at) continue
    const k = monthKey(c.shopify_created_at)
    const m = byMonth.get(k)
    if (m) {
      m.customers += 1
      if (c.number_of_orders > 0) m.buyers += 1
    }
    const y = k.slice(0, 4)
    const yr = byYear.get(y) ?? { key: y, customers: 0, buyers: 0, spent: 0 }
    yr.customers += 1
    if (c.number_of_orders > 0) yr.buyers += 1
    yr.spent += c.amount_spent ?? 0
    byYear.set(y, yr)
  }

  const LTV_BUCKETS = [
    { label: 'Under $250', max: 250 },
    { label: '$250 – $1K', max: 1000 },
    { label: '$1K – $2.5K', max: 2500 },
    { label: '$2.5K – $5K', max: 5000 },
    { label: '$5K – $10K', max: 10000 },
    { label: '$10K+', max: Infinity },
  ]
  const ltv = LTV_BUCKETS.map((b) => ({ key: b.label, label: b.label, customers: 0, spent: 0 }))
  for (const c of buyers) {
    const v = c.amount_spent ?? 0
    const i = LTV_BUCKETS.findIndex((b) => v < b.max)
    ltv[i].customers += 1
    ltv[i].spent += v
  }

  const states = new Map<string, { key: string; label: string; customers: number; spent: number }>()
  for (const c of buyers) {
    const k = c.province ?? '—'
    const s = states.get(k) ?? { key: k, label: k, customers: 0, spent: 0 }
    s.customers += 1
    s.spent += c.amount_spent ?? 0
    states.set(k, s)
  }

  return {
    total: customers.length,
    buyers: buyers.length,
    repeat: repeat.length,
    repeatRate: buyers.length ? repeat.length / buyers.length : 0,
    lifetime,
    avgLtv: buyers.length ? lifetime / buyers.length : 0,
    subscribed: customers.filter((c) => c.email_marketing_state === 'SUBSCRIBED').length,
    dealers: customers.filter((c) => c.is_dealer).length,
    acquisition: months,
    years: [...byYear.values()].sort((a, b) => a.key.localeCompare(b.key)),
    ltv,
    states: [...states.values()].sort((a, b) => b.spent - a.spent),
    top: [...buyers].sort((a, b) => (b.amount_spent ?? 0) - (a.amount_spent ?? 0)).slice(0, 10),
  }
}
