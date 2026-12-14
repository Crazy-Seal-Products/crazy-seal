import { randomUUID } from 'node:crypto'
import type { EmailMessage } from '@/lib/email/gmail'
import { escapeHtml, firstNameHtml } from '@/lib/email/html'
import { flush, queue, type OutboxJob } from '@/lib/outbox'
import { overLimit } from '@/lib/security/rate-limit'
import { createAdminClient } from '@/lib/supabase/admin'
import { certificateUrl, moreInfoUrl } from './certificate'
import { isSendableCustomerEmail } from './legacy'
import { certificateLinkTag, certificateOpens, reviewIsOn } from './review'

/**
 * "Email me my warranty certificate": the replacement for the old
 * /pdf/<feed>/<entry number>/ links.
 *
 * Those links looked the entry number up and redirected straight to the
 * signed certificate, and entry numbers run 1, 2, 3…, so anyone could page
 * through every imported registration (name, email, phone, order number,
 * photos). Now a certificate link is only ever sent to the address the
 * registration was made with: the visitor types that address, and if a
 * registration has it (and, when they came from an old link, that entry
 * number), the signed link is emailed there.
 *
 * The page answers the same way whether or not anything matched, and the
 * lookup runs after the response, so neither the words nor the timing say
 * whether an entry number or an email is on file.
 */

interface Row {
  id: string
  name: string | null
  email: string
  order_number: string | null
  created_at: string | null
  status?: string | null
  review_required?: boolean | null
}

/** One email per address per day at most, however many times the form is sent. */
const PER_EMAIL_PER_DAY = { max: 2, windowSeconds: 86_400 }

/** More than any inbox has (11 when checked); one email lists them all. */
const MAX_CERTIFICATES = 100

/**
 * The answer when every registration on the address is still under the warranty review (migration
 * 060): it's being reviewed, the certificate comes once it's approved, and, where the reviewer asked
 * for more, the link to add it. No time is given.
 */
function reviewingEmail(to: string, rows: Row[]): EmailMessage {
  const first = firstNameHtml(rows[0].name) || 'there'
  const orders = rows.map((r) => r.order_number).filter(Boolean) as string[]
  const forOrders = orders.length ? ` for order${orders.length > 1 ? 's' : ''} ${orders.map((o) => `<strong>${escapeHtml(o)}</strong>`).join(', ')}` : ''
  const asked = rows
    .filter((r) => r.status === 'flagged')
    .map(
      (r) => `<p style="margin:20px 0;">
        ${r.order_number ? `<span style="display:block;font-size:13px;color:#555;margin-bottom:8px;">Order ${escapeHtml(r.order_number)}</span>` : ''}
        <a href="${escapeHtml(moreInfoUrl(r.id))}" target="_blank" rel="noopener noreferrer"
           style="display:inline-block;background:#5BA411;color:#ffffff;font-weight:bold;padding:12px 24px;border-radius:8px;text-decoration:none;">
          Add Photos and Details
        </a>
      </p>`,
    )
    .join('')
  return {
    to,
    subject: 'Your Crazy Seal warranty is being reviewed',
    html: `
      <div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#333;max-width:600px;">
        <p>Hi ${first},</p>
        <p>You asked for your Crazy Seal 50-year warranty certificate. We received your warranty registration${forOrders}, and our warranty team is reviewing it. Once it’s approved, we’ll email you your certificate.</p>
        ${asked ? `<p>Our team asked for a little more before it can be approved. You can add it here:</p>${asked}` : ''}
        <p style="font-size:12px;color:#888;">If you didn’t ask for this, you can ignore it.</p>
        <p>Questions? Call us at <strong>(800) 963-0131</strong> (M-F 9AM-6PM EST) or reply to this email.</p>
        <p>— The Crazy Seal Team</p>
      </div>
    `,
  }
}

function linkEmail(to: string, rows: Row[], reviewing = 0): EmailMessage {
  const first = firstNameHtml(rows[0].name) || 'there'
  const items = rows
    .map((r) => {
      const label = [r.order_number ? `Order ${r.order_number}` : null, r.created_at ? `registered ${new Date(r.created_at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}` : null].filter(Boolean).join(', ')
      return `<p style="margin:20px 0;">
        ${label ? `<span style="display:block;font-size:13px;color:#555;margin-bottom:8px;">${escapeHtml(label)}</span>` : ''}
        <a href="${escapeHtml(certificateUrl(r.id))}" target="_blank" rel="noopener noreferrer"
           style="display:inline-block;background:#5BA411;color:#ffffff;font-weight:bold;padding:12px 24px;border-radius:8px;text-decoration:none;">
          View Your Warranty Certificate
        </a>
      </p>`
    })
    .join('')
  return {
    to,
    subject: 'Your Crazy Seal warranty certificate',
    html: `
      <div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#333;max-width:600px;">
        <p>Hi ${first},</p>
        <p>You asked for your Crazy Seal 50-year warranty certificate. ${rows.length > 1 ? 'Here are the certificates registered with this email address:' : 'Here it is:'}</p>
        ${items}
        ${reviewing ? `<p>Our warranty team is still reviewing ${reviewing === 1 ? 'one more registration' : `${reviewing} more registrations`} for this address. We’ll email ${reviewing === 1 ? 'its certificate once it’s' : 'each certificate once it’s'} approved.</p>` : ''}
        <p style="font-size:12px;color:#888;">Save or bookmark ${rows.length > 1 ? 'these links' : 'this link'}: you can view and print your certificate any time. If you didn’t ask for this, you can ignore it.</p>
        <p>Questions? Call us at <strong>(800) 963-0131</strong> (M-F 9AM-6PM EST) or reply to this email.</p>
        <p>— The Crazy Seal Team</p>
      </div>
    `,
  }
}

/**
 * Emails the certificate link(s) for registrations made with `email` to that
 * address. `entryId` (the old Gravity Forms entry number, from an old /pdf/
 * link) narrows the email to that one certificate when it belongs to this
 * address; when it doesn't (a mistyped link, or someone else's), the address
 * still gets its own certificates and nothing about the number. When every
 * registration on the address is still under the warranty review, the email
 * says so instead (and links to add what a reviewer asked for). One marked Not
 * approved is left out (the sales rep tells the customer). Returns how
 * many registrations were in the email (0 when the address has none, or has
 * had its emails for today). Never throws.
 */
export async function sendCertificateLinks({ email, entryId }: { email: string; entryId?: number | null }): Promise<number> {
  try {
    const address = email.trim().toLowerCase()
    if (!isSendableCustomerEmail(address)) return 0

    const db = createAdminClient()
    // Under the warranty review (migration 060) only approved certificates are sent: one still being
    // reviewed is emailed by the review itself once it's approved. If that's all the address has, it
    // hears that it's being reviewed instead of nothing.
    const reviewOn = await reviewIsOn()
    const registrations = async (entry: number | null): Promise<Row[]> => {
      // Exact address, any case (older registrations were saved as typed). PostgREST reads * as a
      // wildcard in a pattern, so such an address can't be looked up this way; it has none on file.
      if (address.includes('*')) return []
      let query = db.from('warranty_registrations').select(`id, name, email, order_number, created_at, status${reviewOn ? ', review_required' : ''}`).ilike('email', address.replace(/[\\%_]/g, '\\$&'))
      if (entry) query = query.eq('gf_entry_id', entry)
      // Every certificate for the address (the most any inbox has is 11), newest first.
      const { data, error } = await query.order('created_at', { ascending: false }).limit(MAX_CERTIFICATES)
      if (error) throw new Error(error.message)
      return ((data ?? []) as unknown as Row[]).filter((r) => r.email?.trim().toLowerCase() === address)
    }
    let found = entryId ? await registrations(entryId) : []
    if (!found.length) found = await registrations(null)
    const rows = found.filter((r) => certificateOpens(r.status, reviewOn, r.review_required))
    // One marked Not approved isn't mentioned at all: the sales rep tells the customer (decided
    // 2026-12-10). An address with nothing else gets no email, as one with no registration.
    const reviewing = found.filter((r) => !certificateOpens(r.status, reviewOn, r.review_required) && r.status !== 'not_approved')
    if (!rows.length && !reviewing.length) return 0

    // At most two emails a day to an address, counted only for addresses that do have a
    // registration (so the limit can't be used to probe), and only for emails that are going or
    // went: one that is still waiting to go answers a repeat request instead of a second email,
    // and one that gave up doesn't count.
    const tag = certificateLinkTag(address)
    const since = new Date(Date.now() - PER_EMAIL_PER_DAY.windowSeconds * 1000).toISOString()
    const recent = await db.from('outbox').select('status').ilike('dedupe_key', `${tag}%`).gte('created_at', since)
    if (recent.error) {
      // No outbox yet (migration 039): the shared counter, as before.
      if (await overLimit('certificate-link', `email:${address}`, PER_EMAIL_PER_DAY)) return 0
    } else {
      const live = ((recent.data ?? []) as { status: string }[]).filter((r) => ['pending', 'sending', 'sent'].includes(r.status))
      if (live.some((r) => r.status !== 'sent')) return rows.length || reviewing.length
      if (live.length >= PER_EMAIL_PER_DAY.max) return 0
    }

    // The certificates there are, or (when every one is still being reviewed) where they stand. The
    // second carries no certificate link, so it has its own topic.
    const job: OutboxJob = rows.length
      ? { kind: 'email', topic: 'warranty.certificate_link', dedupeKey: `${tag}${randomUUID()}`, subject: { table: 'warranty_registrations', id: rows[0].id }, payload: linkEmail(address, rows, reviewing.length) }
      : { kind: 'email', topic: 'warranty.review_status', dedupeKey: `${tag}${randomUUID()}`, subject: { table: 'warranty_registrations', id: reviewing[0].id }, payload: reviewingEmail(address, reviewing) }
    await flush(await queue([job]))
    return rows.length || reviewing.length
  } catch (err) {
    console.error('[warranty] certificate link request failed', err)
    return 0
  }
}

/** What the page says every time, whatever was or wasn't found. */
export const CERTIFICATE_REQUEST_ANSWER =
  'If a warranty is registered with that email address, we’ve emailed it there: the certificate link, or, if our team is still reviewing it, where it stands. It can take a few minutes; check your spam folder too.'
