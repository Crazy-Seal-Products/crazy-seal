import type { Metadata } from 'next'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { ContractorEditor } from '@/components/portal/admin/ContractorEditor'
import { BackLink, PageHeader } from '@/components/portal/admin/ui'

export const metadata: Metadata = { title: 'Add contractor' }

export default async function AdminAddContractorPage() {
  await requirePortalAdmin('contractors')
  return (
    <>
      <BackLink href="/portal/admin/dealers/contractors/">Contractors</BackLink>
      <PageHeader
        title="Add contractor"
        description="Their page goes live at the page address as soon as you add them, unless you untick Listed publicly. The ZIP places their pin on the maps."
        help={{
          what: 'Add a contractor by hand. Fill in their details, then click “Add contractor” under the preview.',
          points: [
            'Their public page goes live right away, unless you untick “Listed publicly”.',
            'The ZIP places their pin on our contractor maps.',
            'After you add them, their page here lets you link their Shopify customer and invite their team.',
          ],
        }}
      />
      <ContractorEditor contractor={null} />
    </>
  )
}
