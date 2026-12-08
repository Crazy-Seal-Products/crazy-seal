import type { Metadata } from 'next'
import { requireAccount } from '@/lib/contractor/guard'
import { getProgramContent } from '@/lib/portal/accelerator'
import { ResourcesView } from '@/components/contractor/resources/ResourcesView'
import { PracticeStepBar } from '@/components/contractor/onboarding/PracticeStepBar'

export const metadata: Metadata = { title: 'Resources' }

/**
 * Every brochure, page, video and guide the training lessons link to, in one
 * library. Opened from getting started (?practice=1) it's the "your marketing"
 * step, with its Done bar on top.
 */
export default async function ResourcesPage({ searchParams }: { searchParams: Promise<{ practice?: string }> }) {
  const { viewer } = await requireAccount('resources.view')
  const [{ modules }, sp] = await Promise.all([getProgramContent(), searchParams])
  return (
    <>
      {sp.practice === '1' && <PracticeStepBar viewer={viewer} step="marketing" />}
      <ResourcesView modules={modules} />
    </>
  )
}
