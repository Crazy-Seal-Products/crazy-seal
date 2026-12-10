import { APPLICATIONS, INSTALL_METHODS, ROOF_COLORS, type Application, type InstallMethod, type RoofColor } from '@/lib/pricing/types'

/**
 * Curtis Live's work: what he is building or has done in this conversation,
 * shown live on the right of his page (docs/agents/architecture.md, section 7b).
 * Plain module: the browser and the server both use it.
 *
 * The browser keeps the list and sends it with each message, so a tool can
 * carry on the quote being built; the server answers with each item it
 * changed ({ t: 'work', item }). Nothing here is trusted for a save: saving a
 * quote goes through createAdminQuote, which checks and prices everything again.
 */

export const LIVE_LOG_TYPES = [
  { key: 'call', label: 'Call' },
  { key: 'note', label: 'Note' },
  { key: 'email', label: 'Email' },
  { key: 'text', label: 'Text' },
  { key: 'visit', label: 'Visit' },
  { key: 'meeting', label: 'Meeting' },
] as const
export type LiveLogType = (typeof LIVE_LOG_TYPES)[number]['key']

/** What a note can be about: anything with a page in the admin (and "other" for the rest). */
export const LIVE_RECORD_TYPES = [
  { key: 'lead', label: 'Lead' },
  { key: 'quote', label: 'Quote' },
  { key: 'customer', label: 'Customer' },
  { key: 'contractor', label: 'Contractor' },
  { key: 'order', label: 'Order' },
  { key: 'warranty', label: 'Warranty' },
  { key: 'project', label: 'Project' },
  { key: 'other', label: 'Other' },
] as const
export type LiveRecordType = (typeof LIVE_RECORD_TYPES)[number]['key']

export interface QuoteDraft {
  /** 'public': a customer at the website's live-offer price; 'contractor': one of our contractors, at their price. */
  audience: 'public' | 'contractor'
  contractor: { id: string; name: string } | null
  buyer: {
    name: string | null
    email: string | null
    phone: string | null
    company: string | null
    street: string | null
    city: string | null
    state: string | null
    zip: string | null
  }
  roof: {
    application: Application | null
    installMethod: InstallMethod | null
    /** Flat roofs. */
    sqft: number | null
    /** RVs. */
    rvLengthFt: number | null
    seamsFt: number | null
    color: RoofColor | null
  }
  notes: string | null
}

export interface QuotePreviewLine {
  title: string
  quantity: number
  unitPrice: number
  total: number
  detail: string
}

export interface QuotePreview {
  summary: string
  lines: QuotePreviewLine[]
  subtotalFull: number
  discountPct: number
  discountName: string | null
  discountTotal: number
  shipping: 'free' | 'freight'
  shippingTotal: number | null
  total: number
  /** Materials the store has no product for: the quote goes to staff. */
  unavailable: string[]
  /** Why it would go to a specialist rather than straight to checkout, in plain words. */
  handoff: string | null
}

export interface LiveQuoteItem {
  kind: 'quote'
  /** The draft's own id in this conversation (not the saved quote's). */
  id: string
  status: 'draft' | 'saved' | 'sent'
  draft: QuoteDraft
  preview: QuotePreview | null
  /** What still keeps it from being priced or saved, in plain words. */
  missing: string[]
  /** A problem with what was given ("Enter the RV’s length in feet (5 to 60)."). */
  problem: string | null
  saved: { quoteId: string; number: string; href: string; buyerLink: string; total: number; expiresAt: string } | null
  sent: { to: string; at: string; emailed: boolean; payUrl: string | null } | null
  updatedAt: string
}

export interface LiveLogItem {
  kind: 'log'
  id: string
  noteId: string
  about: { type: LiveRecordType; id: string | null; label: string; href: string | null }
  type: LiveLogType
  note: string
  followUpOn: string | null
  at: string
}

export interface LiveLeadItem {
  kind: 'lead'
  id: string
  leadId: string
  name: string
  company: string | null
  email: string | null
  phone: string | null
  interest: string | null
  href: string
  at: string
}

export type WorkItem = LiveQuoteItem | LiveLogItem | LiveLeadItem

export const MAX_WORK_ITEMS = 20

export function emptyDraft(): QuoteDraft {
  return {
    audience: 'public',
    contractor: null,
    buyer: { name: null, email: null, phone: null, company: null, street: null, city: null, state: null, zip: null },
    roof: { application: null, installMethod: null, sqft: null, rvLengthFt: null, seamsFt: null, color: null },
    notes: null,
  }
}

// ─── Cleaning what the browser sends back ───

const str = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const t = v.replace(/\s+/g, ' ').trim().slice(0, max)
  return t || null
}
const longStr = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const t = v.trim().slice(0, max)
  return t || null
}
const num = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(/,/g, '')) : NaN
  return Number.isFinite(n) && n >= min && n <= max ? n : null
}
const pick = <K extends string>(v: unknown, keys: readonly K[]): K | null => (keys.includes(v as K) ? (v as K) : null)
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ID_RE = /^[\w-]{1,64}$/
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

export function cleanDraft(raw: unknown): QuoteDraft {
  const r = obj(raw)
  const buyer = obj(r.buyer)
  const roof = obj(r.roof)
  const contractor = obj(r.contractor)
  const contractorId = typeof contractor.id === 'string' && UUID_RE.test(contractor.id) ? contractor.id : null
  return {
    audience: r.audience === 'contractor' ? 'contractor' : 'public',
    contractor: contractorId ? { id: contractorId, name: str(contractor.name, 160) ?? 'Contractor' } : null,
    buyer: {
      name: str(buyer.name, 120),
      email: str(buyer.email, 160)?.toLowerCase() ?? null,
      phone: str(buyer.phone, 40),
      company: str(buyer.company, 160),
      street: str(buyer.street, 160),
      city: str(buyer.city, 80),
      state: str(buyer.state, 40),
      zip: str(buyer.zip, 10),
    },
    roof: {
      application: pick(roof.application, APPLICATIONS.map((a) => a.key)),
      installMethod: pick(roof.installMethod, INSTALL_METHODS.map((m) => m.key)),
      sqft: num(roof.sqft, 1, 2_000_000),
      rvLengthFt: num(roof.rvLengthFt, 1, 100),
      seamsFt: num(roof.seamsFt, 0, 100_000),
      color: ROOF_COLORS.find((c) => c.toLowerCase() === String(roof.color ?? '').toLowerCase()) ?? null,
    },
    notes: longStr(r.notes, 3000),
  }
}

/** The work list the browser sent, cleaned: unknown kinds and bad fields are dropped. Saved and sent details are kept only as labels. */
export function cleanWork(raw: unknown): WorkItem[] {
  if (!Array.isArray(raw)) return []
  const out: WorkItem[] = []
  for (const item of raw.slice(-MAX_WORK_ITEMS)) {
    const r = obj(item)
    const id = typeof r.id === 'string' && ID_RE.test(r.id) ? r.id : null
    if (!id) continue
    if (r.kind === 'quote') {
      const saved = obj(r.saved)
      const sent = obj(r.sent)
      const quoteId = typeof saved.quoteId === 'string' && UUID_RE.test(saved.quoteId) ? saved.quoteId : null
      out.push({
        kind: 'quote',
        id,
        status: quoteId ? (r.status === 'sent' ? 'sent' : 'saved') : 'draft',
        draft: cleanDraft(r.draft),
        // Worked out again on the server whenever it matters; the browser's copy is only for showing.
        preview: null,
        missing: [],
        problem: null,
        saved: quoteId
          ? {
              quoteId,
              number: str(saved.number, 40) ?? 'Quote',
              href: `/portal/admin/quotes/${quoteId}/`,
              buyerLink: str(saved.buyerLink, 500) ?? '',
              total: num(saved.total, 0, 100_000_000) ?? 0,
              expiresAt: str(saved.expiresAt, 40) ?? '',
            }
          : null,
        sent: quoteId && str(sent.to, 160) ? { to: str(sent.to, 160)!, at: str(sent.at, 40) ?? '', emailed: sent.emailed === true, payUrl: str(sent.payUrl, 500) } : null,
        updatedAt: str(r.updatedAt, 40) ?? new Date(0).toISOString(),
      })
    } else if (r.kind === 'log') {
      const about = obj(r.about)
      out.push({
        kind: 'log',
        id,
        noteId: str(r.noteId, 64) ?? '',
        about: { type: pick(about.type, LIVE_RECORD_TYPES.map((t) => t.key)) ?? 'other', id: str(about.id, 64), label: str(about.label, 200) ?? '', href: null },
        type: pick(r.type, LIVE_LOG_TYPES.map((t) => t.key)) ?? 'note',
        note: longStr(r.note, 4000) ?? '',
        followUpOn: typeof r.followUpOn === 'string' && DAY_RE.test(r.followUpOn) ? r.followUpOn : null,
        at: str(r.at, 40) ?? '',
      })
    } else if (r.kind === 'lead') {
      const leadId = typeof r.leadId === 'string' && UUID_RE.test(r.leadId) ? r.leadId : null
      if (!leadId) continue
      out.push({
        kind: 'lead',
        id,
        leadId,
        name: str(r.name, 120) ?? 'Lead',
        company: str(r.company, 160),
        email: str(r.email, 160),
        phone: str(r.phone, 40),
        interest: str(r.interest, 200),
        href: `/portal/admin/leads/${leadId}/`,
        at: str(r.at, 40) ?? '',
      })
    }
  }
  return out
}

/** The work as the model is told it each turn: short, one line per item, the quote being built in full. */
export function describeWork(work: WorkItem[]): string[] {
  if (!work.length) return ['Nothing on the work board yet.']
  const lines = ['On the work board (newest last):']
  for (const w of work) {
    if (w.kind === 'quote') {
      const d = w.draft
      const who = d.audience === 'contractor' ? `contractor ${d.contractor?.name ?? '(not picked)'}` : 'a customer'
      const status = w.status === 'draft' ? 'not saved yet' : w.status === 'saved' ? `saved as ${w.saved?.number}, not sent` : `${w.saved?.number}, sent to ${w.sent?.to}`
      lines.push(`- Quote ${w.id} (${status}) for ${who}: ${JSON.stringify({ buyer: d.buyer, roof: d.roof, notes: d.notes })}`)
    } else if (w.kind === 'log') {
      lines.push(`- Logged ${w.type} about ${w.about.type} "${w.about.label}"${w.followUpOn ? `, follow up ${w.followUpOn}` : ''}`)
    } else {
      lines.push(`- New lead ${w.name}${w.company ? ` (${w.company})` : ''}`)
    }
  }
  return lines
}

/** A short id for a new work item. */
export function newWorkId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-4)}`
}
