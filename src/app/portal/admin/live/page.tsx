import type { Metadata } from 'next'
import { adminCan, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { one, type SearchParams } from '@/lib/portal/admin/params'
import { curtisStatus } from '@/lib/agent/limits'
import { isConfigured } from '@/lib/ai/config'
import { LIVE_NAME, liveSettings } from '@/lib/agent/live/config'
import { CurtisLive } from '@/components/curtis/live/CurtisLive'

export const metadata: Metadata = { title: LIVE_NAME }

/**
 * Curtis Live (docs/agents/architecture.md, section 7b), for every staff role
 * (Support, where the support Curtis lives, is everyone's too): what he can do
 * is what the person's role can, since his tools are filtered by it.
 * ?start=quote|log|lead|followups opens a fresh conversation with that task
 * (the dashboard's cards).
 */
export default async function CurtisLivePage({ searchParams }: { searchParams: SearchParams }) {
  const admin = await requirePortalAdmin('help')
  const start = one((await searchParams).start) ?? null
  const [status, canQuotes, canLeads] = await Promise.all([curtisStatus(), adminCan('quotes'), adminCan('leads')])
  const unavailable = !status.available
    ? `${LIVE_NAME} is switched off for now. The pages’ own buttons still work.`
    : !isConfigured(liveSettings().model)
      ? `${LIVE_NAME} can’t reach his AI right now. The pages’ own buttons still work.`
      : null
  return <CurtisLive email={admin.email.toLowerCase()} firstName={admin.name.split(' ')[0] ?? ''} start={start} unavailable={unavailable} canQuotes={canQuotes} canLeads={canLeads} />
}
