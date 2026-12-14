import type { Metadata } from 'next'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { LIVE_NAME } from '@/lib/agent/live/config'

export const metadata: Metadata = { title: LIVE_NAME }

// The shared admin layout owns the microphone, conversation and board across route changes.
export default async function CurtisLivePage() {
  await requirePortalAdmin('help')
  return null
}
