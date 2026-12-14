/**
 * Pages whose address is itself a secret, or carries a customer's details,
 * and so must never be recorded by analytics: ours (visitors, sessions,
 * page_views) or anyone else's (Google, Meta, ClickCease).
 *
 * A warranty certificate link (?t=…), a set-password or reset link
 * (?token=…) and a quote link (/quote/<token>/) work for whoever holds them.
 * The site's analytics used to store those full addresses, and the tag
 * scripts sent them to third parties: 294 page-view rows held a working
 * certificate or reset link. The admin was already left out. A customer's
 * order page (/order-status/<id>/?t=…) works the same way.
 *
 * Shared by the browser (the tracking hook and the tag components) and the
 * server (the tracking routes refuse these paths even if a browser sends one).
 */

const PRIVATE_PREFIXES = [
  '/portal/admin', // customer ids and search terms in its URLs
  '/print/', // warranty certificates: /print/warranty-certificate/<id>?t=<signature>
  '/portal/print/', // a contractor's proposal: its title carries the customer's name
  '/warranty/more-info', // adding photos a warranty reviewer asked for: /warranty/more-info/<id>?t=<signature>
  '/pro/reset', // Pro Hub set-password and reset links: ?token=…
  '/portal/set-password', // staff set-password links
  '/portal/reset-password', // staff recovery links (tokens in the hash and query)
  '/quote/', // a buyer's quote: /quote/<token>/
  '/order-status/', // a customer's order page: /order-status/<order id>/?t=<signature>
  '/api/',
]

export function isPrivatePath(path: string | null | undefined): boolean {
  if (!path) return false
  const p = path.toLowerCase()
  // /quote/ itself is the public builder; only /quote/<token>/ is private.
  if (p === '/quote' || p === '/quote/') return false
  return PRIVATE_PREFIXES.some((prefix) => p === prefix.replace(/\/$/, '') || p.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`) || p.startsWith(prefix))
}

/**
 * True when going from `fromPath` to `href` must be a whole new page load:
 * the target is one of this site's private pages and the current page isn't.
 *
 * The tag scripts (Google Tag Manager, Meta, Google Ads, ClickCease) are only
 * left out of a page that is private when it is first loaded. A move inside
 * the app (Next.js client navigation) keeps the page that is already loaded,
 * scripts and all, and those scripts see the new address: the quote builder
 * moving to /quote/<token>/ would hand the token to them. A full load starts a
 * page with no tags instead.
 */
export function needsFullLoad(fromPath: string | null | undefined, href: string, origin = 'https://crazyseal.com'): boolean {
  if (isPrivatePath(fromPath)) return false
  let target: URL
  try {
    target = new URL(href, origin)
  } catch {
    return false
  }
  return target.origin === new URL(origin).origin && isPrivatePath(target.pathname)
}

/** Query parameters whose value is a credential or a personal detail, wherever they appear. */
const SECRET_PARAMS = new Set(['t', 'token', 'access_token', 'refresh_token', 'code', 'key', 'secret', 'signature', 'password', 'grant', 'email'])

export function isSecretParam(name: string): boolean {
  return SECRET_PARAMS.has(name.toLowerCase())
}

/**
 * A URL that is safe to keep: no fragment, no secret parameters, and for a
 * private page no query string at all. Works on full URLs and bare paths.
 * Anything that can't be parsed comes back as just its path.
 */
export function redactUrl(url: string | null | undefined, max = 1000): string | null {
  if (!url || typeof url !== 'string') return null
  try {
    const absolute = /^[a-z][a-z0-9+.-]*:\/\//i.test(url)
    const parsed = new URL(url, 'https://crazyseal.com')
    parsed.hash = ''
    parsed.username = ''
    parsed.password = ''
    if (isPrivatePath(parsed.pathname)) {
      parsed.search = ''
      // The token is the path itself here.
      parsed.pathname = parsed.pathname.replace(/^(\/quote\/)[^/]+/i, '$1[token]')
    } else {
      for (const name of [...parsed.searchParams.keys()]) if (isSecretParam(name)) parsed.searchParams.set(name, '[removed]')
    }
    return (absolute ? parsed.href : `${parsed.pathname}${parsed.search}`).slice(0, max)
  } catch {
    return url.split(/[?#]/)[0].slice(0, max)
  }
}
