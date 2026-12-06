/**
 * Same-origin check for requests that change something.
 *
 * The session cookies are SameSite=Lax, which stops other sites but not other
 * crazyseal.com subdomains: a page on media.crazyseal.com (where visitors'
 * uploads are served) is "same site", so a script hosted there could call the
 * API as whoever is signed in. Browsers put the calling page's origin on
 * every state-changing request, so a request whose Origin isn't this site's
 * own is refused.
 *
 * src/proxy.ts applies this to every POST, PUT, PATCH and DELETE under /api/;
 * a few routes also call it themselves.
 *
 * A request with no Origin and no Sec-Fetch-Site header is not from a browser
 * page (Shopify's webhooks, Vercel Cron, curl): it carries no victim's
 * cookies, so it is let through to the route's own checks.
 */
export function sameOrigin(request: Request): boolean {
  const own = new URL(request.url).origin
  const origin = request.headers.get('origin')
  const site = request.headers.get('sec-fetch-site')
  if (origin && origin !== 'null') return origin === own || siteOrigins().has(origin)
  // `Origin: null` is also what some browsers (embedded previews among them) send for this site's
  // own form opening in a new tab, with Sec-Fetch-Site 'none' or 'same-origin'; a sandboxed page
  // elsewhere sends it with 'cross-site'. So it passes only on the browser's own verdict.
  if (origin === 'null') return site === 'same-origin' || site === 'none'
  // No Origin: trust the browser's own verdict when it gives one.
  return !site || site === 'same-origin' || site === 'none'
}

/**
 * The site's public origin and its www / non-www twin. Behind Vercel the
 * request URL already carries the public host; this also covers a visitor on
 * www while pages redirect to the bare domain, and a proxy that rewrites the
 * host.
 */
function siteOrigins(): Set<string> {
  const out = new Set<string>()
  const site = process.env.NEXT_PUBLIC_SITE_URL
  if (!site) return out
  try {
    const url = new URL(site)
    out.add(url.origin)
    const twin = url.hostname.startsWith('www.') ? url.hostname.slice(4) : `www.${url.hostname}`
    out.add(`${url.protocol}//${twin}${url.port ? `:${url.port}` : ''}`)
  } catch {
    // not a URL; ignore
  }
  return out
}

/** The 403 the routes answer with. */
export const CROSS_ORIGIN = 'This request did not come from crazyseal.com.'

/**
 * Where emailed links point.
 *
 * In production it is always NEXT_PUBLIC_SITE_URL, whatever host the request
 * arrived on, so a sign-in or invite link can never be made to point at
 * another domain attached to the project (www, a vercel.app alias).
 * VERCEL_ENV, not NODE_ENV, decides: NODE_ENV is "production" on preview
 * deployments too, and a link sent from a preview or from localhost has to
 * come back to it. Outside production the request's own origin is used.
 */
export function linkOrigin(requestOrigin: string): string {
  const site = (process.env.NEXT_PUBLIC_SITE_URL || 'https://crazyseal.com').replace(/\/$/, '')
  if (process.env.VERCEL_ENV === 'production') return site
  return requestOrigin.replace(/\/$/, '') || site
}
