/**
 * The message for a save the database refused because the company it was going into has moved:
 * an automatic company whose owner joined a real contractor (contractor_record_guard,
 * 039_contractor_team_guards.sql), or one already deleted (its foreign key). Null for any other error.
 */
export const COMPANY_MOVED = 'Your account has moved to your contractor’s company. Reload the page and save it there.'

export function movedCompanyMessage(err: unknown): string | null {
  const text = err instanceof Error ? err.message : typeof err === 'object' && err && 'message' in err ? String((err as { message: unknown }).message) : String(err ?? '')
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : ''
  if (text.includes('company_moved')) return COMPANY_MOVED
  // The foreign key from a contractor's record to its (deleted) company, thrown as an error or its text.
  if ((code === '23503' || /violates foreign key constraint/.test(text)) && /contractor_id|contractors/.test(text)) return COMPANY_MOVED
  return null
}
