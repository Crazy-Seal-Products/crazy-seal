import { curtisStatus } from '@/lib/agent/limits'
import type { AccountViewer } from '@/lib/contractor/viewer'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * Why Curtis can't chat in a base view (View as of a roster contractor with no account). Only why: the
 * chat adds, once, that what they type goes to the Crazy Seal team (CurtisChat; curtisStatus too).
 */
export const NO_ACCOUNT = 'This portal has no account yet, so Curtis can’t keep a chat.'

/**
 * Crazy Curtis for one portal account, as the corner button and the Crazy
 * Curtis page need it: whether he answers (or his box sends to the team
 * instead, and why), how many of their requests have a reply they haven't
 * read, the key this browser tab keeps their chat under (a View as apart from
 * the account's own), and the account (its browser keeps training progress).
 */
export async function curtisFor(account: AccountViewer) {
  const [status, unread] = await Promise.all([
    account.hasAccount
      ? curtisStatus('contractor').then((s) => ({ available: s.available, message: s.message }))
      : Promise.resolve({ available: false, message: NO_ACCOUNT }),
    account.hasAccount
      ? createAdminClient()
          .from('support_tickets')
          .select('id', { count: 'exact', head: true })
          .eq('pro_user_id', account.proUserId)
          .eq('pro_unread', true)
          .then(({ count }) => count ?? 0, () => 0)
      : Promise.resolve(0),
  ])
  return { status, unread, chatKey: `portal:${account.proUserId}${account.viewAs ? ':view' : ''}`, proUserId: account.proUserId }
}
