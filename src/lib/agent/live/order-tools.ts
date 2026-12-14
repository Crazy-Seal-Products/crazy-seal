import { createAdminClient } from '@/lib/supabase/admin'
import { shopifyAdminGraphql } from '@/lib/shopify/admin'
import { money } from '@/lib/portal/admin/format'
import type { Actor, AgentTool, ExecuteResult, Proposal } from '../types'

/**
 * Refunds and cancellations on Shopify orders, for Curtis Live (2026-12-13: "very deliberate and
 * careful"). The admin has no refund or cancel button, so these are new powers, kept to Admins and
 * Developers with Orders (a Sales rep or Staff can't move money through Curtis), and every one:
 *
 *   - is worked out from Shopify itself at the moment (what's still refundable, Shopify's own
 *     suggested refund and the payment to return it to), never from the admin's copy or the AI;
 *   - shows a card with the exact amount, where it goes and what else happens, and runs only when
 *     its button is pressed: a spoken or typed yes can't confirm it (confirm_send and
 *     confirm_ticket don't take these), and the check before it needs a clear ask (minPolicy);
 *   - is worked out again when the button is pressed, and stops if the amount changed since;
 *   - doesn't email the customer unless the card is switched to, and never changes inventory
 *     (restocking stays in Shopify, where the location is picked).
 *
 * The site's Shopify app needs the write_orders permission for these. Until the store grants it,
 * Curtis says so instead of showing a card that can't work.
 */

const MONEY_ROLES = new Set(['admin', 'developer'])
const ORDER_RE = /^\d{1,12}$/
const SCOPES_TTL_MS = 5 * 60_000
const NO_ACCESS = 'I can’t do that yet: the website’s Shopify app doesn’t have permission to change orders (write_orders). A store owner can grant it in the app’s settings. Until then, do it in Shopify.'

/** Admins and Developers with the Orders page. */
export function movesMoney(actor: Pick<Actor, 'role' | 'sections'>): boolean {
  return MONEY_ROLES.has(actor.role) && actor.sections.includes('orders')
}

let scopes: { at: number; handles: Set<string> } | null = null
/** Whether the store has given the site's app a permission (checked at most every 5 minutes). */
async function hasScope(handle: string): Promise<boolean> {
  if (!scopes || Date.now() - scopes.at > SCOPES_TTL_MS) {
    const data = await shopifyAdminGraphql<{ currentAppInstallation: { accessScopes: { handle: string }[] } }>('{ currentAppInstallation { accessScopes { handle } } }')
    scopes = { at: Date.now(), handles: new Set(data.currentAppInstallation.accessScopes.map((s) => s.handle)) }
  }
  return scopes.handles.has(handle)
}
/** Tests: forget the permission check. */
export function forgetShopifyScopes() {
  scopes = null
}

const cents = (amount: string | number) => Math.round(Number(amount) * 100)
const dollars = (c: number) => (c / 100).toFixed(2)
const amountOf = (set: { shopMoney: { amount: string } } | null | undefined) => cents(set?.shopMoney.amount ?? 0)

interface ShopifyOrder {
  id: string
  name: string
  legacyResourceId: string
  test: boolean
  cancelledAt: string | null
  displayFinancialStatus: string | null
  displayFulfillmentStatus: string | null
  customer: { displayName: string | null } | null
  totalReceivedSet: { shopMoney: { amount: string; currencyCode: string } }
  totalRefundedSet: { shopMoney: { amount: string } }
  lineItems: { nodes: { id: string; title: string; variantTitle: string | null; quantity: number; refundableQuantity: number }[] }
}

const ORDER = `query Order($id: ID!) {
  order(id: $id) {
    id name legacyResourceId test cancelledAt displayFinancialStatus displayFulfillmentStatus
    customer { displayName }
    totalReceivedSet { shopMoney { amount currencyCode } }
    totalRefundedSet { shopMoney { amount } }
    lineItems(first: 100) { nodes { id title variantTitle quantity refundableQuantity } }
  }
}`

interface Suggested {
  amountSet: { shopMoney: { amount: string } }
  maximumRefundableSet: { shopMoney: { amount: string } }
  shipping: { amountSet: { shopMoney: { amount: string } } }
  refundLineItems: { lineItem: { id: string; title: string }; quantity: number }[]
  suggestedTransactions: { gateway: string; formattedGateway: string | null; kind: string; amountSet: { shopMoney: { amount: string } }; maximumRefundableSet: { shopMoney: { amount: string } } | null; parentTransaction: { id: string } | null }[]
}

const SUGGEST = `query Suggest($id: ID!, $lines: [RefundLineItemInput!], $shipping: Boolean, $full: Boolean) {
  order(id: $id) {
    suggestedRefund(refundLineItems: $lines, refundShipping: $shipping, suggestFullRefund: $full) {
      amountSet { shopMoney { amount } }
      maximumRefundableSet { shopMoney { amount } }
      shipping { amountSet { shopMoney { amount } } }
      refundLineItems { lineItem { id title } quantity }
      suggestedTransactions { gateway formattedGateway kind amountSet { shopMoney { amount } } maximumRefundableSet { shopMoney { amount } } parentTransaction { id } }
    }
  }
}`

const REFUND = `mutation Refund($input: RefundInput!) {
  refundCreate(input: $input) {
    refund { id totalRefundedSet { shopMoney { amount } } }
    userErrors { field message }
  }
}`

const CANCEL = `mutation Cancel($orderId: ID!, $refundMethod: OrderCancelRefundMethodInput, $restock: Boolean!, $reason: OrderCancelReason!, $notifyCustomer: Boolean, $staffNote: String) {
  orderCancel(orderId: $orderId, refundMethod: $refundMethod, restock: $restock, reason: $reason, notifyCustomer: $notifyCustomer, staffNote: $staffNote) {
    job { id done }
    orderCancelUserErrors { field message code }
  }
}`

/** The order by its number, from the admin's copy (for its Shopify id), then as Shopify has it now. */
async function liveOrder(number: string): Promise<ShopifyOrder | string> {
  const { data } = await createAdminClient().from('shopify_orders').select('shopify_id').eq('name', `#${number}`).is('deleted_at', null).limit(1).maybeSingle()
  if (!data?.shopify_id) return `No order #${number} in the store copy. Check the number (find_orders), or it may be newer than the last sync.`
  const res = await shopifyAdminGraphql<{ order: ShopifyOrder | null }>(ORDER, { id: data.shopify_id })
  return res.order ?? `Shopify has no order #${number} any more.`
}

const NOTIFY_FIELD = (value: 'no' | 'yes') => ({
  name: 'notify',
  label: 'Email the customer',
  value,
  options: [
    { key: 'no', label: 'Don’t email them' },
    { key: 'yes', label: 'Email them from Shopify' },
  ],
})

// ─── Refund ───

type RefundMode = 'full' | 'items' | 'amount'
type RefundInput = {
  order: string
  mode: RefundMode
  items?: { item: string; quantity: number }[]
  shipping?: boolean
  amount?: number
  reason: string
  notify: 'no' | 'yes'
  /** The amount on the card, in cents: pressing it refunds exactly this or nothing. */
  expect_cents?: number
}

/** Which line an item names: its line number on the order (1, 2…) or words from its title. */
function lineFor(order: ShopifyOrder, item: string): ShopifyOrder['lineItems']['nodes'][number] | string {
  const lines = order.lineItems.nodes
  const n = Number(item)
  if (Number.isInteger(n) && n >= 1 && n <= lines.length) return lines[n - 1]
  const words = item.toLowerCase().split(/\s+/).filter(Boolean)
  const hits = lines.filter((l) => words.every((w) => `${l.title} ${l.variantTitle ?? ''}`.toLowerCase().includes(w)))
  if (hits.length === 1) return hits[0]
  const list = lines.map((l, i) => `${i + 1}. ${l.title}${l.variantTitle ? ` (${l.variantTitle})` : ''}, ${l.refundableQuantity} refundable`).join('; ')
  return hits.length ? `“${item}” matches more than one item. The items: ${list}. Use the item’s number.` : `No item on ${order.name} matches “${item}”. The items: ${list}.`
}

/** What Shopify would refund for this request right now: amount, payments to return it to, and the lines. */
async function plan(order: ShopifyOrder, input: RefundInput): Promise<{ cents: number; max: number; lines: string[]; refundLines: { lineItemId: string; quantity: number }[]; shippingCents: number; transactions: { parentId: string | null; gateway: string; amount: string }[]; via: string } | string> {
  const refundLines: { lineItemId: string; quantity: number }[] = []
  const described: string[] = []
  if (input.mode === 'items') {
    for (const want of input.items ?? []) {
      const line = lineFor(order, want.item)
      if (typeof line === 'string') return line
      if (want.quantity > line.refundableQuantity) return `Only ${line.refundableQuantity} of ${line.title} can still be refunded on ${order.name}.`
      refundLines.push({ lineItemId: line.id, quantity: want.quantity })
      described.push(`${want.quantity} × ${line.title}${line.variantTitle ? ` (${line.variantTitle})` : ''}`)
    }
  }
  const full = input.mode === 'full'
  const res = await shopifyAdminGraphql<{ order: { suggestedRefund: Suggested } | null }>(SUGGEST, {
    id: order.id,
    lines: input.mode === 'items' ? refundLines.map((l) => ({ ...l, restockType: 'NO_RESTOCK' })) : [],
    shipping: input.mode === 'items' ? Boolean(input.shipping) : false,
    full,
  })
  const s = res.order?.suggestedRefund
  if (!s) return `Shopify couldn’t work out a refund for ${order.name}.`
  const max = amountOf(s.maximumRefundableSet)
  const shippingCents = amountOf(s.shipping.amountSet)
  if (full) {
    for (const l of s.refundLineItems) {
      refundLines.push({ lineItemId: l.lineItem.id, quantity: l.quantity })
      described.push(`${l.quantity} × ${l.lineItem.title}`)
    }
  }
  let want = input.mode === 'amount' ? cents(input.amount ?? 0) : amountOf(s.amountSet)
  if (input.mode === 'amount') {
    if (want > max) return `Only ${money(max / 100)} can still be refunded on ${order.name}.`
  }
  if (want <= 0) return `There’s nothing left to refund on ${order.name}${max ? '' : ' (it’s fully refunded)'}.`
  // The payments to return it to: Shopify's suggestion, the requested amount taken from them in turn.
  const transactions: { parentId: string | null; gateway: string; amount: string }[] = []
  const source = input.mode === 'amount' ? (await suggestFull(order)) ?? s.suggestedTransactions : s.suggestedTransactions
  let left = want
  for (const t of source) {
    if (left <= 0) break
    const room = t.maximumRefundableSet ? amountOf(t.maximumRefundableSet) : amountOf(t.amountSet)
    const take = input.mode === 'amount' ? Math.min(left, room) : amountOf(t.amountSet)
    if (take <= 0) continue
    transactions.push({ parentId: t.parentTransaction?.id ?? null, gateway: t.gateway, amount: dollars(take) })
    left -= take
  }
  if (input.mode === 'amount' && left > 0) return `Only ${money((want - left) / 100)} can go back to the payments on ${order.name}.`
  if (!transactions.length) return `Shopify has no payment on ${order.name} to refund to. Refund it in Shopify.`
  want = transactions.reduce((n, t) => n + cents(t.amount), 0)
  const via = [...new Set(source.filter((t) => transactions.some((x) => x.gateway === t.gateway)).map((t) => t.formattedGateway || t.gateway))].join(', ')
  const lines = input.mode === 'amount' ? [`${money(want / 100)} only (no items)`] : [...described, ...(shippingCents > 0 ? [`Shipping ${money(shippingCents / 100)}`] : [])]
  return { cents: want, max, lines, refundLines, shippingCents, transactions, via }
}

async function suggestFull(order: ShopifyOrder): Promise<Suggested['suggestedTransactions'] | null> {
  const res = await shopifyAdminGraphql<{ order: { suggestedRefund: Suggested } | null }>(SUGGEST, { id: order.id, lines: [], shipping: false, full: true })
  return res.order?.suggestedRefund.suggestedTransactions ?? null
}

function parseRefund(raw: Record<string, unknown>): RefundInput | string {
  const order = String(raw.order ?? '').trim().replace(/^#/, '')
  if (!ORDER_RE.test(order)) return 'Give the order number, e.g. 7200.'
  const mode = (['full', 'items', 'amount'] as const).find((m) => m === raw.mode)
  if (!mode) return 'mode is full (everything still refundable), items (with items), or amount (with amount).'
  const reason = typeof raw.reason === 'string' ? raw.reason.replace(/\s+/g, ' ').trim().slice(0, 250) : ''
  if (!reason) return 'Ask why it’s being refunded first: it’s saved on the refund in Shopify.'
  const notify = raw.notify === 'yes' ? 'yes' : 'no'
  const expect = typeof raw.expect_cents === 'number' && Number.isInteger(raw.expect_cents) && raw.expect_cents > 0 ? { expect_cents: raw.expect_cents } : {}
  if (mode === 'items') {
    const items = (Array.isArray(raw.items) ? raw.items : []).slice(0, 30).flatMap((r) => {
      const o = r && typeof r === 'object' ? (r as Record<string, unknown>) : {}
      const item = typeof o.item === 'string' ? o.item.trim().slice(0, 120) : typeof o.item === 'number' ? String(o.item) : ''
      const quantity = typeof o.quantity === 'number' && Number.isInteger(o.quantity) && o.quantity > 0 && o.quantity <= 10_000 ? o.quantity : 0
      return item && quantity ? [{ item, quantity }] : []
    })
    if (!items.length) return 'Say which items and how many (item: its number on the order or its name; quantity).'
    return { order, mode, items, shipping: raw.shipping === true, reason, notify, ...expect }
  }
  if (mode === 'amount') {
    const amount = typeof raw.amount === 'number' ? Math.round(raw.amount * 100) / 100 : NaN
    if (!(amount > 0 && amount <= 1_000_000)) return 'Give the amount in dollars, e.g. 50.'
    return { order, mode, amount, reason, notify, ...expect }
  }
  return { order, mode, reason, notify, ...expect }
}

const refundOrder: AgentTool<RefundInput> = {
  name: 'refund_order',
  description:
    'Refund money on a Shopify order, back to the payment it was made with. Admins and Developers only. Only when the person clearly asks for a refund on a specific order and you know the order number and the reason; check the order first with get_order. mode full = everything still refundable (items and shipping); items = some items (item: its number on the order, or its name; quantity) and shipping: true to include shipping; amount = a dollar amount only (goodwill, a price adjustment). A card shows the exact amount; only its button does it, never a spoken or typed yes. Inventory isn’t changed.',
  family: 'actions',
  risk: 'destructive',
  minPolicy: 0.85,
  editable: ['notify'],
  allowed: movesMoney,
  parameters: {
    type: 'object',
    properties: {
      order: { type: 'string', description: 'Order number, e.g. "7200".' },
      mode: { type: 'string', enum: ['full', 'items', 'amount'] },
      items: { type: 'array', items: { type: 'object', properties: { item: { type: 'string' }, quantity: { type: 'integer', minimum: 1 } }, required: ['item', 'quantity'] } },
      shipping: { type: 'boolean' },
      amount: { type: 'number', description: 'Dollars, for mode amount.' },
      reason: { type: 'string', description: 'Why, in their words. Saved on the refund.' },
    },
    required: ['order', 'mode', 'reason'],
  },
  parse: parseRefund,
  propose: async (_actor, input) => {
    if (!(await hasScope('write_orders'))) return NO_ACCESS
    const order = await liveOrder(input.order)
    if (typeof order === 'string') return order
    if (order.test) return `${order.name} is a test order. Refund it in Shopify if you need to.`
    const p = await plan(order, input)
    if (typeof p === 'string') return p
    const received = amountOf(order.totalReceivedSet)
    const refunded = amountOf(order.totalRefundedSet)
    const card: Proposal = {
      title: `Refund ${money(p.cents / 100)} on order ${order.name}?`,
      lines: [
        { label: 'Customer', value: order.customer?.displayName ?? '—' },
        { label: 'Refund', value: p.lines.join('\n') },
        { label: 'Amount', value: `${money(p.cents / 100)} back to ${p.via || 'the original payment'}` },
        { label: 'So far', value: `${money(received / 100)} paid, ${money(refunded / 100)} refunded before this` },
        { label: 'Reason', value: input.reason },
      ],
      fields: [NOTIFY_FIELD(input.notify)],
      note: 'Money goes back to the customer’s payment and can’t be taken back. Inventory isn’t changed: restock in Shopify if items came back. Only this button does it.',
      confirmLabel: `Refund ${money(p.cents / 100)}`,
      action: `Refund ${money(p.cents / 100)} on Shopify order ${order.name} (${p.lines.join(', ')}) because: ${input.reason}`,
      input: { ...input, expect_cents: p.cents },
    }
    return card
  },
  execute: async (_actor, input): Promise<ExecuteResult> => {
    const i = input as RefundInput
    const order = await liveOrder(i.order)
    if (typeof order === 'string') return { ok: false, error: order }
    const p = await plan(order, i)
    if (typeof p === 'string') return { ok: false, error: p }
    // Exactly what the card said, or nothing: someone may have refunded part of it since.
    if (p.cents !== i.expect_cents) return { ok: false, error: `Nothing was refunded: the amount is now ${money(p.cents / 100)}, not ${money((i.expect_cents ?? 0) / 100)} (the order changed since the card). Ask Curtis again to see the new amount.` }
    const res = await shopifyAdminGraphql<{ refundCreate: { refund: { id: string; totalRefundedSet: { shopMoney: { amount: string } } } | null; userErrors: { field: string[] | null; message: string }[] } }>(REFUND, {
      input: {
        orderId: order.id,
        note: i.reason,
        notify: i.notify === 'yes',
        ...(i.mode === 'amount' ? {} : { refundLineItems: p.refundLines.map((l) => ({ ...l, restockType: 'NO_RESTOCK' })) }),
        ...(i.mode !== 'amount' && p.shippingCents > 0 ? { shipping: { shippingRefundAmount: { amount: dollars(p.shippingCents), currencyCode: order.totalReceivedSet.shopMoney.currencyCode } } } : {}),
        transactions: p.transactions.map((t) => ({ orderId: order.id, ...(t.parentId ? { parentId: t.parentId } : {}), gateway: t.gateway, kind: 'REFUND', amount: t.amount })),
      },
    }).catch((err: unknown) => {
      const text = err instanceof Error ? err.message : String(err)
      return /ACCESS_DENIED|write_orders/i.test(text) ? NO_ACCESS : `Shopify didn’t take it: ${text.slice(0, 200)}`
    })
    if (typeof res === 'string') return { ok: false, error: res }
    const errors = res.refundCreate.userErrors
    if (errors.length || !res.refundCreate.refund) return { ok: false, error: `Shopify didn’t refund it: ${errors.map((e) => e.message).join('; ') || 'no refund came back'}. Nothing was refunded.` }
    const done = amountOf(res.refundCreate.refund.totalRefundedSet)
    return {
      ok: true,
      message: `Refunded ${money(done / 100)} on ${order.name}${i.notify === 'yes' ? '; Shopify emailed the customer' : ''}. The admin’s copy updates when Shopify tells it.`,
      link: { href: `/portal/admin/orders/${order.legacyResourceId}/`, label: `Open ${order.name}` },
    }
  },
  label: 'Working out the refund…',
}

// ─── Cancel ───

const REASONS = ['customer', 'inventory', 'fraud', 'declined', 'staff', 'other'] as const
type CancelInput = { order: string; reason: (typeof REASONS)[number]; note: string; refund: 'yes' | 'no'; restock: 'yes' | 'no'; notify: 'no' | 'yes' }

const cancelOrder: AgentTool<CancelInput> = {
  name: 'cancel_order',
  description:
    'Cancel a Shopify order that hasn’t shipped. Admins and Developers only. Only when the person clearly asks to cancel a specific order; check it first with get_order. reason: customer (they changed their mind), inventory, fraud, declined (payment), staff (our mistake) or other, plus a short note. A card shows whether the money goes back, the stock is put back and the customer is emailed (they can change those); only its button does it, never a spoken or typed yes.',
  family: 'actions',
  risk: 'destructive',
  minPolicy: 0.85,
  editable: ['refund', 'restock', 'notify'],
  allowed: movesMoney,
  parameters: {
    type: 'object',
    properties: {
      order: { type: 'string', description: 'Order number, e.g. "7200".' },
      reason: { type: 'string', enum: [...REASONS] },
      note: { type: 'string', description: 'Why, in their words. Saved as a staff note on the order.' },
    },
    required: ['order', 'reason', 'note'],
  },
  parse: (raw) => {
    const order = String(raw.order ?? '').trim().replace(/^#/, '')
    if (!ORDER_RE.test(order)) return 'Give the order number, e.g. 7200.'
    const reason = REASONS.find((r) => r === raw.reason)
    if (!reason) return `reason is one of ${REASONS.join(', ')}.`
    const note = typeof raw.note === 'string' ? raw.note.replace(/\s+/g, ' ').trim().slice(0, 250) : ''
    if (!note) return 'Ask why it’s being cancelled first: it’s saved on the order.'
    const yn = (v: unknown, fallback: 'yes' | 'no') => (v === 'yes' || v === 'no' ? v : fallback)
    return { order, reason, note, refund: yn(raw.refund, 'yes'), restock: yn(raw.restock, 'yes'), notify: yn(raw.notify, 'no') as 'no' | 'yes' }
  },
  propose: async (_actor, input) => {
    if (!(await hasScope('write_orders'))) return NO_ACCESS
    const order = await liveOrder(input.order)
    if (typeof order === 'string') return order
    if (order.cancelledAt) return `${order.name} is already cancelled.`
    if (order.test) return `${order.name} is a test order. Cancel it in Shopify if you need to.`
    if (order.displayFulfillmentStatus && !['UNFULFILLED', 'ON_HOLD', 'SCHEDULED'].includes(order.displayFulfillmentStatus)) return `${order.name} has already shipped (or partly), so it can’t be cancelled here. Refund what’s needed instead (refund_order), or handle it in Shopify.`
    const paid = amountOf(order.totalReceivedSet) - amountOf(order.totalRefundedSet)
    return {
      title: `Cancel order ${order.name}?`,
      lines: [
        { label: 'Customer', value: order.customer?.displayName ?? '—' },
        { label: 'Items', value: order.lineItems.nodes.map((l) => `${l.quantity} × ${l.title}`).join('\n') },
        { label: 'Paid', value: `${money(paid / 100)} (${(order.displayFinancialStatus ?? '').toLowerCase().replace(/_/g, ' ') || 'payment status unknown'})` },
        { label: 'Reason', value: `${input.reason}: ${input.note}` },
      ],
      fields: [
        { name: 'refund', label: `Refund the ${money(paid / 100)} paid`, value: input.refund, options: [{ key: 'yes', label: 'Refund it' }, { key: 'no', label: 'Don’t refund' }] },
        { name: 'restock', label: 'Put the items back in stock', value: input.restock, options: [{ key: 'yes', label: 'Restock' }, { key: 'no', label: 'Don’t restock' }] },
        NOTIFY_FIELD(input.notify),
      ],
      note: 'Cancelling can’t be undone. A refund goes back to the customer’s original payment. Only this button does it.',
      confirmLabel: `Cancel ${order.name}`,
      action: `Cancel Shopify order ${order.name} (${input.reason}): ${input.note}`,
      input,
    }
  },
  execute: async (_actor, input): Promise<ExecuteResult> => {
    const i = input as CancelInput
    const order = await liveOrder(i.order)
    if (typeof order === 'string') return { ok: false, error: order }
    if (order.cancelledAt) return { ok: false, error: `${order.name} was already cancelled.` }
    const res = await shopifyAdminGraphql<{ orderCancel: { job: { id: string; done: boolean } | null; orderCancelUserErrors: { message: string }[] } }>(CANCEL, {
      orderId: order.id,
      refundMethod: i.refund === 'yes' ? { originalPaymentMethodsRefund: true } : null,
      restock: i.restock === 'yes',
      reason: i.reason.toUpperCase(),
      notifyCustomer: i.notify === 'yes',
      staffNote: i.note,
    }).catch((err: unknown) => {
      const text = err instanceof Error ? err.message : String(err)
      return /ACCESS_DENIED|write_orders/i.test(text) ? NO_ACCESS : `Shopify didn’t take it: ${text.slice(0, 200)}`
    })
    if (typeof res === 'string') return { ok: false, error: res }
    const errors = res.orderCancel.orderCancelUserErrors
    if (errors.length) return { ok: false, error: `Shopify didn’t cancel it: ${errors.map((e) => e.message).join('; ')}. Nothing changed.` }
    return {
      ok: true,
      message: `${order.name} is being cancelled${i.refund === 'yes' ? ' and refunded' : ''}${i.restock === 'yes' ? ', items restocked' : ''}${i.notify === 'yes' ? '; Shopify emails the customer' : ''}. It shows in the admin once Shopify finishes.`,
      link: { href: `/portal/admin/orders/${order.legacyResourceId}/`, label: `Open ${order.name}` },
    }
  },
  label: 'Checking the order…',
}

export const ORDER_TOOLS = [refundOrder, cancelOrder] as AgentTool[]
