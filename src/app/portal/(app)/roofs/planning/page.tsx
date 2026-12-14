import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { requirePortal } from '@/lib/contractor/guard'
import { can } from '@/lib/contractor/roles'
import { loadRoofWorkspace, roofPerms } from '@/lib/contractor/roofs'
import { PlanningView } from '@/components/contractor/roofs/PlanningView'
import { RoofsSetup } from '@/components/contractor/roofs/roof-kit'

export const metadata: Metadata = { title: 'Budget & planning' }

/** Budget & planning: each roof's plan by year, the yearly totals, and every item's status. */
export default async function RoofPlanningPage() {
  const viewer = await requirePortal('roofs.view')
  // All about money: without See prices (a Team member's switch) there's nothing here for them.
  if (!can(viewer, 'prices.view')) notFound()
  const perms = roofPerms(viewer)
  const loaded = await loadRoofWorkspace(viewer, { plans: true })
  if (!loaded.ready) return <RoofsSetup kicker="Budget & planning" title="Budget & planning" />
  return <PlanningView workspace={loaded.data} perms={perms} />
}
