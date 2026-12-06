/**
 * Shopify Admin API client (Dev Dashboard app, client credentials grant).
 *
 * Tokens expire after 24h; this module exchanges the client ID/secret for a
 * token on demand and caches it until shortly before expiry.
 *
 * Required env: SHOPIFY_STORE_DOMAIN, SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET
 */

const API_VERSION = '2026-07'

let cachedToken: { token: string; expiresAt: number } | null = null

export async function getShopifyAdminToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt) {
    return cachedToken.token
  }

  const domain = process.env.SHOPIFY_STORE_DOMAIN!
  const res = await fetch(`https://${domain}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: process.env.SHOPIFY_CLIENT_ID!,
      client_secret: process.env.SHOPIFY_CLIENT_SECRET!,
    }),
  })

  if (!res.ok) {
    throw new Error(`Shopify token exchange failed: HTTP ${res.status}`)
  }

  const data = await res.json()
  cachedToken = {
    token: data.access_token,
    // refresh 5 minutes before actual expiry
    expiresAt: Date.now() + (data.expires_in - 300) * 1000,
  }
  return cachedToken.token
}

/** How many times a throttled request is sent again, and the longest one wait may be. */
const THROTTLE_RETRIES = 3
const THROTTLE_MAX_WAIT_MS = 3000

interface ShopifyGraphqlError {
  message?: string
  extensions?: {
    code?: string
    cost?: { requestedQueryCost?: number; throttleStatus?: { currentlyAvailable?: number; restoreRate?: number } }
  }
}

/**
 * How long to wait before sending a throttled request again: until the
 * store's cost bucket has refilled enough for it (Shopify says how full the
 * bucket is and how fast it refills), or a second per attempt when it doesn't
 * say. Never longer than THROTTLE_MAX_WAIT_MS.
 */
function throttleWaitMs(errors: ShopifyGraphqlError[] | null, attempt: number, retryAfter: string | null): number {
  const seconds = Number(retryAfter)
  if (retryAfter && Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, THROTTLE_MAX_WAIT_MS)
  const cost = errors?.find((e) => e.extensions?.cost)?.extensions?.cost
  const needed = (cost?.requestedQueryCost ?? 0) - (cost?.throttleStatus?.currentlyAvailable ?? 0)
  const rate = cost?.throttleStatus?.restoreRate ?? 0
  const wait = needed > 0 && rate > 0 ? Math.ceil((needed / rate) * 1000) + 250 : 1000 * attempt
  return Math.min(Math.max(wait, 500), THROTTLE_MAX_WAIT_MS)
}

/**
 * One Admin GraphQL request. When Shopify says the store is over its rate
 * limit (HTTP 429, or a THROTTLED error), the request was not carried out, so
 * it is sent again after a short wait, a few times, for queries and mutations
 * alike. Any other failure is thrown as it is: a request that may have been
 * carried out is never repeated here.
 */
export async function shopifyAdminGraphql<T = unknown>(
  query: string,
  variables?: Record<string, unknown>
): Promise<T> {
  const domain = process.env.SHOPIFY_STORE_DOMAIN!

  for (let attempt = 1; ; attempt++) {
    const token = await getShopifyAdminToken()
    const res = await fetch(`https://${domain}/admin/api/${API_VERSION}/graphql.json`, {
      method: 'POST',
      headers: {
        'X-Shopify-Access-Token': token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query, variables }),
    })

    if (res.status === 429 && attempt <= THROTTLE_RETRIES) {
      await new Promise((resolve) => setTimeout(resolve, throttleWaitMs(null, attempt, res.headers.get('retry-after'))))
      continue
    }
    if (!res.ok) {
      throw new Error(`Shopify Admin API error: HTTP ${res.status}`)
    }

    const json = await res.json()
    const errors = (json.errors ?? []) as ShopifyGraphqlError[]
    if (errors.length) {
      const throttled = errors.every((e) => e.extensions?.code === 'THROTTLED')
      if (throttled && attempt <= THROTTLE_RETRIES) {
        await new Promise((resolve) => setTimeout(resolve, throttleWaitMs(errors, attempt, null)))
        continue
      }
      throw new Error(`Shopify GraphQL error: ${JSON.stringify(json.errors)}`)
    }
    return json.data as T
  }
}
