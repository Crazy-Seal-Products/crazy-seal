import type { Metadata } from 'next'
import { requireAccount } from '@/lib/contractor/guard'
import { SupportView } from '@/components/contractor/support/SupportView'

export const metadata: Metadata = { title: 'Crazy Curtis' }

/** Crazy Curtis (the support agent, in writing) and requests to the Crazy Seal team: what Pro Hub's Support tab had. */
export default async function SupportPage() {
  await requireAccount()
  return <SupportView />
}
