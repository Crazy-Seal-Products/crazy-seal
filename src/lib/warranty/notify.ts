import { warrantyAutoReplyEmail, warrantyNotificationEmail, type EmailMessage } from '@/lib/email/gmail'
import {
  approvedCustomerEmail,
  approvedInstallerEmail,
  customerConfirmationEmail,
  infoRequestCustomerEmail,
  infoRequestInstallerEmail,
  installerConfirmationEmail,
  receivedCustomerEmail,
  type InfoRequestMail,
  type WarrantyMailInput,
  type WarrantyRegistrationMailInput,
} from '@/lib/email/warranty'
import type { OutboxJob, OutboxSubject } from '@/lib/outbox'

/**
 * The emails a warranty form sends, as outbox jobs (src/lib/outbox): the
 * staff copy to the lead inbox, and the confirmation to the customer (plus
 * the installer's copy of a registration). Each is queued before the form's
 * response and retried until it goes, so a Gmail hiccup no longer means a
 * customer never gets their certificate link.
 */

type Notification = Parameters<typeof warrantyNotificationEmail>[0]

/** `tag` makes the key one step's own (an approval, a request), so a later step can email again. */
function emailJob(topic: string, subject: OutboxSubject, message: EmailMessage, tag?: string): OutboxJob {
  return { kind: 'email', topic, dedupeKey: `${subject.table}:${subject.id}:${topic}${tag ? `:${tag}` : ''}`, subject, payload: message }
}

/** A registration from the public form: staff copy, the branded customer confirmation, and the installer's copy. */
export function registrationJobs(id: string, notification: Notification, confirmation: WarrantyRegistrationMailInput): OutboxJob[] {
  const subject: OutboxSubject = { table: 'warranty_registrations', id }
  const jobs = [
    emailJob('warranty.notification', subject, warrantyNotificationEmail(notification)),
    emailJob('warranty.confirmation', subject, customerConfirmationEmail(confirmation)),
  ]
  const installer = installerConfirmationEmail(confirmation)
  if (installer) jobs.push(emailJob('warranty.installer_copy', subject, installer))
  return jobs
}

/** A registration, claim or transfer with the short "we received it" reply: staff copy and that reply. */
export function receivedJobs(table: OutboxSubject['table'], id: string, notification: Notification, certificateUrl?: string): OutboxJob[] {
  const subject: OutboxSubject = { table, id }
  return [
    emailJob('warranty.notification', subject, warrantyNotificationEmail(notification)),
    emailJob(
      'warranty.auto_reply',
      subject,
      warrantyAutoReplyEmail({ kind: notification.kind, name: notification.name, email: notification.email, fields: {}, certificate_url: certificateUrl }),
    ),
  ]
}

// ─── The warranty review (migration 060) ───

const registration = (id: string): OutboxSubject => ({ table: 'warranty_registrations', id })

/**
 * A registration under review, on submission: the staff copy and the customer's "we received it,
 * our team is reviewing it". No certificate, and no installer copy (that comes with the approval).
 */
export function reviewReceivedJobs(id: string, notification: Notification, mail: WarrantyMailInput): OutboxJob[] {
  return [
    emailJob('warranty.notification', registration(id), warrantyNotificationEmail(notification)),
    emailJob('warranty.received', registration(id), receivedCustomerEmail(mail)),
  ]
}

/**
 * The approval: the customer's certificate email, plus the installer's copy when there's a separate
 * installer address. That includes a contractor who filed it in the portal (their account's email
 * is the installer's unless they typed another): decided 2026-12-10.
 */
export function approvedJobs(id: string, mail: WarrantyRegistrationMailInput, tag: string, opts: { portal?: boolean } = {}): OutboxJob[] {
  const jobs = [emailJob('warranty.approved', registration(id), approvedCustomerEmail(mail), tag)]
  const installer = approvedInstallerEmail(mail, opts)
  if (installer) jobs.push(emailJob('warranty.approved_installer', registration(id), installer, tag))
  return jobs
}

/** "We need a little more": to the customer, and to the installer (who usually took the photos). */
export function infoRequestJobs(id: string, mail: WarrantyMailInput, request: InfoRequestMail, tag: string): OutboxJob[] {
  const jobs = [emailJob('warranty.info_request', registration(id), infoRequestCustomerEmail(mail, request), tag)]
  const installer = infoRequestInstallerEmail(mail, request)
  if (installer) jobs.push(emailJob('warranty.info_request_installer', registration(id), installer, tag))
  return jobs
}

/** The customer (or contractor) added what was asked for: the staff copy, so the inbox knows too. */
export function updatedJobs(id: string, notification: Notification, tag: string): OutboxJob[] {
  const message = warrantyNotificationEmail(notification)
  return [emailJob('warranty.updated', registration(id), { ...message, subject: `Warranty Registration Updated — ${notification.name}` }, tag)]
}
