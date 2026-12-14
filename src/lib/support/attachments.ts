import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { isMissingTable } from '@/lib/portal/admin/permissions'
import { presignExactPut, uploadedUrl } from '@/lib/storage/uploads'
import { attachmentProblem, durationLabel, maxBytes, resolveAttachment, type AttachmentKind, type AttachmentSource } from './attachment-types'
import { MAX_ATTACHMENTS } from './staff-types'

/**
 * Screenshots and videos on staff tickets (support_attachments, migration 059).
 *
 * 1. The browser asks /api/admin/curtis/uploads for a link. The link is
 *    signed for one object of exactly this type and size, under an
 *    unguessable key (user-uploads/support/<year>/<month>/<uuid>.<ext>), the
 *    way /api/upload/presign signs warranty photos. The browser also gets a
 *    signed handle naming that object and the person it was signed for.
 * 2. The browser PUTs the file straight to S3 (with progress and retries).
 * 3. Filing a ticket, by the form or through Crazy Curtis, sends the handles.
 *    Only handles signed for the person filing are taken, so one person
 *    can't attach another's upload or a made-up file.
 *
 * Before 059 is applied, the ticket gets the attachments as links in a note
 * instead of rows here.
 */

const HANDLE_HOURS = 24
const SCREENSHOT_LINK_SECONDS = 5 * 60
/** A long video on a phone's connection can take a while to start. */
const VIDEO_LINK_SECONDS = 30 * 60

export interface AttachmentData {
  key: string
  url: string
  kind: AttachmentKind
  mime: string
  bytes: number
  durationMs: number | null
  source: AttachmentSource | null
  pagePath: string | null
  /** The staff email the upload was signed for. */
  by: string
  /** Expiry, in seconds since 1970. */
  exp: number
}

export interface Attachment {
  id: string
  kind: AttachmentKind
  url: string
  mime: string
  bytes: number
  durationMs: number | null
  source: AttachmentSource | null
  pagePath: string | null
  uploadedBy: string
  createdAt: string
}

function secret(): Buffer {
  return createHmac('sha256', process.env.SUPABASE_SECRET_KEY ?? 'dev-only').update('cs-support-attachment:v1').digest()
}

const sign = (payload: string) => createHmac('sha256', secret()).update(payload).digest('base64url')

export function signAttachment(data: AttachmentData): string {
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url')
  return `${payload}.${sign(payload)}`
}

/** The attachment a handle names, when it is genuine, unexpired and was signed for `email`. */
export function readAttachment(handle: unknown, email: string): AttachmentData | null {
  if (typeof handle !== 'string' || handle.length > 2000) return null
  const [payload, sig, extra] = handle.split('.')
  if (!payload || !sig || extra !== undefined) return null
  const expected = Buffer.from(sign(payload))
  const given = Buffer.from(sig)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as AttachmentData
    if (typeof data.exp !== 'number' || data.exp * 1000 < Date.now()) return null
    if (typeof data.by !== 'string' || data.by !== email.trim().toLowerCase()) return null
    if (typeof data.key !== 'string' || !data.key.startsWith('user-uploads/support/')) return null
    return data
  } catch {
    return null
  }
}

/** The handles that are genuine and the person's own, without repeats, at most MAX_ATTACHMENTS. */
export function readAttachments(handles: unknown, email: string): AttachmentData[] {
  if (!Array.isArray(handles)) return []
  const seen = new Set<string>()
  const out: AttachmentData[] = []
  for (const h of handles.slice(0, 20)) {
    const data = readAttachment(h, email)
    if (!data || seen.has(data.key)) continue
    seen.add(data.key)
    out.push(data)
    if (out.length >= MAX_ATTACHMENTS) break
  }
  return out
}

export type StartUpload =
  | { ok: true; handle: string; uploadUrl: string; contentType: string; url: string }
  | { ok: false; error: string; status: 400 | 413 | 415 }

/** Checks the file and signs an upload link for it (nothing is stored until a ticket uses it). */
export async function startAttachmentUpload(input: {
  email: string
  kind: AttachmentKind
  mime: string
  bytes: number
  fileName?: string
  durationMs?: number | null
  source?: AttachmentSource | null
  pagePath?: string | null
}): Promise<StartUpload> {
  const problem = attachmentProblem(input)
  if (problem) {
    const status = !resolveAttachment(input.kind, input.mime, input.fileName) ? 415 : input.bytes > maxBytes(input.kind) ? 413 : 400
    return { ok: false, error: problem, status }
  }
  const type = resolveAttachment(input.kind, input.mime, input.fileName)!
  const now = new Date()
  const key = `user-uploads/support/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}.${type.ext}`
  const uploadUrl = await presignExactPut({
    key,
    contentType: type.contentType,
    bytes: input.bytes,
    expiresIn: input.kind === 'video' ? VIDEO_LINK_SECONDS : SCREENSHOT_LINK_SECONDS,
  })
  const url = uploadedUrl(key)
  const data: AttachmentData = {
    key,
    url,
    kind: input.kind,
    mime: type.contentType,
    bytes: input.bytes,
    durationMs: input.kind === 'video' && Number.isFinite(input.durationMs) ? Math.max(0, Math.round(input.durationMs!)) : null,
    source: input.source ?? null,
    // An admin page, or a contractor portal page (Crazy Curtis in the portal attaches photos too).
    pagePath: input.pagePath?.startsWith('/portal/') ? input.pagePath.slice(0, 300) : null,
    by: input.email.trim().toLowerCase(),
    exp: Math.floor(now.getTime() / 1000) + HANDLE_HOURS * 3600,
  }
  return { ok: true, handle: signAttachment(data), uploadUrl, contentType: type.contentType, url }
}

/** "Screenshot of /portal/admin/orders/", "Screen recording, 0:42" */
export function describeAttachment(a: Pick<AttachmentData, 'kind' | 'source' | 'durationMs' | 'pagePath'>): string {
  if (a.kind === 'screenshot') return a.pagePath ? `Screenshot of ${a.pagePath}` : 'Screenshot'
  if (a.kind === 'document') return 'PDF'
  const what = a.source === 'screen' ? 'Screen recording' : a.source === 'camera' ? 'Camera video' : 'Video'
  return a.durationMs ? `${what}, ${durationLabel(a.durationMs)}` : what
}

/**
 * Puts the attachments on a ticket. An attachment already on another ticket
 * stays there. Returns how many were added (and their keys), and (before
 * migration 059) the links to add to the ticket as a note instead.
 */
export async function linkAttachments(input: { ticketId: string; conversationId?: string | null; attachments: AttachmentData[] }): Promise<{ linked: number; keys: string[]; fallback: string | null }> {
  // Tickets take pictures and videos only (support_attachments' check): a PDF meant for Curtis Live is left out.
  input = { ...input, attachments: input.attachments.filter((a) => a.kind !== 'document') }
  if (!input.attachments.length) return { linked: 0, keys: [], fallback: null }
  const db = createAdminClient()
  const keys = input.attachments.map((a) => a.key)
  const { data: existing, error } = await db.from('support_attachments').select('id, s3_key, ticket_id').in('s3_key', keys)
  if (error) {
    if (!isMissingTable(error)) console.error('[support] attachments not read', error.message)
    else console.error('[support] support_attachments missing (apply 059_agent_support.sql); linking in the ticket text')
    return { linked: 0, keys: [], fallback: input.attachments.map((a) => `${describeAttachment(a)}: ${a.url}`).join('\n') }
  }
  const byKey = new Map((existing ?? []).map((r) => [r.s3_key as string, r]))
  const keysOn: string[] = []
  const fresh = input.attachments.filter((a) => !byKey.has(a.key))
  if (fresh.length) {
    // ON CONFLICT (s3_key) DO NOTHING: one another ticket took since the read above (two requests
    // sent at once with the same photo) stays there, and the rest still land. A plain insert failed
    // whole on it, and a photo only this ticket had was on no ticket at all.
    const { data: added, error: insertError } = await db.from('support_attachments').upsert(
      fresh.map((a) => ({
        ticket_id: input.ticketId,
        conversation_id: input.conversationId ?? null,
        kind: a.kind,
        s3_key: a.key,
        url: a.url,
        mime: a.mime,
        bytes: a.bytes,
        duration_ms: a.durationMs,
        source: a.source,
        page_path: a.pagePath,
        uploaded_by: a.by,
      })),
      { onConflict: 's3_key', ignoreDuplicates: true },
    ).select('id, s3_key')
    if (insertError) console.error('[support] attachments not saved', insertError.message)
    else keysOn.push(...(added ?? []).map((r) => r.s3_key as string))
  }
  // Recorded with a chat earlier but not on a ticket yet: this ticket takes it.
  const loose = (existing ?? []).filter((r) => !r.ticket_id).map((r) => r.id as string)
  if (loose.length) {
    const { data } = await db.from('support_attachments').update({ ticket_id: input.ticketId }).in('id', loose).is('ticket_id', null).select('id, s3_key')
    keysOn.push(...(data ?? []).map((r) => r.s3_key as string))
  }
  return { linked: keysOn.length, keys: keysOn, fallback: null }
}

function toAttachment(r: Record<string, unknown>): Attachment {
  return {
    id: r.id as string,
    kind: r.kind as AttachmentKind,
    url: r.url as string,
    mime: r.mime as string,
    bytes: Number(r.bytes),
    durationMs: r.duration_ms == null ? null : Number(r.duration_ms),
    source: (r.source as AttachmentSource | null) ?? null,
    pagePath: (r.page_path as string | null) ?? null,
    uploadedBy: r.uploaded_by as string,
    createdAt: r.created_at as string,
  }
}

/** A ticket's screenshots and videos, oldest first. Empty before migration 059. */
export async function ticketAttachments(ticketId: string): Promise<Attachment[]> {
  const { data, error } = await createAdminClient().from('support_attachments').select('*').eq('ticket_id', ticketId).order('created_at', { ascending: true })
  if (error && !isMissingTable(error)) console.error('[support] attachments not read', error.message)
  return ((data ?? []) as Record<string, unknown>[]).map(toAttachment)
}
