import { SUPPORT_PHONE } from '@/lib/pro/config'
import { loadCustomerOrder, orderStatusForAssistant } from './customer-order'
import { findOrderForCustomer, lookupOverLimit, parseOrderNumber } from './lookup'

/**
 * "Where's my order?" for the website assistant: a plain server function, so
 * the tool in src/lib/ai/tools.ts is a thin wrapper and the lookup can move
 * into a shared tool registry later.
 *
 * Nothing about an order is given until the order number and the email or
 * phone on that order both match it (src/lib/orders/lookup.ts). A miss says
 * the same thing whether the order doesn't exist or the contact detail is
 * wrong, and every try counts against the chat, the visitor's IP, the order
 * number and the contact detail.
 *
 * The answer is text for the model: the order's status, each box's tracking
 * link and the order page link, with no prices, addresses, emails or phone
 * numbers in it.
 */

export interface AssistantOrderLookup {
  orderNumber: unknown
  email?: unknown
  phone?: unknown
  /** Who is asking, for the rate limits: e.g. ['chat:<id>', 'ip:<address>']. */
  callers: string[]
}

const str = (v: unknown, max: number) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '')

export const ASSISTANT_NO_MATCH =
  'NO MATCH. No order matches that order number together with that email or phone. Do not say or hint whether an order with that number exists. Ask the customer to check both (the email or phone they used when ordering), or to use https://crazyseal.com/track-order/, or to call ' +
  `${SUPPORT_PHONE}. If they ordered as a dealer or contractor, their orders and tracking are in their Pro Portal (https://crazyseal.com/pro/login/).`

export async function lookUpOrderForAssistant(input: AssistantOrderLookup): Promise<string> {
  const orderNumber = parseOrderNumber(str(input.orderNumber, 40))
  const email = str(input.email, 254).toLowerCase() || null
  const phone = str(input.phone, 40) || null
  if (!orderNumber) return 'Ask the customer for their order number (it is in their order confirmation email, after the #). Do not guess it.'
  if (!email && !phone) return 'Before looking the order up, ask the customer for the email address or phone number they used on the order. Do not guess it or reuse one from another order.'

  if (await lookupOverLimit(input.callers, orderNumber, { email, phone })) {
    return `TOO MANY LOOKUPS. Tell the customer you can't look up more orders in this chat right now, and that they can try https://crazyseal.com/track-order/ later or call ${SUPPORT_PHONE}.`
  }

  const found = await findOrderForCustomer(orderNumber, { email, phone })
  if (!found) return ASSISTANT_NO_MATCH
  const view = await loadCustomerOrder(found.legacyId, { live: true })
  if (!view) return ASSISTANT_NO_MATCH
  return `VERIFIED: the order number and the customer's contact detail match this order. Share only what is below.\n${JSON.stringify(orderStatusForAssistant(view))}`
}
