/**
 * CSRF guard for a cookie-signed-in POST: true unless another site sent it.
 *
 * Reads the browser's Fetch Metadata (Sec-Fetch-Site, which pages can't set):
 * this site's own pages ('same-origin') and the person's own navigation ('none')
 * pass; other sites, subdomains included, don't. 'none' is what some browsers
 * (embedded previews among them) send for a form that opens in a new tab,
 * along with `Origin: null`, so comparing Origin alone refused those.
 * Browsers without Fetch Metadata fall back to the Origin header.
 */
export function isSameOriginRequest(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site')
  if (site) return site === 'same-origin' || site === 'none'
  const origin = request.headers.get('origin')
  return !origin || origin === new URL(request.url).origin
}
