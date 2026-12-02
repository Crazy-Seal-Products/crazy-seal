import { NextResponse, type NextRequest } from 'next/server'
import { ipOverLimit, TOO_MANY } from '@/lib/security/rate-limit'
import { createCheckoutUrl, type CartAttribute, type CheckoutLineItem } from '@/lib/shopify/storefront'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The site's tracking cookies (src/lib/tracking/client.ts), passed to the cart
 * so the order can be matched to the visit that brought the shopper in. The
 * Marketing page reads `_cs_visitor` back from the order.
 */
function trackingAttributes(request: NextRequest): CartAttribute[] {
  const pairs: [string, string | undefined][] = [
    ['_cs_visitor', request.cookies.get('rva_visitor_id')?.value],
    ['_cs_session', request.cookies.get('rva_session_id')?.value],
  ]
  return pairs.filter((p): p is [string, string] => !!p[1] && UUID.test(p[1])).map(([key, value]) => ({ key, value }))
}

/** The most different products one cart can hold. The store sells a handful; this is far above any real cart. */
const MAX_LINES = 50
/** A Shopify variant, as the cart sends it: its gid or its number. */
const VARIANT = /^(gid:\/\/shopify\/ProductVariant\/)?\d{1,20}$/

/**
 * The cart's "Check out": a Shopify cart for these variants and quantities,
 * and the link to pay at. Shopify sets every price; this only passes on which
 * variants and how many. What it is sent is checked before any call to
 * Shopify: a real list of at most 50 lines, each a variant id and a whole
 * quantity from 1 to 999, and at most 30 checkouts in ten minutes per IP.
 */
export async function POST(request: NextRequest) {
  let raw: unknown
  try {
    raw = (await request.json())?.items
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  if (
    !Array.isArray(raw) ||
    raw.length === 0 ||
    raw.length > MAX_LINES ||
    !raw.every(
      (i) =>
        i !== null &&
        typeof i === 'object' &&
        typeof (i as CheckoutLineItem).variantId === 'string' &&
        VARIANT.test((i as CheckoutLineItem).variantId) &&
        Number.isInteger((i as CheckoutLineItem).quantity) &&
        (i as CheckoutLineItem).quantity > 0 &&
        (i as CheckoutLineItem).quantity <= 999
    )
  ) {
    return NextResponse.json({ error: 'Invalid line items' }, { status: 400 })
  }
  // Only the two fields that are used, so nothing else in the request reaches Shopify.
  const items: CheckoutLineItem[] = (raw as CheckoutLineItem[]).map((i) => ({ variantId: i.variantId, quantity: i.quantity }))

  if (await ipOverLimit(request, 'store-checkout', { max: 30, windowSeconds: 10 * 60 })) {
    return NextResponse.json({ error: TOO_MANY }, { status: 429 })
  }

  try {
    const url = await createCheckoutUrl(items, trackingAttributes(request))
    return NextResponse.json({ url })
  } catch (err) {
    console.error('Checkout creation failed:', err)
    return NextResponse.json({ error: 'Checkout failed' }, { status: 500 })
  }
}
