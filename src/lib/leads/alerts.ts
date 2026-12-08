import type { EmailMessage } from '@/lib/email/gmail'
import { escapeHtml, isSingleEmailAddress } from '@/lib/email/html'
import type { OutboxJob } from '@/lib/outbox'
import { allStaff } from '@/lib/portal/admin/lead-owners'
import { getLeadSettings } from '@/lib/portal/admin/lead-settings'
import { normalizeRole } from '@/lib/portal/admin/sections'

/**
 * Alerts to Crazy Seal's sales reps (Leads > Settings, migration 058):
 *   - a new lead from the website: every active Sales rep, when alerts are on
 *     (off until an admin turns them on), for quote leads or for all of them;
 *   - a lead someone else assigned to them, when that email is turned on.
 *     They always see it in the admin too.
 * Email is the only channel built. The channel is a setting so text messages
 * can be added later; until then a "text" setting sends nothing and says so
 * in the log.
 *
 * Alerts are outbox jobs (src/lib/outbox), queued with the lead itself, so a
 * Gmail hiccup is retried and never holds up or loses the lead. Working out
 * who gets one never throws: a failure means no alert, logged.
 */

const SITE = () => (process.env.NEXT_PUBLIC_SITE_URL || 'https://crazyseal.com').replace(/\/$/, '')

export interface AlertRecipient {
  staffId: string
  email: string
  name: string
}

export interface AlertLead {
  id: string
  name: string
  email?: string | null
  phone?: string | null
  /** 'quote', 'business' or anything else (a contact message). */
  leadType: string
  /** A few words on what they want ("2019 Jayco · 32 ft"). */
  interest?: string | null
  /** Where it came from ("Website quote builder"). */
  source: string
  quoteNumber?: string | null
  quoteTotal?: number | null
  wantsCall?: boolean
}

const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })

async function activeReps(): Promise<AlertRecipient[]> {
  return (await allStaff())
    .filter((s) => s.active && normalizeRole(s.role) === 'sales_rep' && isSingleEmailAddress(s.email))
    .map((s) => ({ staffId: s.id, email: s.email, name: s.name }))
}

/** Who gets a new-lead alert for a lead of this type: nobody unless an admin turned alerts on. */
export async function newLeadAlertRecipients(leadType: string): Promise<AlertRecipient[]> {
  try {
    const settings = await getLeadSettings()
    if (!settings.alertsOn) return []
    if (settings.alertLeads === 'quote' && leadType !== 'quote') return []
    if (settings.alertChannel !== 'email') {
      console.warn(`[lead alerts] the alert channel is "${settings.alertChannel}", which isn't built yet: no alert sent`)
      return []
    }
    return await activeReps()
  } catch (err) {
    console.error('[lead alerts] could not work out who to alert; none sent', err)
    return []
  }
}

function card(lead: AlertLead): string {
  const rows: [string, string][] = [
    ['Name', lead.name],
    ...(lead.email ? ([['Email', lead.email]] as [string, string][]) : []),
    ...(lead.phone ? ([['Phone', lead.phone]] as [string, string][]) : []),
    ...(lead.interest && lead.interest !== '—' ? ([['Interested in', lead.interest]] as [string, string][]) : []),
    ['From', lead.source],
    ...(lead.quoteTotal ? ([['Quote', `${lead.quoteNumber ? `${lead.quoteNumber} · ` : ''}${usd(lead.quoteTotal)}`]] as [string, string][]) : []),
  ]
  return `<table style="border-collapse:collapse;font-size:14px;">${rows
    .map(([k, v]) => `<tr><td style="padding:3px 12px 3px 0;color:#666;">${escapeHtml(k)}</td><td style="padding:3px 0;">${escapeHtml(v)}</td></tr>`)
    .join('')}</table>`
}

function wrap(headline: string, body: string, leadId: string): string {
  const href = `${SITE()}/portal/admin/leads/${leadId}/`
  return (
    `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111;line-height:1.5;max-width:640px;">` +
    `<p><strong>${escapeHtml(headline)}</strong></p>${body}` +
    `<p style="margin:20px 0;"><a href="${escapeHtml(href)}" style="display:inline-block;background:#5BA411;color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:999px;">Open the lead</a></p>` +
    `<p style="color:#777;font-size:12px;margin-top:24px;">Crazy Seal Admin · You get these because you’re a sales rep. An admin can turn them off under Leads › Settings.</p></div>`
  )
}

export function newLeadAlertEmail(to: string, lead: AlertLead): EmailMessage {
  const kind = lead.leadType === 'quote' ? 'quote lead' : lead.leadType === 'business' ? 'dealer lead' : 'lead'
  const tags = [lead.wantsCall ? 'wants a call' : null, lead.quoteTotal ? usd(lead.quoteTotal) : null].filter(Boolean).join(', ')
  const headline = `New ${kind}: ${lead.name}${tags ? ` (${tags})` : ''}`
  const body = `<p>It’s unclaimed. Claim it in the admin so nobody else calls too.</p>${card(lead)}`
  return { to, subject: headline, html: wrap(headline, body, lead.id), replyTo: lead.email && isSingleEmailAddress(lead.email) ? lead.email : undefined }
}

/** One email per rep, each deduplicated, so a retried request doesn't alert twice. */
export function newLeadAlertJobs(recipients: AlertRecipient[], lead: AlertLead): OutboxJob[] {
  return recipients.map((r) => ({
    kind: 'email',
    topic: 'lead.rep_alert',
    dedupeKey: `lead:${lead.id}:rep_alert:${r.staffId}`,
    subject: { table: 'leads', id: lead.id },
    payload: newLeadAlertEmail(r.email, lead),
  }))
}

/** The email to a rep someone assigned a lead to (when that's turned on); null when it isn't. */
export async function assignedLeadJob(toStaffId: string, lead: AlertLead, by: string, eventId: number | string): Promise<OutboxJob | null> {
  try {
    const settings = await getLeadSettings()
    if (!settings.assignEmail) return null
    if (settings.alertChannel !== 'email') {
      console.warn(`[lead alerts] the alert channel is "${settings.alertChannel}", which isn't built yet: no assignment email sent`)
      return null
    }
    const rep = (await activeReps()).find((r) => r.staffId === toStaffId)
    if (!rep) return null
    const headline = `${by} assigned you a lead: ${lead.name}`
    return {
      kind: 'email',
      topic: 'lead.assigned',
      dedupeKey: `lead:${lead.id}:assigned:${eventId}`,
      subject: { table: 'leads', id: lead.id },
      payload: { to: rep.email, subject: headline, html: wrap(headline, `<p>It’s yours now. It shows under Mine on the Leads page.</p>${card(lead)}`, lead.id) },
    }
  } catch (err) {
    console.error('[lead alerts] assignment email not queued', err)
    return null
  }
}
