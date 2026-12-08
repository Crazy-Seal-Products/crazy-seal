import { createHmac, timingSafeEqual } from 'crypto'

/**
 * Signed links for the warranty certificate page
 * (/print/warranty-certificate/[id]) — replaces the old Gravity PDF
 * "generate a PDF from the entry" flow. The HMAC keeps certificate URLs
 * shareable but not guessable/enumerable.
 */

function secret(): string {
  return process.env.PDF_SECRET || process.env.SUPABASE_SECRET_KEY || ''
}

function sign(registrationId: string, key: string): string {
  return createHmac('sha256', key).update(`warranty-certificate:${registrationId}`).digest('hex').slice(0, 32)
}

export function certificateToken(registrationId: string): string {
  return sign(registrationId, secret())
}

/**
 * True for a link signed with the current secret, or with the one before it.
 *
 * A certificate link never expires, so the only way to revoke links that got
 * out (the old /pdf/ redirect handed them to anyone; analytics stored them)
 * is to change PDF_SECRET, which on its own would break every link ever
 * emailed. PDF_SECRET_PREVIOUS makes that a two-step change: set the new
 * PDF_SECRET and move the old value to PDF_SECRET_PREVIOUS, and old links
 * keep working while new emails carry new ones; remove PDF_SECRET_PREVIOUS
 * when ready and the old links stop. Customers get a fresh link any time
 * from /warranty/certificate/.
 */
export function verifyCertificateToken(registrationId: string, token: string | undefined | null): boolean {
  if (!token || !secret()) return false
  const provided = Buffer.from(token)
  const matches = (key: string) => {
    const expected = Buffer.from(sign(registrationId, key))
    return expected.length === provided.length && timingSafeEqual(expected, provided)
  }
  const previous = process.env.PDF_SECRET_PREVIOUS
  return matches(secret()) || Boolean(previous && matches(previous))
}

/** The page's own address (the site's pages end in a slash, so the link opens without a redirect). */
export function certificatePath(registrationId: string): string {
  return `/print/warranty-certificate/${registrationId}/?t=${certificateToken(registrationId)}`
}

export function certificateUrl(registrationId: string): string {
  const base = (process.env.NEXT_PUBLIC_SITE_URL || 'https://crazyseal.com').replace(/\/$/, '')
  return `${base}${certificatePath(registrationId)}`
}

// ─── The "add photos and details" page (/warranty/more-info/[id]) ───
//
// When a reviewer asks for more, the customer and installer get a link to a page where they can add
// photos and details without signing in. It's signed the same way as the certificate link (and
// rotates with PDF_SECRET the same way), under its own purpose, so one link can't stand in for the
// other. The page takes additions only while the registration is waiting on them (status flagged).

function signMoreInfo(registrationId: string, key: string): string {
  return createHmac('sha256', key).update(`warranty-more-info:${registrationId}`).digest('hex').slice(0, 32)
}

export function moreInfoToken(registrationId: string): string {
  return signMoreInfo(registrationId, secret())
}

export function verifyMoreInfoToken(registrationId: string, token: string | undefined | null): boolean {
  if (!token || !secret()) return false
  const provided = Buffer.from(token)
  const matches = (key: string) => {
    const expected = Buffer.from(signMoreInfo(registrationId, key))
    return expected.length === provided.length && timingSafeEqual(expected, provided)
  }
  const previous = process.env.PDF_SECRET_PREVIOUS
  return matches(secret()) || Boolean(previous && matches(previous))
}

export function moreInfoPath(registrationId: string): string {
  return `/warranty/more-info/${registrationId}/?t=${moreInfoToken(registrationId)}`
}

export function moreInfoUrl(registrationId: string): string {
  const base = (process.env.NEXT_PUBLIC_SITE_URL || 'https://crazyseal.com').replace(/\/$/, '')
  return `${base}${moreInfoPath(registrationId)}`
}

/** The registration's page in the admin, for the staff emails. */
export function adminReviewUrl(registrationId: string): string {
  const base = (process.env.NEXT_PUBLIC_SITE_URL || 'https://crazyseal.com').replace(/\/$/, '')
  return `${base}/portal/admin/warranties/${registrationId}/`
}
