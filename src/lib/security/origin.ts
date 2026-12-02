/**
 * Same-origin check for routes that act on a signed-in session cookie.
 *
 * The session cookies are SameSite=Lax, which stops other sites but not other
 * crazyseal.com subdomains: a page on media.crazyseal.com (where visitors'
 * uploads are served) is "same site", so a script hosted there could call
 * these routes as whoever is signed in. Browsers put the calling page's
 * origin on every state-changing request, so a request whose Origin isn't
 * this site's own is refused.
 *
 * A request with no Origin and no Sec-Fetch-Site header is not from a browser
 * page (curl, a server): it carries no victim's cookies, so it is let through
 * to the route's own sign-in check.
 */
export function sameOrigin(request: Request): boolean {
  const own = new URL(request.url).origin
  const origin = request.headers.get('origin')
  if (origin) return origin === own || allowedOrigins().has(origin)
  // No Origin: trust the browser's own verdict when it gives one.
  const site = request.headers.get('sec-fetch-site')
  return !site || site === 'same-origin' || site === 'none'
}

/**
 * The site's public origin. Behind Vercel the request URL already carries it;
 * this covers a proxy in front that rewrites the host.
 */
function allowedOrigins(): Set<string> {
  const out = new Set<string>()
  const site = process.env.NEXT_PUBLIC_SITE_URL
  if (site) {
    try {
      out.add(new URL(site).origin)
    } catch {
      // not a URL; ignore
    }
  }
  return out
}

/** The 403 the routes answer with. */
export const CROSS_ORIGIN = 'This request did not come from crazyseal.com.'
