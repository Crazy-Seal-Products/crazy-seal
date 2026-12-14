import { cache } from 'react'
import { createAdminClient } from '@/lib/supabase/admin'
import { isOnboardingStep, type OnboardingStep, type StepsDone } from './steps'

/**
 * Reading a contractor's onboarding (065): Qualified (contractor_onboarding)
 * and the steps they finished (contractor_onboarding_steps). Server only.
 * Before 065 is applied the tables aren't there: everything reads as "not
 * available" (logged), the portal says onboarding isn't switched on yet, and
 * no discount is locked (pricing_settings.qualified_discounts is 065's too).
 */

/** qualified_by when the contractor finished onboarding themselves (otherwise it's a staff email). */
export const QUALIFIED_BY_ONBOARDING = 'onboarding'

/** discounts_kept_by when Pricing's tick kept them: they already had the discount (otherwise it's a staff email). */
export const KEPT_ALREADY_HAD = 'already_had'

export interface StepRow {
  at: string
  byId: string | null
  byName: string | null
  data: Record<string, unknown>
}

export interface OnboardingRecord {
  /** False before 065 is applied. */
  available: boolean
  qualifiedAt: string | null
  /** QUALIFIED_BY_ONBOARDING, or the staff member who marked it. */
  qualifiedBy: string | null
  /** Staff's note when they marked or cleared it. */
  note: string | null
  /** Set: their discounts that need Qualified apply anyway (they already had one when Pricing ticked it, or staff kept them). They still get started. */
  discountsKeptAt: string | null
  /** KEPT_ALREADY_HAD, or the staff member who kept them. */
  discountsKeptBy: string | null
  updatedAt: string | null
  updatedBy: string | null
  steps: Partial<Record<OnboardingStep, StepRow>>
}

const EMPTY: Omit<OnboardingRecord, 'available'> = { qualifiedAt: null, qualifiedBy: null, note: null, discountsKeptAt: null, discountsKeptBy: null, updatedAt: null, updatedBy: null, steps: {} }

/** PostgREST / Postgres saying the table isn't there (065 not applied). */
export function missingTable(error: { code?: string } | null | undefined): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205'
}

let warned = false
function warnMissing() {
  if (warned) return
  warned = true
  console.error('[onboarding] the onboarding tables are missing: apply supabase/migrations/065_contractor_onboarding.sql. Until then onboarding is off and no discount is locked.')
}

interface OnboardingRow {
  contractor_id: string
  qualified_at: string | null
  qualified_by: string | null
  note: string | null
  discounts_kept_at: string | null
  discounts_kept_by: string | null
  updated_at: string | null
  updated_by: string | null
}

interface StepDbRow {
  contractor_id: string
  step: string
  completed_at: string
  completed_by: string | null
  completed_by_name: string | null
  data: Record<string, unknown> | null
}

/** One contractor's onboarding, read fresh (for writes). Throws on a database error other than 065 missing. */
export async function readOnboarding(contractorId: string): Promise<OnboardingRecord> {
  const db = createAdminClient()
  const [head, steps] = await Promise.all([
    db.from('contractor_onboarding').select('contractor_id, qualified_at, qualified_by, note, discounts_kept_at, discounts_kept_by, updated_at, updated_by').eq('contractor_id', contractorId).maybeSingle<OnboardingRow>(),
    db.from('contractor_onboarding_steps').select('contractor_id, step, completed_at, completed_by, completed_by_name, data').eq('contractor_id', contractorId).returns<StepDbRow[]>(),
  ])
  if (missingTable(head.error) || missingTable(steps.error)) {
    warnMissing()
    return { available: false, ...EMPTY }
  }
  if (head.error) throw new Error(`contractor_onboarding: ${head.error.message}`)
  if (steps.error) throw new Error(`contractor_onboarding_steps: ${steps.error.message}`)
  const out: OnboardingRecord = {
    available: true,
    qualifiedAt: head.data?.qualified_at ?? null,
    qualifiedBy: head.data?.qualified_by ?? null,
    note: head.data?.note ?? null,
    discountsKeptAt: head.data?.discounts_kept_at ?? null,
    discountsKeptBy: head.data?.discounts_kept_by ?? null,
    updatedAt: head.data?.updated_at ?? null,
    updatedBy: head.data?.updated_by ?? null,
    steps: {},
  }
  for (const s of steps.data ?? []) {
    if (!isOnboardingStep(s.step)) continue
    out.steps[s.step] = { at: s.completed_at, byId: s.completed_by, byName: s.completed_by_name, data: s.data ?? {} }
  }
  return out
}

/** The same, once per request (pages). */
export const getOnboarding = cache(readOnboarding)

/** What qualifying reads: Qualified and the row's last change, then the steps. */
export interface QualifyRead {
  /** False before 065. */
  available: boolean
  /** The company's row as read, or null when it has none yet. */
  head: { qualifiedAt: string | null; updatedAt: string | null } | null
  steps: StepsDone
}

/**
 * For making a company Qualified: Qualified first, then the steps, never both
 * at once. Staff taking Qualified away clear the steps first and Qualified
 * after (setContractorQualified), so a steps read that comes after a
 * Qualified read can't see steps that were cleared before it (the bug of
 * 2026-12-14: steps read before staff cleared them, Qualified read after,
 * and the company was Qualified again with no steps). The caller writes only
 * if the row is still as read (its updated_at). Throws on a database error
 * other than 065 missing.
 */
export async function readForQualify(contractorId: string): Promise<QualifyRead> {
  const db = createAdminClient()
  const head = await db.from('contractor_onboarding').select('qualified_at, updated_at').eq('contractor_id', contractorId).maybeSingle<{ qualified_at: string | null; updated_at: string | null }>()
  if (missingTable(head.error)) {
    warnMissing()
    return { available: false, head: null, steps: {} }
  }
  if (head.error) throw new Error(`contractor_onboarding: ${head.error.message}`)
  const steps = await db.from('contractor_onboarding_steps').select('step, completed_at, completed_by_name').eq('contractor_id', contractorId).returns<Pick<StepDbRow, 'step' | 'completed_at' | 'completed_by_name'>[]>()
  if (missingTable(steps.error)) {
    warnMissing()
    return { available: false, head: null, steps: {} }
  }
  if (steps.error) throw new Error(`contractor_onboarding_steps: ${steps.error.message}`)
  const done: StepsDone = {}
  for (const s of steps.data ?? []) if (isOnboardingStep(s.step)) done[s.step] = { at: s.completed_at, byName: s.completed_by_name }
  return { available: true, head: head.data ? { qualifiedAt: head.data.qualified_at ?? null, updatedAt: head.data.updated_at ?? null } : null, steps: done }
}

export function stepsDone(record: Pick<OnboardingRecord, 'steps'>): StepsDone {
  const out: StepsDone = {}
  for (const [step, row] of Object.entries(record.steps) as [OnboardingStep, StepRow][]) out[step] = { at: row.at, byName: row.byName }
  return out
}

/**
 * Whether the contractor's discounts that need Qualified apply, for the
 * discount gate: they're Qualified, or they keep their discounts (they
 * already had one when Pricing ticked it, or staff kept them). False before
 * 065 (no discount can be picked then anyway). On any other error: `strict`
 * throws (saving a quote stops, as when the order count can't be read);
 * otherwise it's logged and read as locked (a preview shows the price
 * without the locked discounts).
 */
export async function discountsUnlocked(contractorId: string, opts: { strict?: boolean } = {}): Promise<boolean> {
  const { data, error } = await createAdminClient()
    .from('contractor_onboarding')
    .select('qualified_at, discounts_kept_at')
    .eq('contractor_id', contractorId)
    .maybeSingle<{ qualified_at: string | null; discounts_kept_at: string | null }>()
  if (missingTable(error)) {
    warnMissing()
    return false
  }
  if (error) {
    if (opts.strict) throw new Error(`contractor_onboarding: ${error.message}`)
    console.error('[onboarding] could not read Qualified; showing the price without locked discounts', error.message)
    return false
  }
  return Boolean(data?.qualified_at || data?.discounts_kept_at)
}

/**
 * discountsUnlocked for a page, read only when Pricing has a discount ticked
 * (from the settings the page loads anyway): with nothing ticked there's
 * nothing to unlock, so no read. When the settings didn't load, it's read.
 */
export async function unlockedIfGated(contractorId: string, settings: PromiseLike<{ qualified_discounts: readonly string[] } | null | undefined>): Promise<boolean> {
  const s = await settings
  return s && !s.qualified_discounts.length ? true : discountsUnlocked(contractorId)
}

export interface OnboardingSummary {
  qualifiedAt: string | null
  qualifiedBy: string | null
  /** Steps finished (the current steps only: an old video, marketing or quiz row doesn't count). */
  steps: number
  lastStepAt: string | null
}

/** For the admin's Contractors list: each contractor's Qualified date and steps done. Empty before 065. */
export async function onboardingSummaries(contractorIds: readonly string[]): Promise<{ available: boolean; byId: Map<string, OnboardingSummary> }> {
  const byId = new Map<string, OnboardingSummary>()
  const wanted = new Set(contractorIds.filter(Boolean))
  if (!wanted.size) return { available: true, byId }
  const db = createAdminClient()
  const get = (id: string) => {
    let s = byId.get(id)
    if (!s) byId.set(id, (s = { qualifiedAt: null, qualifiedBy: null, steps: 0, lastStepAt: null }))
    return s
  }
  // Only contractors who started have rows, so both tables are read whole, a page at a time (a read
  // returns at most 1,000 rows), in parallel: a couple of reads however long the list is.
  const page = 1000
  // Ordered by each table's key, so pages never overlap or skip a row.
  const all = async <T,>(table: string, cols: string, order: readonly string[]): Promise<T[] | 'missing'> => {
    const out: T[] = []
    for (let from = 0; ; from += page) {
      let q = db.from(table).select(cols)
      for (const col of order) q = q.order(col)
      const { data, error } = await q.range(from, from + page - 1)
      if (missingTable(error)) return 'missing'
      if (error) throw new Error(`${table}: ${error.message}`)
      out.push(...((data ?? []) as T[]))
      if (!data || data.length < page) return out
    }
  }
  const [heads, steps] = await Promise.all([
    all<Pick<OnboardingRow, 'contractor_id' | 'qualified_at' | 'qualified_by'>>('contractor_onboarding', 'contractor_id, qualified_at, qualified_by', ['contractor_id']),
    all<Pick<StepDbRow, 'contractor_id' | 'completed_at'> & { step: string }>('contractor_onboarding_steps', 'contractor_id, step, completed_at', ['contractor_id', 'step']),
  ])
  if (heads === 'missing' || steps === 'missing') {
    warnMissing()
    return { available: false, byId: new Map() }
  }
  for (const h of heads) if (wanted.has(h.contractor_id)) Object.assign(get(h.contractor_id), { qualifiedAt: h.qualified_at, qualifiedBy: h.qualified_by })
  for (const st of steps) {
    if (!wanted.has(st.contractor_id) || !isOnboardingStep(st.step)) continue
    const x = get(st.contractor_id)
    x.steps += 1
    if (!x.lastStepAt || st.completed_at > x.lastStepAt) x.lastStepAt = st.completed_at
  }
  return { available: true, byId }
}

/** How many contractors are Qualified, for Admin > Pricing. Null before 065 or when it can't be read. */
export async function qualifiedCount(): Promise<number | null> {
  const db = createAdminClient()
  const [{ count, error }, demos] = await Promise.all([
    db.from('contractor_onboarding').select('contractor_id', { count: 'exact', head: true }).not('qualified_at', 'is', null),
    // Staff's "New contractor demo" companies (import_key 'demo:…', at most one per staff member) aren't contractors.
    db.from('contractors').select('id').like('import_key', 'demo:%'),
  ])
  if (missingTable(error)) return null
  if (error || demos.error) {
    console.error('[onboarding] qualified count', (error ?? demos.error)?.message)
    return null
  }
  const demoIds = ((demos.data ?? []) as { id: string }[]).map((d) => d.id)
  if (!demoIds.length) return count ?? 0
  const inDemos = await db.from('contractor_onboarding').select('contractor_id', { count: 'exact', head: true }).not('qualified_at', 'is', null).in('contractor_id', demoIds)
  if (inDemos.error) {
    console.error('[onboarding] qualified count', inDemos.error.message)
    return null
  }
  return Math.max(0, (count ?? 0) - (inDemos.count ?? 0))
}
