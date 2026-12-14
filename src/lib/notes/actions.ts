'use server'

import { revalidatePath } from 'next/cache'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { finishFollowUp } from './staff-notes'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Done in My follow-ups: only the person's own (staff-notes.ts). */
export async function finishFollowUpAction(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = await requirePortalAdmin()
  if (!UUID_RE.test(String(id))) return { ok: false, error: 'That follow-up wasn’t found.' }
  const ok = await finishFollowUp(id, admin.email)
  revalidatePath('/portal/admin/today')
  revalidatePath('/portal/admin/today/follow-ups')
  return ok ? { ok: true } : { ok: false, error: 'That follow-up wasn’t found, or was done already.' }
}
