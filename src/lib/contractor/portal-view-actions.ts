'use server'

import { cookies } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { cookieValue, isPortalView, PORTAL_VIEW_COOKIE, VIEW_AS_PORTAL_VIEW_COOKIE, viewKey } from './portal-view'
import { getViewerState } from './viewer'

/** No such column yet: 066_simple_portal_team.sql isn't applied. */
const notThereYet = (error: { code?: string } | null | undefined) => ['PGRST204', '42703'].includes(error?.code ?? '')

const COOKIE = { path: '/portal', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax', httpOnly: true } as const

/**
 * The simple portal or View all, from the switch at the top right
 * (src/lib/contractor/portal-view.ts). Saved on the person's account, or in
 * this browser before 066; in View as, only in the staff member's browser, for
 * that view. Changes nothing but which menu and home page they see: every page
 * still checks their access itself.
 */
export async function setPortalView(view: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isPortalView(view)) return { ok: false, error: 'Pick the simple portal or View all.' }
  const state = await getViewerState()
  if (state.status === 'signed_out') return { ok: false, error: 'Your session ended. Sign in again.' }
  const account = state.status === 'ok' ? state.viewer : state.account
  const contractorId = state.status === 'ok' ? state.viewer.contractor.id : null
  const jar = await cookies()
  const secure = process.env.NODE_ENV === 'production'
  const value = cookieValue(viewKey(account, contractorId), view)

  if (account.viewAs) {
    // Staff looking in: their own browser, this view only. The person's account is never touched.
    jar.set(VIEW_AS_PORTAL_VIEW_COOKIE, value, { ...COOKIE, secure, maxAge: 60 * 60 * 2 })
  } else {
    const { error } = await createAdminClient().from('pro_users').update({ portal_view: view }).eq('id', account.proUserId)
    if (error && !notThereYet(error)) {
      console.error('[portal-view] save failed', error.message)
      return { ok: false, error: 'Could not switch. Try again.' }
    }
    if (error) console.warn('[portal-view] pro_users.portal_view is not there yet (066); remembering the choice in this browser')
    // This browser too, so the choice holds here before 066 and while the account write catches up.
    jar.set(PORTAL_VIEW_COOKIE, value, { ...COOKIE, secure })
  }
  revalidatePath('/portal', 'layout')
  return { ok: true }
}
