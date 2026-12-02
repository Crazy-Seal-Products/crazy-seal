/**
 * Helpers for putting what people typed into an HTML email.
 *
 * Every value that came from a form goes through escapeHtml before it is put
 * in a template, and every link through safeLink. Lead and warranty emails go
 * out from info@crazyseal.com, some of them to the address the visitor typed,
 * so unescaped text would let anyone send their own HTML (a fake invoice, a
 * phishing link) under Crazy Seal's name.
 */

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c])
}

/** The first word of a name, escaped: "Hi Dana,". */
export function firstNameHtml(name: unknown): string {
  const text = String(name ?? '').trim()
  return escapeHtml(text.split(/\s+/)[0] || text)
}

/** Hosts whose files Crazy Seal serves: the media CDN and the site itself. */
function ownHosts(): Set<string> {
  const hosts = new Set(['media.crazyseal.com', 'crazyseal.com', 'www.crazyseal.com'])
  for (const value of [process.env.NEXT_PUBLIC_CLOUDFRONT_URL, process.env.CLOUDFRONT_DOMAIN, process.env.NEXT_PUBLIC_SITE_URL]) {
    if (!value) continue
    try {
      hosts.add(new URL(value.includes('://') ? value : `https://${value}`).hostname.toLowerCase())
    } catch {
      // not a URL; ignore
    }
  }
  return hosts
}

/**
 * The URL when it is https on one of Crazy Seal's own hosts (or http on
 * localhost in development), else null. Photo links in emails only ever point
 * at uploads on the media CDN; anything else a form sent is dropped.
 */
export function ownUrl(url: unknown): string | null {
  if (typeof url !== 'string' || url.length > 2000) return null
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()
    const local = process.env.NODE_ENV !== 'production' && (host === 'localhost' || host === '127.0.0.1')
    if (parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:')) return null
    if (parsed.username || parsed.password) return null
    return ownHosts().has(host) || local ? parsed.href : null
  } catch {
    return null
  }
}

/** An <a> for one of Crazy Seal's own URLs, or '' when the URL isn't one. */
export function ownLink(url: unknown, label: string): string {
  const safe = ownUrl(url)
  return safe ? `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>` : ''
}

const ADDRESS = /^[^\s@,;:<>()[\]\\"]+@[^\s@,;:<>()[\]\\"]+\.[^\s@,;:<>()[\]\\"]+$/

/**
 * True for exactly one plain email address. No commas, semicolons, spaces,
 * angle brackets or line breaks, so a form field can never turn into a list
 * of recipients or an extra header.
 */
export function isSingleEmailAddress(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 254 && ADDRESS.test(value)
}
