/**
 * Field rules for the brand studio's save (brand-actions.ts, a server-action
 * file, which may export only async functions). Plain module.
 */

/**
 * Their own website as stored: an http(s) address, https:// added when they typed just the
 * domain. Undefined when it isn't a web address (a typo, an email, a script).
 */
export function normalizeWebsite(v: unknown): string | null | undefined {
  const raw = String(v ?? '').trim()
  if (!raw) return null
  if (raw.length > 200 || /\s/.test(raw)) return undefined
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`
  try {
    const url = new URL(withScheme)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
    if (url.username || url.password || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(url.hostname)) return undefined
    // Just the domain stays as typed (no trailing slash added).
    return url.pathname === '/' && !url.search && !url.hash ? `${url.protocol}//${url.host}` : url.toString()
  } catch {
    return undefined
  }
}

/** A read or write PostgREST refused because contractors.website isn't there yet (067 not applied). */
export function missingWebsiteColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return (error.code === '42703' || error.code === 'PGRST204' || /column/i.test(error.message ?? '')) && /website/.test(error.message ?? '')
}

/** The hosts the logo upload puts files on: the media CDN (see /api/portal/brand/logo). */
function mediaHosts(): Set<string> {
  const hosts = new Set(['media.crazyseal.com'])
  if (process.env.CLOUDFRONT_DOMAIN) hosts.add(process.env.CLOUDFRONT_DOMAIN.toLowerCase())
  try {
    if (process.env.NEXT_PUBLIC_CLOUDFRONT_URL) hosts.add(new URL(process.env.NEXT_PUBLIC_CLOUDFRONT_URL).hostname.toLowerCase())
  } catch {
    // Not an address: the upload couldn't have used it either.
  }
  return hosts
}

/** Whether a logo address is a file the logo upload made: https, on the media CDN. */
export function isUploadedLogo(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && !u.port && !u.username && !u.password && mediaHosts().has(u.hostname.toLowerCase())
  } catch {
    return false
  }
}
