import type { Metadata } from 'next'
import { requireAccount } from '@/lib/contractor/guard'
import { curtisFor } from '@/lib/agent/dealer/status'
import { createAdminClient } from '@/lib/supabase/admin'
import { SupportView, type RequestRow } from '@/components/contractor/support/SupportView'

export const metadata: Metadata = { title: 'Crazy Curtis' }

type SearchParams = Promise<Record<string, string | string[] | undefined>>

/**
 * The Crazy Curtis page (the menu's Support item; what Pro Hub's Support tab
 * became): Curtis's chat on the page, and the account's requests to the Crazy
 * Seal team beside it. `?ticket=<id>` (the link in a reply's email) opens that
 * request, when it's theirs.
 */
export default async function SupportPage({ searchParams }: { searchParams: SearchParams }) {
  const { account } = await requireAccount()
  const [curtis, requests] = await Promise.all([
    curtisFor(account),
    account.hasAccount
      ? createAdminClient()
          .from('support_tickets')
          .select('id, number, status, subject, pro_unread, updated_at')
          .eq('pro_user_id', account.proUserId)
          .order('updated_at', { ascending: false })
          .limit(30)
          .returns<RequestRow[]>()
          .then(({ data }) => data ?? [])
      : Promise.resolve([] as RequestRow[]),
  ])
  const ticket = (await searchParams).ticket
  const openRequest = typeof ticket === 'string' && requests.some((r) => r.id === ticket) ? ticket : null
  return (
    <SupportView
      firstName={account.firstName}
      chatKey={curtis.chatKey}
      proUserId={curtis.proUserId}
      status={curtis.status}
      requests={requests}
      openRequest={openRequest}
    />
  )
}
