import type { Metadata } from 'next'
import { requirePortal } from '@/lib/contractor/guard'
import { getPipeline } from '@/lib/contractor/pipeline'
import { can } from '@/lib/contractor/roles'
import { PipelineView } from '@/components/contractor/pipeline/PipelineView'

export const metadata: Metadata = { title: 'Leads & quotes' }

type SearchParams = Promise<Record<string, string | string[] | undefined>>

/**
 * Leads & quotes: the contractor's leads, open Crazy Seal quotes and jobs on
 * one phone-sized screen (src/lib/contractor/pipeline.ts). Every role on a
 * team can open it and sees what its own pages would show; ?who=mine starts a
 * whole-company role on its own records.
 */
export default async function PipelinePage({ searchParams }: { searchParams: SearchParams }) {
  // Read-only: opening it (also in View as) changes nothing. A checkout whose held price ended shows
  // as Price expired here without waiting for the Quotes list's sweep to close it.
  const viewer = await requirePortal('projects.view')
  const sp = await searchParams
  const data = await getPipeline(viewer)
  return <PipelineView data={data} canViewAll={can(viewer.role, 'sales.view_all')} initialWho={sp.who === 'mine' ? 'mine' : 'all'} />
}
