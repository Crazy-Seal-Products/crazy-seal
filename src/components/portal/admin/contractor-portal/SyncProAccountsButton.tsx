'use client'

import { ActionButton } from '@/components/portal/admin/controls'
import { syncProAccountsAction } from '@/lib/portal/admin/portal-sync-actions'

/** Links every Pro Hub account to its matching contractor's portal (adds team rows only; nothing is deleted). */
export function SyncProAccountsButton() {
  return (
    <ActionButton
      action={syncProAccountsAction}
      confirm="Make each Pro Hub account the owner of its contractor? An account is linked only when its email is the exact email on one contractor with no owner yet, and the person has opened a link we emailed to that address. Nobody gets an email, and no account, order or warranty is changed or deleted."
    >
      Bring Pro Hub accounts over
    </ActionButton>
  )
}
