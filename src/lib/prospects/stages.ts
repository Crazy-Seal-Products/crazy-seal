/**
 * Prospects' words and choices (Admin > Marketing > Prospects): the pipeline's stages, the
 * reasons a company isn't a fit, and what a research entry records. Plain module (no server
 * imports), shared by the pages, their client parts and the server actions.
 *
 * A lead came to us; a prospect is a company we found and are checking. The flow:
 * Not checked → Researching → Good fit → Reached out → Talking → Won, or Not a fit.
 */
import { FIT_REASONS, type FitReason, type FitTier } from './fit'

export const PROSPECT_STAGES = [
  { key: 'new', label: 'Not checked', short: 'Not checked', closed: false, help: 'Nobody has looked into this company yet. Every company on the list starts here.' },
  { key: 'researching', label: 'Researching', short: 'Researching', closed: false, help: 'Someone looked and needs more information before deciding.' },
  { key: 'good_fit', label: 'Good fit', short: 'Good fit', closed: false, help: 'Research says they do commercial or flat-roof work: someone should reach out.' },
  { key: 'reached_out', label: 'Reached out', short: 'Reached out', closed: false, help: 'We emailed, called or messaged them and are waiting to hear back.' },
  { key: 'talking', label: 'Talking', short: 'Talking', closed: false, help: 'They answered and we are in a conversation with them.' },
  { key: 'won', label: 'Won', short: 'Won', closed: true, help: 'They became a Crazy Seal contractor or customer.' },
  { key: 'not_fit', label: 'Not a fit', short: 'Not a fit', closed: true, help: 'Not right for us (with the reason why), or not interested.' },
] as const

export type ProspectStage = (typeof PROSPECT_STAGES)[number]['key']

export const STAGE_KEYS: readonly ProspectStage[] = PROSPECT_STAGES.map((s) => s.key)

/** The stages on the board: every stage but Not checked (that's the research queue, 60,000 companies). */
export const BOARD_STAGES: readonly ProspectStage[] = STAGE_KEYS.filter((s) => s !== 'new')

/** The stages saving research can move a company between. Once someone reaches out, only a move does. */
export const RESEARCH_STAGES: readonly ProspectStage[] = ['new', 'researching', 'good_fit', 'not_fit']

export function isStage(v: unknown): v is ProspectStage {
  return typeof v === 'string' && (STAGE_KEYS as readonly string[]).includes(v)
}

export function stageLabel(key: string | null | undefined): string {
  return PROSPECT_STAGES.find((s) => s.key === key)?.label ?? 'Not checked'
}

export function isClosedStage(key: string | null | undefined): boolean {
  return PROSPECT_STAGES.some((s) => s.key === key && s.closed)
}

/** The dot beside a stage's name, on the board and in lists. */
export const STAGE_DOT: Record<ProspectStage, string> = {
  new: 'bg-adm-faint',
  researching: 'bg-sky-400',
  good_fit: 'bg-adm-green',
  reached_out: 'bg-violet-400',
  talking: 'bg-adm-gold',
  won: 'bg-adm-blue-bright',
  not_fit: 'bg-adm-red',
}

/** The stage research would move a company to (the same rule as prospect_research_stage in 069). */
export function stageAfterResearch(stage: ProspectStage, verdict: Verdict): ProspectStage {
  if (!RESEARCH_STAGES.includes(stage)) return stage
  return verdict === 'good_fit' ? 'good_fit' : verdict === 'not_fit' ? 'not_fit' : 'researching'
}

export const NOT_FIT_REASONS = [
  { key: 'residential', label: 'Homes only' },
  { key: 'too_small', label: 'Too small' },
  { key: 'not_roofer', label: 'Not a roofer' },
  { key: 'closed', label: 'Out of business' },
  { key: 'duplicate', label: 'Same company as another' },
  { key: 'not_interested', label: 'Not interested' },
  { key: 'other', label: 'Other (say in the notes)' },
] as const

export type NotFitReason = (typeof NOT_FIT_REASONS)[number]['key']

export function isNotFitReason(v: unknown): v is NotFitReason {
  return typeof v === 'string' && NOT_FIT_REASONS.some((r) => r.key === v)
}

export function notFitLabel(key: string | null | undefined): string | null {
  return NOT_FIT_REASONS.find((r) => r.key === key)?.label ?? null
}

// ─── Research entries ────────────────────────────────────────────────────────────────────────

export const VERDICTS = [
  { key: 'good_fit', label: 'Good fit', hint: 'They do commercial or flat-roof work', shortcut: '1' },
  { key: 'need_info', label: 'Need more info', hint: 'Can’t tell yet: come back to it', shortcut: '2' },
  { key: 'not_fit', label: 'Not a fit', hint: 'Not right for us, and why', shortcut: '3' },
] as const

export type Verdict = (typeof VERDICTS)[number]['key']

export function isVerdict(v: unknown): v is Verdict {
  return typeof v === 'string' && VERDICTS.some((x) => x.key === v)
}

export function verdictLabel(key: string | null | undefined): string | null {
  return VERDICTS.find((v) => v.key === key)?.label ?? null
}

/** Where someone looked. Opening the Website, Maps or LinkedIn button on a company ticks its box. */
export const CHECKED = [
  { key: 'website', label: 'Website' },
  { key: 'maps', label: 'Google Maps' },
  { key: 'google', label: 'Google search' },
  { key: 'linkedin_company', label: 'LinkedIn page' },
  { key: 'linkedin_people', label: 'LinkedIn people' },
  { key: 'reviews', label: 'Reviews and photos' },
  { key: 'phone_call', label: 'Phone call' },
  { key: 'other', label: 'Other' },
] as const

export type CheckedKey = (typeof CHECKED)[number]['key']

export function checkedLabel(key: string): string {
  return CHECKED.find((c) => c.key === key)?.label ?? key
}

/** The quick answers a research entry records. "unknown" is "Can't tell". */
export const FINDING_QUESTIONS = [
  {
    key: 'commercial',
    label: 'Commercial work?',
    help: 'Do they roof businesses, warehouses, schools, churches or apartment buildings (not only houses)?',
    options: [
      { key: 'yes', label: 'Yes' },
      { key: 'some', label: 'Some' },
      { key: 'no', label: 'No' },
      { key: 'unknown', label: 'Can’t tell' },
    ],
  },
  {
    key: 'flat',
    label: 'Flat roofs?',
    help: 'Do they work on flat or low-slope roofs (TPO, EPDM, PVC, modified bitumen, built-up)?',
    options: [
      { key: 'yes', label: 'Yes' },
      { key: 'no', label: 'No' },
      { key: 'unknown', label: 'Can’t tell' },
    ],
  },
  {
    key: 'coatings',
    label: 'Roof coatings?',
    help: 'Do they already put coatings on roofs (silicone, acrylic, elastomeric, spray foam)? If yes, they know the work; Crazy Seal is a coating.',
    options: [
      { key: 'yes', label: 'Already does' },
      { key: 'no', label: 'Doesn’t' },
      { key: 'unknown', label: 'Can’t tell' },
    ],
  },
] as const

export type FindingKey = (typeof FINDING_QUESTIONS)[number]['key']

/** Roof systems they say they install. */
export const SYSTEMS = [
  { key: 'tpo', label: 'TPO' },
  { key: 'epdm', label: 'EPDM' },
  { key: 'pvc', label: 'PVC' },
  { key: 'mod_bit', label: 'Mod-bit' },
  { key: 'built_up', label: 'Built-up' },
  { key: 'metal', label: 'Metal' },
  { key: 'coatings', label: 'Coatings' },
  { key: 'spray_foam', label: 'Spray foam' },
] as const

export interface Findings {
  commercial?: string
  flat?: string
  coatings?: string
  systems?: string[]
  website_dead?: boolean
}

/** The answer's words for a finding ("Some", "Already does"), or null. */
export function findingLabel(question: FindingKey, value: string | undefined): string | null {
  const q = FINDING_QUESTIONS.find((x) => x.key === question)
  return q?.options.find((o) => o.key === value)?.label ?? null
}

export function systemLabel(key: string): string {
  return SYSTEMS.find((s) => s.key === key)?.label ?? key
}

/** Findings as they're stored: only known keys and values. */
export function cleanFindings(input: unknown): Findings {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const out: Findings = {}
  for (const q of FINDING_QUESTIONS) {
    const v = raw[q.key]
    if (typeof v === 'string' && q.options.some((o) => o.key === v)) out[q.key] = v
  }
  if (Array.isArray(raw.systems)) {
    const systems = raw.systems.filter((s): s is string => typeof s === 'string' && SYSTEMS.some((x) => x.key === s))
    if (systems.length) out.systems = [...new Set(systems)]
  }
  if (raw.website_dead === true) out.website_dead = true
  return out
}

// ─── Fit ─────────────────────────────────────────────────────────────────────────────────────

export const FIT_TIERS = [
  { key: 'strong', label: 'Strong', help: 'The list says enough to make a commercial flat-roof contractor likely: the words in its name, its size, its job titles.' },
  { key: 'possible', label: 'Possible', help: 'Some signs point to commercial work. Worth a look.' },
  { key: 'unlikely', label: 'Unlikely', help: 'Nothing on the list points to commercial work, or it looks like a homes-only roofer or another trade.' },
] as const

export function fitLabel(key: string | null | undefined): string {
  return FIT_TIERS.find((f) => f.key === key)?.label ?? 'Unlikely'
}

export function fitReasonLabel(key: string): string {
  return (FIT_REASONS as Record<string, { label: string }>)[key]?.label ?? key
}

export function isGoodReason(key: string): boolean {
  return ((FIT_REASONS as Record<string, { points: number }>)[key]?.points ?? 0) > 0
}

export type { FitReason, FitTier }

// ─── Last checked ────────────────────────────────────────────────────────────────────────────

export type Freshness = 'never' | 'fresh' | 'aging' | 'stale'

/** Green up to 90 days, amber up to a year, red after. */
export function freshness(lastChecked: string | null | undefined, now = Date.now()): Freshness {
  if (!lastChecked) return 'never'
  const days = (now - new Date(lastChecked).getTime()) / 86_400_000
  return days <= 90 ? 'fresh' : days <= 365 ? 'aging' : 'stale'
}

// ─── Lists ───────────────────────────────────────────────────────────────────────────────────

/** Size filters: at least this many staff (as the list or research says). */
export const SIZES = [
  { key: '', label: 'Any size' },
  { key: '10', label: '10+ staff' },
  { key: '25', label: '25+ staff' },
  { key: '50', label: '50+ staff' },
] as const

export const PAGE_SIZE = 50

/** The id in a prospect's address (/portal/admin/prospects/123/): a whole number. */
export function prospectId(raw: unknown): number | null {
  const s = String(raw ?? '')
  if (!/^\d{1,15}$/.test(s)) return null
  const n = Number(s)
  return n > 0 && Number.isSafeInteger(n) ? n : null
}

/** Where a company's research and contacts live. */
export function prospectHref(id: number | string): string {
  return `/portal/admin/prospects/${id}/`
}
