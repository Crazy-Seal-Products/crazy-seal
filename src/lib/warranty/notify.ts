import { warrantyAutoReplyEmail, warrantyNotificationEmail, type EmailMessage } from '@/lib/email/gmail'
import { customerConfirmationEmail, installerConfirmationEmail, type WarrantyRegistrationMailInput } from '@/lib/email/warranty'
import type { OutboxJob, OutboxSubject } from '@/lib/outbox'

/**
 * The emails a warranty form sends, as outbox jobs (src/lib/outbox): the
 * staff copy to the lead inbox, and the confirmation to the customer (plus
 * the installer's copy of a registration). Each is queued before the form's
 * response and retried until it goes, so a Gmail hiccup no longer means a
 * customer never gets their certificate link.
 */

type Notification = Parameters<typeof warrantyNotificationEmail>[0]

function emailJob(topic: string, subject: OutboxSubject, message: EmailMessage): OutboxJob {
  return { kind: 'email', topic, dedupeKey: `${subject.table}:${subject.id}:${topic}`, subject, payload: message }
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
