import Link from 'next/link'
import { Empty, PageHeader, Panel } from '@/components/portal/admin/ui'
import { BUTTON } from '@/components/portal/admin/styles'

/**
 * An admin page asked for something that isn't there (an order, customer or
 * contractor with a wrong or old id), drawn inside the admin so the menu stays.
 * Addresses no admin route matches still get the site's plain 404.
 */
export default function AdminNotFound() {
  return (
    <>
      <PageHeader title="We can’t find that" description="The record may have been removed, or the link is wrong." />
      <Panel title="What now">
        <Empty>
          Search for it at the top of the page, or{' '}
          <Link href="/portal/admin/" className={`${BUTTON.default} ml-1 align-middle`}>
            Back to admin home
          </Link>
        </Empty>
      </Panel>
    </>
  )
}
