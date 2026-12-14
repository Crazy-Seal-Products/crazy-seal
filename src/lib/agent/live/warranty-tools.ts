import { createAdminClient } from '@/lib/supabase/admin'
import { CLAIM_STATUSES, TRANSFER_STATUSES } from '@/lib/portal/admin/warranty'
import { REGISTRATION_STATUSES } from '@/lib/portal/admin/warranty'
import { lastChange, readChangeRow, reviewIsOn } from '@/lib/warranty/review'
import { changeSentence, decisionLands, INFO_ITEMS, INFO_NOTE_MAX, infoItem, isInfoItem, readInfoRequest, type InfoItem } from '@/lib/warranty/review-shared'
import { isSendableCustomerEmail } from '@/lib/warranty/legacy'
import { recordHref } from '@/lib/notes/staff-notes'
import { inSections, type AgentTool, type ExecuteResult, type Proposal } from '../types'

/**
 * Curtis Live's warranty powers beyond set_warranty_status (./admin-tools.ts) and
 * resend_warranty_email (../staff/tools.ts): everything the Warranties pages' buttons do (the
 * owner, 2026-12-14: "everything warranty-wise can be covered"). Each one calls the page's own
 * server action in src/lib/portal/admin/warranty-actions.ts, which checks the person's role again
 * (requirePortalAdmin('warranties')), and each shows only to roles with the Warranties page.
 *
 *   request_warranty_info         Ask for more (requestMoreInfo): card, emails the customer and installer
 *   resend_warranty_info_request  Send the same request again (resendInfoRequest): card, same emails
 *   update_warranty_claim         a claim's status and resolution notes (saveClaim): card when it
 *                                 emails the customer, else direct
 *   update_warranty_transfer      a transfer's status and transfer notes (saveTransfer): direct
 *   edit_warranty_details         Edit details and Save installer (saveRegistrationDetails,
 *                                 saveInstaller, saveClaimDetails, saveTransferDetails): direct
 *
 * Anything that emails a customer or installer is a card that says who gets it, pressed on screen
 * like the approval's: a spoken or typed yes can't press it (only quote and ticket cards take one,
 * ./tools.ts confirmation). Each refuses View as demo records before a card is offered, as the
 * actions do (demoBlock). Changes that email nobody are direct writes, made only when the person
 * asked in their own words (the registry's policy check).
 *
 * Sorting photos into Before and After (updateRegistrationPhotos) stays in the photo viewer: it's a
 * choice made by looking at the pictures, which Curtis doesn't see.
 *
 * The page's forms post every field, so the form tools read the record when they run and send what
 * it says now with only the asked-for fields changed (as if the person had typed just those).
 * The actions and the email and demo modules load when a tool runs, as in ./admin-tools.ts.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** The admin's own email check (warranty-actions.ts). */
const EMAIL_RE = /^[^\s@",()]+@[^\s@",()]+\.[^\s@",()]+$/
const NOTES_MAX = 4000

const clip = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const shown = (v: string | null | undefined) => (v && v.trim() ? clip(v.trim()) : '(empty)')
const claimHref = (id: string) => `/portal/admin/warranties/?tab=claims&case=${id}#case-${id}`
const transferHref = (id: string) => `/portal/admin/warranties/?tab=transfers&case=${id}#case-${id}`
const registrationHref = (id: string) => recordHref('warranty', id) ?? '/portal/admin/warranties/'

function form(values: Record<string, string | null | undefined>): FormData {
  const f = new FormData()
  for (const [k, v] of Object.entries(values)) f.set(k, v ?? '')
  return f
}

function outcome(r: { ok: boolean; message?: string; error?: string }, fallback: string, link: { href: string; label: string }): ExecuteResult {
  return r.ok ? { ok: true, message: r.message && r.message !== 'Saved' ? r.message : fallback, link } : { ok: false, error: r.error ?? 'Could not save.' }
}

/** A View as demo's record never emails anyone (warranty-actions.ts demoBlock): the refusal, or null. */
async function demoBlock(rec: { contractor_id?: string | null; email?: string | null }): Promise<string | null> {
  const { DEMO_REFUSAL, demoCompanyRefusal, isDemoEmail } = await import('@/lib/contractor/demo')
  return (await demoCompanyRefusal(rec.contractor_id ?? null)) ?? (isDemoEmail(rec.email) ? DEMO_REFUSAL : null)
}

// ─── Notes on claims and transfers ───

type NotesInput = { notes?: string; add_note?: string }

function parseNotes(raw: Record<string, unknown>): NotesInput | string {
  const notes = typeof raw.notes === 'string' ? raw.notes.trim().slice(0, NOTES_MAX) : undefined
  const add = typeof raw.add_note === 'string' ? raw.add_note.trim().slice(0, NOTES_MAX) : ''
  if (notes !== undefined && add) return 'Pass notes (the whole new notes) or add_note (a line to add to them), not both.'
  return { ...(notes !== undefined ? { notes } : {}), ...(add ? { add_note: add } : {}) }
}

/** The notes after the change: replaced, a line added, or as they are. */
function nextNotes(current: string | null, input: NotesInput): string | null {
  if (input.notes !== undefined) return input.notes || null
  if (input.add_note) return [current?.trim(), input.add_note].filter(Boolean).join('\n')
  return current?.trim() || null
}

const NOTES_PARAMS = {
  notes: { type: 'string', description: 'Replaces all the notes with this ("" clears them). Leave out to keep them.' },
  add_note: { type: 'string', description: 'A line to add under the notes that are there.' },
}

// ─── Ask for more (registrations under the review) ───

type RegRow = { id: string; name: string | null; email: string | null; status: string | null; installer_email: string | null; contractor_id: string | null; review_required?: boolean | null; info_request?: unknown }

async function registrationFor(id: string): Promise<{ reg: RegRow; reviewOn: boolean } | null> {
  const reviewOn = await reviewIsOn()
  const { data } = await createAdminClient()
    .from('warranty_registrations')
    .select(`id, name, email, status, installer_email, contractor_id${reviewOn ? ', review_required, info_request' : ''}`)
    .eq('id', id)
    .maybeSingle<RegRow>()
  return data ? { reg: data, reviewOn } : null
}

/** Why asking (or asking again) can't be offered, as requestMoreInfo and resendInfoRequest would say; null when it can. */
async function askRefusal(reg: RegRow, reviewOn: boolean, again: boolean): Promise<string | null> {
  if (!reviewOn) return 'Warranty review isn’t switched on yet (migration 060), so there’s no asking for more.'
  if (reg.review_required !== true) return 'This registration came in before the review began. Its certificate was emailed then, so there’s nothing to ask for: call or email the customer instead.'
  if (again && (reg.status !== 'flagged' || !readInfoRequest(reg.info_request))) return 'This registration isn’t waiting on the customer, so there’s no request to send again.'
  if (reg.status === 'approved') return 'This warranty is already approved, and its certificate has gone out.'
  if (!isSendableCustomerEmail(reg.email)) return 'This registration has no email address we can send to. Call the customer instead.'
  return demoBlock(reg)
}

/** Who a request for more goes to: the customer, and the installer when there's a separate address (infoRequestJobs). */
async function requestLines(reg: RegRow): Promise<{ lines: Proposal['lines']; to: string }> {
  const { hasInstallerRecipient } = await import('@/lib/email/warranty')
  const installer = hasInstallerRecipient(reg.installer_email, reg.email) ? String(reg.installer_email).trim() : null
  return {
    lines: [{ label: 'Customer', value: `${reg.name || 'Customer'} <${reg.email}>` }, ...(installer ? [{ label: 'Installer', value: installer }] : [])],
    to: installer ? `${reg.email} and the installer (${installer})` : String(reg.email),
  }
}

const asksOf = (items: InfoItem[]) => items.map((k) => infoItem(k).label).join(', ')

type AskInput = { registration_id: string; items: InfoItem[]; note?: string; seen_status?: string; anyway?: boolean }

/** "To review", "submitted", "Doesn't qualify": the registration status find_warranties showed, as its key. */
const seenKey = (raw: unknown) => {
  const plain = (v: string) => v.toLowerCase().replace(/[’‘`]/g, "'").replace(/[_\s]+/g, ' ').trim()
  const want = typeof raw === 'string' ? plain(raw) : ''
  return want ? (REGISTRATION_STATUSES.find((s) => plain(s.key) === want || plain(s.label) === want)?.key ?? null) : null
}

const requestInfo: AgentTool<AskInput> = {
  name: 'request_warranty_info',
  description: `Ask the customer for more on a warranty registration (from find_warranties, type registration), as the registration page's Ask for more does. items is what's missing: ${INFO_ITEMS.map((i) => `${i.key} (${i.label})`).join(', ')}. note is a message in the person's words (needed with other). It emails the customer, and the installer when there is one, a link to add photos and details from their phone; the registration waits in Needs more info until they do. Only for registrations sent since the review began, and not once approved. Shows a card that says who gets the email: they press Send request. Only when the person asks for it. Pass seen_status (the status find_warranties last showed); if someone changed it since, you're told who and why: tell them and ask, and only on a yes call again with anyway true.`,
  family: 'actions',
  risk: 'write',
  allowed: inSections('warranties'),
  parameters: {
    type: 'object',
    properties: {
      registration_id: { type: 'string' },
      items: { type: 'array', items: { type: 'string', enum: INFO_ITEMS.map((i) => i.key) } },
      note: { type: 'string', description: 'What to tell them, in the person’s words. Required with other.' },
      seen_status: { type: 'string', description: 'The registration’s status as you last showed it (from find_warranties, or the status you told them it changed to), like To review.' },
      anyway: { type: 'boolean', description: 'Only after you told them someone else changed it and they said to go ahead.' },
    },
    required: ['registration_id'],
  },
  parse: (raw) => {
    if (typeof raw.registration_id !== 'string' || !UUID_RE.test(raw.registration_id)) return 'registration_id must come from find_warranties.'
    const items = [...new Set(Array.isArray(raw.items) ? raw.items.filter(isInfoItem) : [])]
    const note = typeof raw.note === 'string' ? raw.note.trim().slice(0, INFO_NOTE_MAX) : ''
    if (!items.length && !note) return 'Say what’s missing (items) or what to ask them (note).'
    if (items.includes('other') && !note) return 'Other needs a note that says what else they need: ask the person what to write.'
    // The status Curtis showed them: a change since is told before anything happens (as set_warranty_status).
    const seen = seenKey(raw.seen_status)
    if (raw.seen_status != null && raw.seen_status !== '' && !seen) return `seen_status is the status find_warranties showed: one of ${REGISTRATION_STATUSES.map((s) => `${s.key} (${s.label})`).join(', ')}.`
    return { registration_id: raw.registration_id, items, ...(note ? { note } : {}), ...(seen ? { seen_status: seen, ...(raw.anyway === true ? { anyway: true } : {}) } : {}) }
  },
  propose: async (actor, input) => {
    const found = await registrationFor(input.registration_id)
    if (!found) return 'That warranty registration wasn’t found.'
    const { reg, reviewOn } = found
    // Someone else changed it since Curtis showed it: no card. He says who, to what and why, and asks.
    const now = reg.status ?? 'submitted'
    if (input.seen_status && now !== input.seen_status) {
      const row = await readChangeRow(input.registration_id)
      const change = await lastChange(row ?? { id: input.registration_id, status: now }, actor.email)
      const nowLabel = REGISTRATION_STATUSES.find((s) => s.key === change.status)?.label ?? change.status
      const lands = decisionLands('ask', change.status, reviewOn && (row?.review_required ?? reg.review_required) === true)
      const whoName = String(reg.name || reg.email || 'this registration')
      return lands
        ? `Not done, and no card: ${whoName}’s registration changed since you showed it. ${changeSentence(change)} It’s ${nowLabel} now. Tell them that, and ask whether to ask the customer for more anyway. Only if they say yes, call request_warranty_info again with seen_status "${change.status}" and anyway true.`
        : `Not done: ${whoName}’s registration changed since you showed it. ${changeSentence(change)} It’s ${nowLabel} now, so you can’t ask for more from here. Tell them.`
    }
    const refused = await askRefusal(reg, reviewOn, false)
    if (refused) return refused
    const who = String(reg.name || reg.email)
    const { lines, to } = await requestLines(reg)
    return {
      title: `Ask ${who} for more on their warranty?`,
      lines: [...(input.items.length ? [{ label: 'Asks for', value: asksOf(input.items) }] : []), ...(input.note ? [{ label: 'Note', value: input.note }] : []), ...lines],
      note: `They get an email with a link to add photos and details from their phone. It waits in Needs more info until they do.${reg.status === 'flagged' ? ' This is a new request, in place of the one that’s out now.' : ''} A sent email can’t be taken back.`,
      confirmLabel: 'Send request',
      action: `Email ${to} asking for more on warranty registration ${reg.id} (${who})${input.items.length ? `: ${asksOf(input.items)}` : ''}${input.note ? `. Note: ${input.note}` : ''}`,
      input,
    }
  },
  execute: async (_actor, input) => {
    const { requestMoreInfo } = await import('@/lib/portal/admin/warranty-actions')
    const id = String(input.registration_id)
    // With the status Curtis showed: a change made after the card or the yes is refused and says who.
    const check = input.seen_status ? { seen: String(input.seen_status), anyway: input.anyway === true } : null
    return outcome(await requestMoreInfo(id, { items: input.items, note: input.note ?? null }, check), 'Sent.', { href: registrationHref(id), label: 'Open the registration' })
  },
  label: 'Getting the request ready…',
}

const resendRequest: AgentTool<{ registration_id: string }> = {
  name: 'resend_warranty_info_request',
  description: 'Send the request for more that’s out now on a warranty registration (status Needs more info) again, unchanged, to the customer and the installer when there is one (they lost the email, say). Shows a card that says who gets it: they press Send again. To ask for something different, use request_warranty_info. Only when the person asks for it.',
  family: 'actions',
  risk: 'write',
  allowed: inSections('warranties'),
  parameters: { type: 'object', properties: { registration_id: { type: 'string' } }, required: ['registration_id'] },
  parse: (raw) => (typeof raw.registration_id === 'string' && UUID_RE.test(raw.registration_id) ? { registration_id: raw.registration_id } : 'registration_id must come from find_warranties.'),
  propose: async (_actor, input) => {
    const found = await registrationFor(input.registration_id)
    if (!found) return 'That warranty registration wasn’t found.'
    const { reg, reviewOn } = found
    const refused = await askRefusal(reg, reviewOn, true)
    if (refused) return refused
    const request = readInfoRequest(reg.info_request)!
    const who = String(reg.name || reg.email)
    const { lines, to } = await requestLines(reg)
    return {
      title: `Send ${who} the same request for more again?`,
      lines: [...(request.items.length ? [{ label: 'Asks for', value: asksOf(request.items) }] : []), ...(request.note ? [{ label: 'Note', value: request.note }] : []), ...lines],
      note: 'The same request goes out again, with a new link to add photos and details. A sent email can’t be taken back.',
      confirmLabel: 'Send again',
      action: `Email the same request for more on warranty registration ${reg.id} (${who}) to ${to} again`,
      input,
    }
  },
  execute: async (_actor, input) => {
    const { resendInfoRequest } = await import('@/lib/portal/admin/warranty-actions')
    const id = String(input.registration_id)
    return outcome(await resendInfoRequest(id), 'Sent again.', { href: registrationHref(id), label: 'Open the registration' })
  },
  label: 'Getting the request ready…',
}

// ─── Claims ───

type ClaimRow = { id: string; name: string | null; email: string | null; status: string; resolution_notes: string | null; notified_status: string | null; contractor_id: string | null }
type ClaimInput = NotesInput & { claim_id: string; status?: string; emails_customer?: boolean }

async function claimFor(id: string): Promise<ClaimRow | null> {
  const { data } = await createAdminClient().from('warranty_claims').select('id, name, email, status, resolution_notes, notified_status, contractor_id').eq('id', id).maybeSingle<ClaimRow>()
  return data ?? null
}

const claimLabel = (s: string) => CLAIM_STATUSES.find((c) => c.key === s)?.label ?? s

/**
 * Whether saveClaim would email the customer: a status they haven't been told about (notified_status),
 * to an address it can send to. saveClaim's CLAIM_EMAIL covers every status but Submitted (the one a
 * claim starts in): taken here as "all but Submitted", so a status added later shows a card rather
 * than sending without one.
 */
const claimEmails = (claim: ClaimRow, status: string) => status !== 'submitted' && (claim.notified_status ?? null) !== status && isSendableCustomerEmail(claim.email)

const updateClaim: AgentTool<ClaimInput> = {
  name: 'update_warranty_claim',
  description: `Move a warranty claim (from find_warranties, type claim) along, as the Claims tab's Save does: status (${CLAIM_STATUSES.map((s) => `${s.key} (${s.label})`).join(', ')}) and its resolution notes (staff only, never sent). Leave status out to keep it. Moving it to In review, Resolved or Denied emails the customer a short note when they haven't been told about that status yet: then it shows a card that says so, and they press Save and email. Otherwise it saves at once and nobody is emailed. Only when the person asks for it.`,
  family: 'actions',
  risk: 'write',
  // Direct only when propose found nobody would be emailed (it sets emails_customer from the claim,
  // whatever the model sent). Execute checks that again before it saves.
  direct: (input) => input.emails_customer !== true,
  allowed: inSections('warranties'),
  parameters: {
    type: 'object',
    properties: { claim_id: { type: 'string' }, status: { type: 'string', enum: CLAIM_STATUSES.map((s) => s.key) }, ...NOTES_PARAMS },
    required: ['claim_id'],
  },
  parse: (raw) => {
    if (typeof raw.claim_id !== 'string' || !UUID_RE.test(raw.claim_id)) return 'claim_id must come from find_warranties (type claim).'
    const status = raw.status == null || raw.status === '' ? undefined : CLAIM_STATUSES.find((s) => s.key === raw.status)?.key
    if (raw.status != null && raw.status !== '' && !status) return `status is one of ${CLAIM_STATUSES.map((s) => s.key).join(', ')}.`
    const notes = parseNotes(raw)
    if (typeof notes === 'string') return notes
    if (!status && notes.notes === undefined && !notes.add_note) return 'Say what to change: status, notes or add_note.'
    return { claim_id: raw.claim_id, ...(status ? { status } : {}), ...notes, ...(raw.emails_customer === true ? { emails_customer: true } : {}) }
  },
  propose: async (_actor, input) => {
    const claim = await claimFor(input.claim_id)
    if (!claim) return 'That warranty claim wasn’t found.'
    const status = input.status ?? claim.status
    if (!CLAIM_STATUSES.some((s) => s.key === status)) return `This claim’s status (${status}) isn’t one the page uses. Pick one: ${CLAIM_STATUSES.map((s) => s.key).join(', ')}.`
    const notes = nextNotes(claim.resolution_notes, input)
    const notesChange = (notes ?? '') !== (claim.resolution_notes?.trim() ?? '')
    if (status === claim.status && !notesChange) return `It’s already ${claimLabel(status)}${input.notes !== undefined || input.add_note ? ' with those notes' : ''}: nothing to change.`
    const emails = claimEmails(claim, status)
    if (emails) {
      const demo = await demoBlock(claim)
      if (demo) return demo
    }
    const who = String(claim.name || claim.email || 'this customer')
    const told = status !== 'submitted' && status === claim.notified_status
    return {
      title: status !== claim.status ? `Move ${who}’s warranty claim to ${claimLabel(status)}?` : `Save the notes on ${who}’s warranty claim?`,
      lines: [
        ...(status !== claim.status ? [{ label: 'Status', value: `${claimLabel(claim.status)} → ${claimLabel(status)}` }] : []),
        ...(notesChange ? [{ label: 'Resolution notes', value: shown(notes) }] : []),
        ...(emails ? [{ label: 'Emails', value: `${claim.name || 'Customer'} <${claim.email}>` }] : []),
      ],
      note: emails
        ? `Saving emails the customer a short note that their claim is ${claimLabel(status)}. The resolution notes are never sent. A sent email can’t be taken back.`
        : told
          ? `They were already emailed about ${claimLabel(status)}, so nothing is sent.`
          : 'Nothing is emailed.',
      confirmLabel: emails ? 'Save and email' : 'Save',
      action: `Set warranty claim ${claim.id} (${who}) to ${status}${notesChange ? ' and change its resolution notes' : ''}${emails ? `, emailing ${claim.email}` : ''}`,
      input: { ...input, emails_customer: emails },
    }
  },
  execute: async (_actor, input) => {
    const claim = await claimFor(String(input.claim_id))
    if (!claim) return { ok: false, error: 'That warranty claim wasn’t found.' }
    const status = input.status ?? claim.status
    if (claimEmails(claim, status)) {
      // Nobody was told this emails (it changed since): show the card that says so instead.
      if (input.emails_customer !== true) return { ok: false, error: 'This claim changed since, and saving it now would email the customer. Ask Curtis again to see the card.' }
      const demo = await demoBlock(claim)
      if (demo) return { ok: false, error: demo }
    }
    const { saveClaim } = await import('@/lib/portal/admin/warranty-actions')
    const r = await saveClaim(claim.id, null, form({ status, resolution_notes: nextNotes(claim.resolution_notes, input) }))
    return outcome(r, `Saved: ${claimLabel(status)}.`, { href: claimHref(claim.id), label: 'Open the claim' })
  },
  label: 'Updating the claim…',
}

// ─── Transfers ───

type TransferRow = { id: string; new_owner_name: string | null; new_owner_email: string | null; status: string; transfer_notes: string | null }
type TransferInput = NotesInput & { transfer_id: string; status?: string }

async function transferFor(id: string): Promise<TransferRow | null> {
  const { data } = await createAdminClient().from('warranty_transfers').select('id, new_owner_name, new_owner_email, status, transfer_notes').eq('id', id).maybeSingle<TransferRow>()
  return data ?? null
}

const transferLabel = (s: string) => TRANSFER_STATUSES.find((t) => t.key === s)?.label ?? s

const updateTransfer: AgentTool<TransferInput> = {
  name: 'update_warranty_transfer',
  description: `Move a warranty transfer (from find_warranties, type transfer) along, as the Transfers tab's Save does: status (${TRANSFER_STATUSES.map((s) => `${s.key} (${s.label})`).join(', ')}) and its transfer notes (staff only). Leave status out to keep it. Nobody is emailed: it saves at once. Only when the person asks for it.`,
  family: 'actions',
  risk: 'write',
  direct: true,
  allowed: inSections('warranties'),
  parameters: {
    type: 'object',
    properties: { transfer_id: { type: 'string' }, status: { type: 'string', enum: TRANSFER_STATUSES.map((s) => s.key) }, ...NOTES_PARAMS },
    required: ['transfer_id'],
  },
  parse: (raw) => {
    if (typeof raw.transfer_id !== 'string' || !UUID_RE.test(raw.transfer_id)) return 'transfer_id must come from find_warranties (type transfer).'
    const status = raw.status == null || raw.status === '' ? undefined : TRANSFER_STATUSES.find((s) => s.key === raw.status)?.key
    if (raw.status != null && raw.status !== '' && !status) return `status is one of ${TRANSFER_STATUSES.map((s) => s.key).join(', ')}.`
    const notes = parseNotes(raw)
    if (typeof notes === 'string') return notes
    if (!status && notes.notes === undefined && !notes.add_note) return 'Say what to change: status, notes or add_note.'
    return { transfer_id: raw.transfer_id, ...(status ? { status } : {}), ...notes }
  },
  propose: async (_actor, input) => {
    const t = await transferFor(input.transfer_id)
    if (!t) return 'That warranty transfer wasn’t found.'
    const status = input.status ?? t.status
    if (!TRANSFER_STATUSES.some((s) => s.key === status)) return `This transfer’s status (${status}) isn’t one the page uses. Pick one: ${TRANSFER_STATUSES.map((s) => s.key).join(', ')}.`
    const notes = nextNotes(t.transfer_notes, input)
    const notesChange = (notes ?? '') !== (t.transfer_notes?.trim() ?? '')
    if (status === t.status && !notesChange) return `It’s already ${transferLabel(status)}${input.notes !== undefined || input.add_note ? ' with those notes' : ''}: nothing to change.`
    const who = String(t.new_owner_name || t.new_owner_email || 'this owner')
    return {
      title: status !== t.status ? `Mark ${who}’s warranty transfer ${transferLabel(status)}?` : `Save the notes on ${who}’s warranty transfer?`,
      lines: [
        ...(status !== t.status ? [{ label: 'Status', value: `${transferLabel(t.status)} → ${transferLabel(status)}` }] : []),
        ...(notesChange ? [{ label: 'Transfer notes', value: shown(notes) }] : []),
      ],
      note: 'Nothing is emailed.',
      confirmLabel: 'Save',
      action: `Set warranty transfer ${t.id} (${who}) to ${status}${notesChange ? ' and change its transfer notes' : ''}`,
      input,
    }
  },
  execute: async (_actor, input) => {
    const t = await transferFor(String(input.transfer_id))
    if (!t) return { ok: false, error: 'That warranty transfer wasn’t found.' }
    const status = input.status ?? t.status
    const { saveTransfer } = await import('@/lib/portal/admin/warranty-actions')
    const r = await saveTransfer(t.id, null, form({ status, transfer_notes: nextNotes(t.transfer_notes, input) }))
    return outcome(r, `Saved: ${transferLabel(status)}.`, { href: transferHref(t.id), label: 'Open the transfer' })
  },
  label: 'Updating the transfer…',
}

// ─── Edit details (each record's "Edit details", and a registration's installer) ───

const KINDS = ['registration', 'claim', 'transfer'] as const
type Kind = (typeof KINDS)[number]

/** Each record's form fields, with the page's labels. A registration's last four are its installer form. */
const FIELDS: Record<Kind, Record<string, string>> = {
  registration: {
    name: 'Name',
    email: 'Email',
    phone: 'Phone',
    order_number: 'Order number',
    customer_details: 'Job details',
    experience_notes: 'Experience notes',
    contractor_notes: 'Installer notes',
    install_type: 'Installed by',
    installer_name: 'Installer name',
    installer_phone: 'Installer phone',
    installer_email: 'Installer email',
  },
  claim: { name: 'Name', email: 'Email', phone: 'Phone', order_number: 'Order number', failure_description: 'What failed' },
  transfer: { new_owner_name: 'New owner name', new_owner_email: 'New owner email', new_owner_phone: 'New owner phone', original_owner_email: 'Original owner email', order_number: 'Order number' },
}
const INSTALLER_FIELDS = ['install_type', 'installer_name', 'installer_phone', 'installer_email']
const REGISTRATION_DETAILS = Object.keys(FIELDS.registration).filter((k) => !INSTALLER_FIELDS.includes(k))
const REQUIRED = new Set(['name', 'email', 'new_owner_name', 'new_owner_email'])
const EMAIL_FIELDS = new Set(['email', 'installer_email', 'new_owner_email', 'original_owner_email'])
const LONG_FIELDS = new Set(['customer_details', 'experience_notes', 'contractor_notes', 'failure_description'])
const INSTALL_TYPES: Record<string, string> = { diy: 'Customer (DIY)', contractor: 'Dealer / contractor', '': 'Not given' }
const TABLE: Record<Kind, string> = { registration: 'warranty_registrations', claim: 'warranty_claims', transfer: 'warranty_transfers' }

type EditInput = { type: Kind; id: string; changes: Record<string, string> }
type Values = Record<string, string | null>

async function detailsFor(type: Kind, id: string): Promise<Values | null> {
  const { data } = await createAdminClient().from(TABLE[type]).select(['id', ...Object.keys(FIELDS[type])].join(', ')).eq('id', id).maybeSingle<Values>()
  return data ?? null
}

const asShown = (k: string, v: string | null | undefined) => (k === 'install_type' ? INSTALL_TYPES[v ?? ''] ?? String(v) : shown(v))
const changedOf = (now: Values, changes: Record<string, string>) => Object.keys(changes).filter((k) => (now[k] ?? '').trim() !== changes[k])
const whoOf = (type: Kind, v: Values) => String((type === 'transfer' ? v.new_owner_name || v.new_owner_email : v.name || v.email) || `this ${type}`)

const editDetails: AgentTool<EditInput> = {
  name: 'edit_warranty_details',
  description: `Fix the details on a warranty record, as its Edit details (and a registration's Save installer) do. type and id come from find_warranties; changes holds only the fields to change ("" clears one). Registration: ${Object.keys(FIELDS.registration).join(', ')} (customer_details is Job details, contractor_notes is Installer notes, install_type is diy, contractor or none). Claim: ${Object.keys(FIELDS.claim).join(', ')}. Transfer: ${Object.keys(FIELDS.transfer).join(', ')}. Names and emails can't be cleared. Nobody is emailed: it saves at once. Only when the person asks for it.`,
  family: 'actions',
  risk: 'write',
  direct: true,
  allowed: inSections('warranties'),
  parameters: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: [...KINDS] },
      id: { type: 'string' },
      changes: {
        type: 'object',
        description: 'Only the fields to change, as text: {"phone": "555-0100"}.',
        properties: Object.fromEntries([...new Set(KINDS.flatMap((k) => Object.keys(FIELDS[k])))].map((k) => [k, { type: 'string' }])),
      },
    },
    required: ['type', 'id', 'changes'],
  },
  parse: (raw) => {
    const type = KINDS.find((k) => k === raw.type)
    if (!type) return 'type is registration, claim or transfer (from find_warranties).'
    if (typeof raw.id !== 'string' || !UUID_RE.test(raw.id)) return 'id must come from find_warranties.'
    if (!raw.changes || typeof raw.changes !== 'object' || Array.isArray(raw.changes)) return 'changes holds the fields to change, like {"phone": "555-0100"}.'
    const fields = FIELDS[type]
    const changes: Record<string, string> = {}
    for (const [k, v] of Object.entries(raw.changes as Record<string, unknown>)) {
      if (!(k in fields)) return `A ${type} has no ${k}. Its fields: ${Object.keys(fields).join(', ')}.`
      if (v != null && typeof v !== 'string') return `${k} must be text.`
      let value = LONG_FIELDS.has(k) ? String(v ?? '').trim().slice(0, NOTES_MAX) : String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
      if (EMAIL_FIELDS.has(k)) value = value.toLowerCase()
      if (k === 'install_type') {
        value = value.toLowerCase() === 'none' ? '' : value.toLowerCase()
        if (!(value in INSTALL_TYPES)) return 'install_type is diy, contractor or none.'
      }
      if (REQUIRED.has(k) && !value) return `${fields[k]} can’t be empty.`
      if (EMAIL_FIELDS.has(k) && value && !EMAIL_RE.test(value)) return `${fields[k]} (${value}) doesn’t look like an email address: check it with them.`
      changes[k] = value
    }
    if (!Object.keys(changes).length) return 'Say what to change in changes.'
    return { type, id: raw.id, changes }
  },
  propose: async (_actor, input) => {
    const now = await detailsFor(input.type, input.id)
    if (!now) return `That warranty ${input.type} wasn’t found.`
    const changed = changedOf(now, input.changes)
    if (!changed.length) return 'It already says that: nothing to change.'
    const labels = FIELDS[input.type]
    const who = whoOf(input.type, now)
    return {
      title: `Fix the details on ${who}’s warranty ${input.type}?`,
      lines: changed.map((k) => ({ label: labels[k], value: `${asShown(k, now[k])} → ${asShown(k, input.changes[k])}` })),
      note: 'Nothing is emailed.',
      confirmLabel: 'Save',
      action: `Change ${changed.map((k) => `${labels[k]} from "${now[k] ?? ''}" to "${input.changes[k]}"`).join(', ')} on warranty ${input.type} ${input.id} (${who})`,
      input,
    }
  },
  execute: async (_actor, input) => {
    const type = input.type as Kind
    const id = String(input.id)
    const now = await detailsFor(type, id)
    if (!now) return { ok: false, error: `That warranty ${type} wasn’t found.` }
    const changes = input.changes as Record<string, string>
    const next = { ...now, ...changes }
    const pick = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, next[k]]))
    const saved = `Saved: ${Object.keys(changes).map((k) => FIELDS[type][k]).join(', ')}.`
    const actions = await import('@/lib/portal/admin/warranty-actions')
    if (type === 'claim') return outcome(await actions.saveClaimDetails(id, null, form(pick(Object.keys(FIELDS.claim)))), saved, { href: claimHref(id), label: 'Open the claim' })
    if (type === 'transfer') return outcome(await actions.saveTransferDetails(id, null, form(pick(Object.keys(FIELDS.transfer)))), saved, { href: transferHref(id), label: 'Open the transfer' })
    const link = { href: registrationHref(id), label: 'Open the registration' }
    const keys = Object.keys(changes)
    const details = keys.some((k) => REGISTRATION_DETAILS.includes(k))
    if (details) {
      const r = await actions.saveRegistrationDetails(id, null, form(pick(REGISTRATION_DETAILS)))
      if (!r.ok) return outcome(r, saved, link)
    }
    if (keys.some((k) => INSTALLER_FIELDS.includes(k))) {
      const r = await actions.saveInstaller(id, null, form(pick(INSTALLER_FIELDS)))
      if (!r.ok) return { ok: false, error: details ? `The other details were saved, but the installer wasn’t: ${r.error ?? 'could not save'}.` : r.error ?? 'Could not save.' }
    }
    return { ok: true, message: saved, link }
  },
  label: 'Fixing the details…',
}

export const WARRANTY_TOOLS = [requestInfo, resendRequest, updateClaim, updateTransfer, editDetails] as AgentTool[]
