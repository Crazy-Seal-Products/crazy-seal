import { createAdminClient } from '@/lib/supabase/admin'
import { readOnboarding } from './data'

/**
 * An account that got started on its own automatic company and has since been
 * moved to its real contractor (getViewerState, src/lib/contractor/viewer.ts)
 * keeps what it did: its finished steps are copied to the real contractor
 * (steps that company already has stay as they are), and when the automatic
 * company was Qualified and the real one isn't, the real one becomes
 * Qualified with the same date (and likewise for keeping their discounts).
 * Practice makes none of the records that keep
 * an automatic company from being released, so without this the move would
 * lose it all. Best effort: logged, never thrown, so a sign-in never fails
 * over it. Server only.
 */
export async function carryOnboarding(fromContractorId: string, toContractorId: string): Promise<void> {
  try {
    const from = await readOnboarding(fromContractorId)
    const steps = Object.entries(from.steps)
    if (!from.available || (!steps.length && !from.qualifiedAt && !from.discountsKeptAt)) return
    const db = createAdminClient()
    if (steps.length) {
      const { error } = await db.from('contractor_onboarding_steps').upsert(
        steps.map(([step, row]) => ({
          contractor_id: toContractorId,
          step,
          completed_at: row.at,
          completed_by: row.byId,
          completed_by_name: row.byName,
          data: row.data,
        })),
        { onConflict: 'contractor_id,step', ignoreDuplicates: true },
      )
      if (error) console.error('[onboarding] carry steps', error.message)
    }
    if (!from.qualifiedAt && !from.discountsKeptAt) return
    const { error: rowError } = await db.from('contractor_onboarding').upsert({ contractor_id: toContractorId }, { onConflict: 'contractor_id', ignoreDuplicates: true })
    if (rowError) return console.error('[onboarding] carry qualified row', rowError.message)
    if (from.discountsKeptAt) {
      const { error } = await db
        .from('contractor_onboarding')
        .update({ discounts_kept_at: from.discountsKeptAt, discounts_kept_by: from.discountsKeptBy, updated_at: new Date().toISOString() })
        .eq('contractor_id', toContractorId)
        .is('discounts_kept_at', null)
      if (error) console.error('[onboarding] carry kept discounts', error.message)
    }
    if (from.qualifiedAt) {
      const { error } = await db
        .from('contractor_onboarding')
        .update({ qualified_at: from.qualifiedAt, qualified_by: from.qualifiedBy, note: 'Qualified on their own account before Crazy Seal linked them here', updated_at: new Date().toISOString() })
        .eq('contractor_id', toContractorId)
        .is('qualified_at', null)
      if (error) console.error('[onboarding] carry qualified', error.message)
    }
  } catch (err) {
    console.error('[onboarding] carry', err)
  }
}
