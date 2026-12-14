import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import nodemailer from 'nodemailer'
import { escapeHtml, firstNameHtml, isSingleEmailAddress, ownLink } from './html'

const GMAIL_USER = 'info@crazyseal.com'
const FROM_NAME = 'CRAZY SEAL'
const NOTIFY_TO = process.env.LEAD_NOTIFICATION_EMAIL || 'info@crazyseal.com'

function createTransport() {
  return nodemailer.createTransport({
    service: 'gmail',
    auth: {
      type: 'OAuth2',
      user: GMAIL_USER,
      clientId: process.env.GMAIL_CLIENT_ID,
      clientSecret: process.env.GMAIL_CLIENT_SECRET,
      refreshToken: process.env.GMAIL_REFRESH_TOKEN,
    },
    connectionTimeout: 12_000,
    greetingTimeout: 12_000,
    socketTimeout: 25_000,
  })
}

/**
 * Local development only. With EMAIL_CAPTURE_DIR set, every email is written
 * to that folder as a JSON file and nothing is sent, so the forms can be
 * tried locally (where .env.local holds the real Gmail login) without
 * emailing customers or staff. It is ignored on Vercel, where it would mean
 * emails quietly not going out.
 */
let warnedCapture = false
function captureDir(): string | null {
  const dir = process.env.EMAIL_CAPTURE_DIR?.trim()
  if (!dir) return null
  if (process.env.VERCEL) {
    if (!warnedCapture) console.error('[Gmail] EMAIL_CAPTURE_DIR is set on Vercel and is being ignored: emails are sent normally.')
    warnedCapture = true
    return null
  }
  return dir
}

let captured = 0
function captureEmail(dir: string, message: { to: string; subject: string; html: string; replyTo?: string }) {
  mkdirSync(dir, { recursive: true })
  const messageId = `<captured-${Date.now()}-${++captured}@local>`
  writeFileSync(path.join(dir, `${Date.now()}-${String(captured).padStart(4, '0')}.json`), JSON.stringify({ messageId, at: new Date().toISOString(), ...message }, null, 2))
  console.log(`[Gmail] EMAIL_CAPTURE_DIR is set: email to ${message.to} written to ${dir}, not sent`)
  return { messageId }
}

/** Signs in to Gmail's SMTP server without sending anything (the health check). Throws when it can't. */
export async function verifyGmail(): Promise<void> {
  const transport = createTransport()
  try {
    await transport.verify()
  } finally {
    transport.close()
  }
}

function isRetryableMailError(err: unknown): boolean {
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code?: string }).code) : ''
  return ['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'EAI_AGAIN', 'ECONNRESET'].includes(code)
}

export interface EmailMessage {
  to: string | string[]
  subject: string
  html: string
  replyTo?: string
}

/** An email that can never be delivered as written (a bad address), so retrying it is pointless. */
export class UndeliverableEmailError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UndeliverableEmailError'
  }
}

/**
 * Sends one email through Gmail. Every recipient has to be a single plain
 * address: a value with a comma, a space or a line break is refused rather
 * than read as a list, so a form field can't add recipients. Reply-To is
 * dropped when it isn't one. Throws when Gmail refuses or can't be reached;
 * callers that must not lose the message queue it (src/lib/outbox).
 */
export async function sendEmail({ to, subject, html, replyTo }: EmailMessage, opts: { messageId?: string } = {}) {
  const recipients = (Array.isArray(to) ? to : [to]).map((address) => String(address ?? '').trim())
  if (!recipients.length || !recipients.every(isSingleEmailAddress)) {
    throw new UndeliverableEmailError('The recipient is not a single valid email address.')
  }
  // ".invalid" can never receive mail (RFC 2606): it's what View as demo logins use (src/lib/contractor/demo.ts).
  if (recipients.some((r) => /\.invalid$/i.test(r.trim()))) {
    throw new UndeliverableEmailError('The recipient is a demo address, which never receives email.')
  }
  const toList = recipients.join(', ')
  const safeReplyTo = replyTo && isSingleEmailAddress(replyTo.trim()) ? replyTo.trim() : undefined
  // Line breaks never belong in a subject; nodemailer folds them, this removes them.
  const cleanSubject = subject.replace(/[\r\n]+/g, ' ').slice(0, 300)
  const capture = captureDir()
  if (capture) return captureEmail(capture, { to: toList, subject: cleanSubject, html, replyTo: safeReplyTo })
  let lastError: unknown

  for (let attempt = 1; attempt <= 2; attempt++) {
    const transport = createTransport()
    try {
      const result = await transport.sendMail({
        from: `${FROM_NAME} <${GMAIL_USER}>`,
        to: toList,
        subject: cleanSubject,
        html,
        replyTo: safeReplyTo,
        // The same Message-ID for every try of one delivery: if a try that did go out is sent
        // again (the server stopped before it could record it), mail clients see one message.
        ...(opts.messageId ? { messageId: opts.messageId } : {}),
      })
      console.log(`[Gmail] Email sent to ${toList}: ${result.messageId}`)
      return result
    } catch (err) {
      lastError = err
      console.error(`[Gmail] Send attempt ${attempt} to ${toList} failed:`, err)
      if (!isRetryableMailError(err) || attempt === 2) throw err
      await new Promise((resolve) => setTimeout(resolve, 750 * attempt))
    } finally {
      transport.close()
    }
  }

  throw lastError
}

/** Markup built by this file (links it made itself), as opposed to text someone typed. */
interface TrustedHtml {
  html: string
}

/**
 * One row of a details table. `value` is text from a form and is always
 * escaped; pass { html } only for markup this file built (photoLinksHtml).
 */
function formatFieldRow(label: string, value: string | number | TrustedHtml | null | undefined): string {
  if (value == null || value === '') return ''
  const cell = typeof value === 'object' ? value.html : escapeHtml(value)
  if (!cell) return ''
  return `<tr><td style="padding:6px 12px;font-weight:600;color:#555;vertical-align:top;white-space:nowrap;">${escapeHtml(label)}</td><td style="padding:6px 12px;">${cell}</td></tr>`
}

function wrapFieldsTable(rows: string): string {
  return `<table style="border-collapse:collapse;width:100%;max-width:600px;font-family:Arial,sans-serif;font-size:14px;">${rows}</table>`
}

/** Links to uploaded photos. Only files on Crazy Seal's own hosts are linked (html.ts ownUrl). */
function photoLinksHtml(urls?: unknown[] | null, prefix = 'Photo'): TrustedHtml | undefined {
  if (!Array.isArray(urls) || !urls.length) return undefined
  const links = urls.map((url, i) => ownLink(url, `${prefix} ${i + 1}`)).filter(Boolean)
  return links.length ? { html: links.join(', ') } : undefined
}

// ---------------------------------------------------------------------------
// Contact / Quote (Lead) Notifications
// ---------------------------------------------------------------------------

interface LeadNotificationData {
  name: string
  email: string
  /** 'quote' = purchase lead, 'business' = dealer/pro network lead */
  lead_type?: string
  phone?: string
  street_address?: string
  city?: string
  state?: string
  zip_code?: string
  project_type?: string
  rv_length?: string
  square_footage?: string
  business_name?: string
  business_type?: string
  photo_urls?: string[]
  texting_consent?: boolean
  message?: string
  source_page?: string
}

function leadFieldRows(data: LeadNotificationData, includeMeta: boolean): string {
  return [
    formatFieldRow('Name', data.name),
    formatFieldRow('Email', data.email),
    formatFieldRow('Phone', data.phone),
    formatFieldRow('Street Address', data.street_address),
    formatFieldRow('City', data.city),
    formatFieldRow('State', data.state),
    formatFieldRow('ZIP Code', data.zip_code),
    formatFieldRow('Project Type', data.project_type),
    formatFieldRow('RV Length', data.rv_length ? `${data.rv_length} ft` : undefined),
    formatFieldRow('Square Footage', data.square_footage),
    formatFieldRow('Business Name', data.business_name),
    formatFieldRow('Business Type', data.business_type),
    formatFieldRow('Message', data.message),
    ...(includeMeta
      ? [
          formatFieldRow('Photos', photoLinksHtml(data.photo_urls)),
          formatFieldRow('Texting Consent', data.texting_consent ? 'Yes' : 'No'),
          formatFieldRow('Source Page', data.source_page),
        ]
      : []),
  ].filter(Boolean).join('')
}

function isDealerLead(data: LeadNotificationData): boolean {
  return data.lead_type === 'business'
}

/** The staff copy of a new lead, to the lead inbox. */
export function leadNotificationEmail(data: LeadNotificationData): EmailMessage {
  return {
    to: NOTIFY_TO,
    subject: isDealerLead(data)
      ? `New Dealer / Partner Lead — ${data.name}`
      : `New Purchase Lead — ${data.name}`,
    html: wrapFieldsTable(leadFieldRows(data, true)),
  }
}

export async function sendLeadNotification(data: LeadNotificationData) {
  await sendEmail(leadNotificationEmail(data))
}

/** The "we got your request" email to the address the visitor typed. */
export function leadAutoReplyEmail(data: LeadNotificationData): EmailMessage {
  const firstName = firstNameHtml(data.name)

  const intro = isDealerLead(data)
    ? `<p>Thank you for your interest in partnering with Crazy Seal!</p>
       <p>A member of our team will reach out shortly to talk about the dealer program, ways to earn, and how we support our partners. Please check your spam folder if you do not see a reply within 24 hours.</p>`
    : `<p>Thank you for contacting Crazy Seal!</p>
       <p>You're one step closer to a seamless roofing system backed by our 50 year warranty. One of our specialists will reach out as soon as possible. Please check your spam folder if you do not see a reply within 24 hours.</p>`

  return {
    to: data.email,
    subject: isDealerLead(data)
      ? "We've Received Your Dealer Inquiry!"
      : "We've Received Your Request — A Specialist Will Be In Touch!",
    html: `
      <div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#333;max-width:600px;">
        <p>Hi ${firstName},</p>
        ${intro}
        <p>You can also give us a call if you have any questions: <strong>(800) 963-0131</strong> (M-F 9AM-6PM EST).</p>
        <p>Have a wonderful day!</p>
        <hr style="border:none;border-top:1px solid #ddd;margin:24px 0;" />
        <p style="font-size:12px;color:#888;margin-bottom:8px;">Your submission:</p>
        ${wrapFieldsTable(leadFieldRows(data, false))}
      </div>
    `,
  }
}

export async function sendLeadAutoReply(data: LeadNotificationData) {
  await sendEmail(leadAutoReplyEmail(data))
}

// ---------------------------------------------------------------------------
// Warranty Notifications (registration / transfer / claim)
// ---------------------------------------------------------------------------

interface WarrantyNotificationData {
  kind: 'registration' | 'transfer' | 'claim'
  name: string
  email: string
  fields: Record<string, string | null | undefined>
  photo_urls?: string[]
  before_photo_urls?: string[]
  after_photo_urls?: string[]
  /** Signed link to the online warranty certificate (registrations only) */
  certificate_url?: string
}

const WARRANTY_SUBJECTS = {
  registration: 'New Warranty Registration',
  transfer: 'New Warranty Transfer Request',
  claim: 'New Warranty Claim',
} as const

/** The staff copy of a warranty registration, transfer or claim. Reply goes to the customer. */
export function warrantyNotificationEmail(data: WarrantyNotificationData): EmailMessage {
  const rows = [
    formatFieldRow('Name', data.name),
    formatFieldRow('Email', data.email),
    ...Object.entries(data.fields).map(([label, value]) => formatFieldRow(label, value)),
    formatFieldRow('Before Photos', photoLinksHtml(data.before_photo_urls, 'Before')),
    formatFieldRow('After Photos', photoLinksHtml(data.after_photo_urls, 'After')),
    formatFieldRow(
      'Photos',
      data.before_photo_urls?.length || data.after_photo_urls?.length
        ? undefined
        : photoLinksHtml(data.photo_urls),
    ),
  ].filter(Boolean).join('')

  return {
    to: NOTIFY_TO,
    subject: WARRANTY_SUBJECTS[data.kind],
    html: wrapFieldsTable(rows),
    replyTo: data.email,
  }
}

export async function sendWarrantyNotification(data: WarrantyNotificationData) {
  await sendEmail(warrantyNotificationEmail(data))
}

const WARRANTY_REPLY_COPY = {
  registration: {
    subject: 'Your Crazy Seal Warranty Registration Was Received!',
    body: `<p>Congratulations! We've received your warranty registration and photos. Once reviewed, your application is covered by our 50 year warranty.</p>
           <p>Keep your order number handy for any future correspondence.</p>`,
  },
  transfer: {
    subject: "We've Received Your Warranty Transfer Request",
    body: `<p>We've received your warranty transfer request and our team will process it shortly. We'll reach out if we need any additional information.</p>`,
  },
  claim: {
    subject: "We've Received Your Warranty Claim",
    body: `<p>We're sorry you're having an issue! Our team has received your warranty claim and will be in touch as soon as possible to make it right.</p>`,
  },
} as const

/**
 * A set-password link for a Crazy Seal Admin login, from "Forgot your password?".
 * New staff use the same form to choose their first password.
 */
export async function sendStaffPasswordLink(email: string, name: string | null, url: string, validMinutes: number) {
  const safeFirst = firstNameHtml(name) || 'there'
  await sendEmail({
    to: email,
    subject: 'Set your Crazy Seal Admin password',
    html: `
      <div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1f2937;max-width:600px;">
        <div style="background:#003365;color:#fff;padding:20px 24px;border-radius:12px 12px 0 0;">
          <p style="margin:0;font-size:11px;letter-spacing:0.16em;text-transform:uppercase;color:#F9EA1C;font-weight:bold;">Crazy Seal Admin</p>
          <h1 style="margin:8px 0 0;font-size:22px;">Set your password</h1>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:24px;border-radius:0 0 12px 12px;">
          <p>Hi ${safeFirst},</p>
          <p>Use the button below to choose your password for the Crazy Seal Admin. The link works once and expires in ${validMinutes} minutes.</p>
          <p style="margin:28px 0;">
            <a href="${escapeHtml(url)}" target="_blank"
               style="display:inline-block;background:#5BA411;color:#fff;font-weight:bold;padding:12px 24px;border-radius:8px;text-decoration:none;">
              Set my password
            </a>
          </p>
          <p style="font-size:12px;color:#9ca3af;">If you didn't ask for this, you can ignore it. Nothing changes until the link is used.</p>
        </div>
      </div>
    `,
  })
}

export async function sendProMagicLink(email: string, url: string) {
  await sendEmail({
    to: email,
    subject: 'Your Crazy Seal Pro Portal sign-in link',
    html: `
      <div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#333;max-width:600px;">
        <div style="background:#00152b;color:#fff;padding:20px 24px;border-radius:12px 12px 0 0;">
          <p style="margin:0;font-size:11px;letter-spacing:0.16em;text-transform:uppercase;color:#F9EA1C;font-weight:bold;">Crazy Seal Pro Portal</p>
          <h1 style="margin:8px 0 0;font-size:22px;">You're in</h1>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:24px;border-radius:0 0 12px 12px;">
          <p>Tap the button below to open your orders, warranties, and tools. This link expires in 20 minutes.</p>
          <p style="margin:28px 0;">
            <a href="${escapeHtml(url)}" target="_blank"
               style="display:inline-block;background:#5BA411;color:#fff;font-weight:bold;padding:12px 24px;border-radius:8px;text-decoration:none;">
              Open your portal
            </a>
          </p>
          <p style="font-size:12px;color:#888;">If you didn't ask for this email, you can ignore it.</p>
          <p style="font-size:12px;color:#888;">Questions? Call (800) 963-0131 (M–F 9AM–6PM EST).</p>
        </div>
      </div>
    `,
  })
}

export async function sendProSignupLink(email: string, url: string) {
  await sendEmail({
    to: email,
    subject: 'Finish creating your Crazy Seal Pro Portal account',
    html: `
      <div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#333;max-width:600px;">
        <div style="background:#00152b;color:#fff;padding:20px 24px;border-radius:12px 12px 0 0;">
          <p style="margin:0;font-size:11px;letter-spacing:0.16em;text-transform:uppercase;color:#F9EA1C;font-weight:bold;">Crazy Seal Pro Portal</p>
          <h1 style="margin:8px 0 0;font-size:22px;">Choose your password</h1>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:24px;border-radius:0 0 12px 12px;">
          <p>Tap the button below to choose a password and open your orders, warranties, and tools. This link expires in 20 minutes.</p>
          <p style="margin:28px 0;">
            <a href="${escapeHtml(url)}" target="_blank"
               style="display:inline-block;background:#5BA411;color:#fff;font-weight:bold;padding:12px 24px;border-radius:8px;text-decoration:none;">
              Choose a password
            </a>
          </p>
          <p style="font-size:12px;color:#888;">If you didn't ask for this email, you can ignore it.</p>
          <p style="font-size:12px;color:#888;">Questions? Call (800) 963-0131 (M–F 9AM–6PM EST).</p>
        </div>
      </div>
    `,
  })
}

export async function sendProPasswordReset(email: string, url: string) {
  await sendEmail({
    to: email,
    subject: 'Reset your Crazy Seal Pro Portal password',
    html: `
      <div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#333;max-width:600px;">
        <div style="background:#00152b;color:#fff;padding:20px 24px;border-radius:12px 12px 0 0;">
          <p style="margin:0;font-size:11px;letter-spacing:0.16em;text-transform:uppercase;color:#F9EA1C;font-weight:bold;">Crazy Seal Pro Portal</p>
          <h1 style="margin:8px 0 0;font-size:22px;">Reset your password</h1>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:24px;border-radius:0 0 12px 12px;">
          <p>Tap the button below to choose a new password. This link expires in 20 minutes.</p>
          <p style="margin:28px 0;">
            <a href="${escapeHtml(url)}" target="_blank"
               style="display:inline-block;background:#5BA411;color:#fff;font-weight:bold;padding:12px 24px;border-radius:8px;text-decoration:none;">
              Set a new password
            </a>
          </p>
          <p style="font-size:12px;color:#888;">If you didn't ask for this email, you can ignore it.</p>
          <p style="font-size:12px;color:#888;">Questions? Call (800) 963-0131 (M–F 9AM–6PM EST).</p>
        </div>
      </div>
    `,
  })
}

/** The "we got it" email to the address on the warranty form. */
export function warrantyAutoReplyEmail(data: WarrantyNotificationData): EmailMessage {
  const firstName = firstNameHtml(data.name)
  const copy = WARRANTY_REPLY_COPY[data.kind]

  const certificateBlock = data.certificate_url
    ? `<p style="margin:24px 0;">
         <a href="${escapeHtml(data.certificate_url)}" target="_blank"
            style="display:inline-block;background:#003365;color:#fff;font-weight:bold;padding:12px 24px;border-radius:8px;text-decoration:none;">
           View Your Warranty Certificate
         </a>
       </p>
       <p style="font-size:12px;color:#888;">Save or bookmark this link — you can view and print your certificate any time.</p>`
    : ''

  return {
    to: data.email,
    subject: copy.subject,
    html: `
      <div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#333;max-width:600px;">
        <p>Hi ${firstName},</p>
        ${copy.body}
        ${certificateBlock}
        <p>Questions? Call us at <strong>(800) 963-0131</strong> (M-F 9AM-6PM EST) or reply to this email.</p>
        <p>— The Crazy Seal Team</p>
      </div>
    `,
  }
}

export async function sendWarrantyAutoReply(data: WarrantyNotificationData) {
  await sendEmail(warrantyAutoReplyEmail(data))
}
