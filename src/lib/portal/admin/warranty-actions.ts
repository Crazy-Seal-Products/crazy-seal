'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { sendEmail } from '@/lib/email/gmail'
import { sendWarrantyRegistrationConfirmations } from '@/lib/email/warranty'
import { SUPPORT_PHONE } from '@/lib/pro/config'
import { certificateUrl } from '@/lib/warranty/certificate'
import { isSendableCustomerEmail } from '@/lib/warranty/legacy'
import { logStaffNote } from '@/lib/notes/staff-notes'
import type { ActionResult } from '@/components/portal/admin/controls'
import { requirePortalAdmin } from './auth'
import { clearAdminCache } from './cache'
import { CLAIM_STATUSES, photosOf, REGISTRATION_STATUSES, TRANSFER_STATUSES, type Registration } from './warranty'

const EMAIL_RE = /^[^\s@",()]+@[^\s@",()]+\.[^\s@",()]+$/

function done(): ActionResult {
  clearAdminCache()
  revalidatePath('/portal/admin/warranties', 'layout')
  return { ok: true }
}

async function updateRegistration(id: string, patch: Partial<Registration>): Promise<ActionResult> {
  await requirePortalAdmin('warranties')
  const { error } = await createAdminClient().from('warranty_registrations').update(patch).eq('id', id)
  return error ? { ok: false, error: 'Could not save' } : done()
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A registration's review: Approve, or Doesn't qualify ("flagged"), or back
 * to To review. Doesn't qualify needs the reason, whatever the way in (the
 * photo viewer, the registration's page, Curtis Live): it's saved first, as a
 * staff note on the registration, and the status changes only once the note
 * is saved (the note is taken back if the status can't be). Staff notes never
 * show to the customer or a contractor, and nothing is emailed.
 */
export async function setRegistrationStatus(id: string, status: string, reason?: string | null, via: 'admin' | 'curtis_live' = 'admin'): Promise<ActionResult> {
  if (!REGISTRATION_STATUSES.some((s) => s.key === status)) return { ok: false, error: 'Unknown status' }
  if (typeof id !== 'string' || !UUID_RE.test(id)) return { ok: false, error: 'Registration not found' }
  const why = typeof reason === 'string' ? reason.trim() : ''
  if (status !== 'flagged') return updateRegistration(id, { status })
  if (!why) return { ok: false, error: 'Say why it doesn’t qualify.' }
  if (why.length > 1000) return { ok: false, error: 'Keep the reason under 1,000 characters.' }

  const admin = await requirePortalAdmin('warranties')
  const db = createAdminClient()
  const { data: reg } = await db.from('warranty_registrations').select('name, email').eq('id', id).maybeSingle<{ name: string | null; email: string | null }>()
  if (!reg) return { ok: false, error: 'Registration not found' }
  const note = await logStaffNote({
    recordType: 'warranty',
    recordId: id,
    recordLabel: reg.name || reg.email || 'Warranty registration',
    kind: 'note',
    body: `Doesn’t qualify: ${why}`,
    followUpOn: null,
    author: { email: admin.email, name: admin.name },
    source: via === 'curtis_live' ? 'curtis_live' : 'admin',
  })
  if (!note.ok) return { ok: false, error: note.error }
  const { error } = await db.from('warranty_registrations').update({ status }).eq('id', id)
  if (error) {
    await db.from('staff_notes').delete().eq('id', note.note.id)
    return { ok: false, error: 'Could not save' }
  }
  return done()
}

/** Which photos are Before and which After, from the photo viewer (for photos the form didn't label). */
export async function updateRegistrationPhotos(
  id: string,
  patch: { before_photo_urls?: string[] | null; after_photo_urls?: string[] | null },
): Promise<ActionResult> {
  const clean = (v: string[] | null | undefined) => (v == null ? v : v.filter((u) => typeof u === 'string' && /^https?:\/\//.test(u)))
  return updateRegistration(id, {
    ...('before_photo_urls' in patch ? { before_photo_urls: clean(patch.before_photo_urls) ?? null } : {}),
    ...('after_photo_urls' in patch ? { after_photo_urls: clean(patch.after_photo_urls) ?? null } : {}),
  })
}

export async function saveInstaller(id: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const text = (k: string) => String(form.get(k) ?? '').trim() || null
  const installType = text('install_type')
  if (installType && installType !== 'diy' && installType !== 'contractor') return { ok: false, error: 'Unknown install type' }
  const email = text('installer_email')?.toLowerCase() ?? null
  if (email && !EMAIL_RE.test(email)) return { ok: false, error: 'Installer email looks wrong' }
  const r = await updateRegistration(id, {
    install_type: installType,
    installer_name: text('installer_name'),
    installer_phone: text('installer_phone'),
    installer_email: email,
  })
  return r.ok ? { ok: true, message: 'Saved' } : r
}

// ─── Contact / order corrections (the old site admin's "Edit" form) ───

function detailsReader(form: FormData) {
  return (k: string) => String(form.get(k) ?? '').trim() || null
}

/** Name and a valid email are required, as in the old site admin. */
function nameAndEmail(name: string | null, email: string | null): string | null {
  if (!name) return 'Name is required'
  if (!email || !EMAIL_RE.test(email)) return 'A valid email is required'
  return null
}

export async function saveRegistrationDetails(id: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const text = detailsReader(form)
  const email = text('email')?.toLowerCase() ?? null
  const invalid = nameAndEmail(text('name'), email)
  if (invalid) return { ok: false, error: invalid }
  const r = await updateRegistration(id, {
    name: text('name')!,
    email: email!,
    phone: text('phone'),
    order_number: text('order_number'),
    customer_details: text('customer_details'),
    experience_notes: text('experience_notes'),
    contractor_notes: text('contractor_notes'),
  })
  return r.ok ? { ok: true, message: 'Saved' } : r
}

export async function saveClaimDetails(id: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  await requirePortalAdmin('warranties')
  const text = detailsReader(form)
  const email = text('email')?.toLowerCase() ?? null
  const invalid = nameAndEmail(text('name'), email)
  if (invalid) return { ok: false, error: invalid }
  const { error } = await createAdminClient()
    .from('warranty_claims')
    .update({ name: text('name'), email, phone: text('phone'), order_number: text('order_number'), failure_description: text('failure_description') })
    .eq('id', id)
  if (error) return { ok: false, error: 'Could not save' }
  done()
  return { ok: true, message: 'Saved' }
}

export async function saveTransferDetails(id: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  await requirePortalAdmin('warranties')
  const text = detailsReader(form)
  const email = text('new_owner_email')?.toLowerCase() ?? null
  const invalid = nameAndEmail(text('new_owner_name'), email)
  if (invalid) return { ok: false, error: invalid }
  const original = text('original_owner_email')?.toLowerCase() ?? null
  if (original && !EMAIL_RE.test(original)) return { ok: false, error: 'Original owner email looks wrong' }
  const { error } = await createAdminClient()
    .from('warranty_transfers')
    .update({
      new_owner_name: text('new_owner_name'),
      new_owner_email: email,
      new_owner_phone: text('new_owner_phone'),
      original_owner_email: original,
      order_number: text('order_number'),
    })
    .eq('id', id)
  if (error) return { ok: false, error: 'Could not save' }
  done()
  return { ok: true, message: 'Saved' }
}

export async function resendWarrantyEmails(id: string): Promise<ActionResult> {
  await requirePortalAdmin('warranties')
  const { data } = await createAdminClient().from('warranty_registrations').select('*').eq('id', id).maybeSingle<Registration>()
  if (!data) return { ok: false, error: 'Registration not found' }
  if (!isSendableCustomerEmail(data.email)) return { ok: false, error: 'No customer email to send to' }
  try {
    const sent = await sendWarrantyRegistrationConfirmations({
      name: data.name,
      email: data.email,
      phone: data.phone,
      order_number: data.order_number,
      customer_details: data.customer_details,
      install_type: data.install_type,
      installer_name: data.installer_name,
      installer_phone: data.installer_phone,
      installer_email: data.installer_email,
      rating: data.rating,
      experience_notes: data.experience_notes,
      contractor_notes: data.contractor_notes,
      photo_urls: photosOf(data),
      certificate_url: certificateUrl(data.id),
    })
    return { ok: true, message: sent?.installer ? 'Sent to the customer and installer' : 'Sent to the customer' }
  } catch (err) {
    console.error('[portal/admin] resend warranty emails', err)
    return { ok: false, error: 'Email failed to send' }
  }
}

/** What the person who filed a claim is told when staff move it on. Submitted is the status it starts in, so it isn't sent. */
const CLAIM_EMAIL: Record<string, { subject: string; line: string }> = {
  in_review: { subject: 'We’re reviewing your warranty claim', line: 'Crazy Seal is reviewing your warranty claim. We’ll be in touch with what happens next.' },
  resolved: { subject: 'Your warranty claim is resolved', line: 'Your warranty claim has been resolved.' },
  denied: { subject: 'An update on your warranty claim', line: 'We’ve finished reviewing your warranty claim and weren’t able to approve it.' },
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/**
 * Saves a claim's status and notes. When the status moves to one the person
 * who filed it hasn't been emailed about (warranty_claims.notified_status,
 * which migration 032 keeps for this; 054 sets it for every claim that
 * existed before, so old claims aren't emailed), they get a short email. The
 * resolution notes are staff's own and are never sent. The column is claimed
 * before sending, so a second save or two staff at once don't send it twice,
 * and put back if the send fails.
 */
export async function saveClaim(id: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  await requirePortalAdmin('warranties')
  const status = String(form.get('status') ?? '')
  if (!CLAIM_STATUSES.some((s) => s.key === status)) return { ok: false, error: 'Unknown status' }
  const notes = String(form.get('resolution_notes') ?? '').trim() || null
  const db = createAdminClient()
  const { error } = await db.from('warranty_claims').update({ status, resolution_notes: notes, updated_at: new Date().toISOString() }).eq('id', id)
  if (error) return { ok: false, error: 'Could not save' }

  let emailed = false
  const mail = CLAIM_EMAIL[status]
  if (mail) {
    const { data: was } = await db.from('warranty_claims').select('notified_status').eq('id', id).maybeSingle<{ notified_status: string | null }>()
    const before = was?.notified_status ?? null
    let claim = db.from('warranty_claims').update({ notified_status: status }).eq('id', id).eq('status', status)
    claim = before === null ? claim.is('notified_status', null) : claim.eq('notified_status', before)
    const { data: claimed } = before === status ? { data: null } : await claim.select('name, email, order_number').maybeSingle<{ name: string | null; email: string | null; order_number: string | null }>()
    if (claimed?.email && isSendableCustomerEmail(claimed.email)) {
      const first = claimed.name?.trim().split(/\s+/)[0]
      try {
        await sendEmail({
          to: claimed.email,
          subject: `${mail.subject}${claimed.order_number ? ` (order ${claimed.order_number})` : ''}`,
          html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;max-width:600px"><p style="margin:0 0 12px">Hi${first ? ` ${esc(first)}` : ''},</p><p style="margin:0 0 12px">${esc(mail.line)}</p><p style="margin:0 0 12px">Questions? Reply to this email or call ${SUPPORT_PHONE}.</p><p style="margin-top:24px;color:#666;font-size:13px">Crazy Seal · ${SUPPORT_PHONE} · info@crazyseal.com</p></div>`,
          replyTo: 'info@crazyseal.com',
        })
        emailed = true
      } catch (err) {
        console.error('[portal/admin] claim status email', err)
        // Not sent: put the column back so the next save tries again.
        await db.from('warranty_claims').update({ notified_status: before }).eq('id', id).eq('notified_status', status)
      }
    }
  }
  done()
  return { ok: true, message: emailed ? 'Saved and emailed the customer' : 'Saved' }
}

export async function saveTransfer(id: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  await requirePortalAdmin('warranties')
  const status = String(form.get('status') ?? '')
  if (!TRANSFER_STATUSES.some((s) => s.key === status)) return { ok: false, error: 'Unknown status' }
  const notes = String(form.get('transfer_notes') ?? '').trim() || null
  const { error } = await createAdminClient().from('warranty_transfers').update({ status, transfer_notes: notes }).eq('id', id)
  if (error) return { ok: false, error: 'Could not save' }
  done()
  return { ok: true, message: 'Saved' }
}
