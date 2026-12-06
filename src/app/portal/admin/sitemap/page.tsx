import type { Metadata } from 'next'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { PageHeader } from '@/components/portal/admin/ui'
import { SitemapManager } from '@/components/portal/admin/sitemap/SitemapManager'

export const metadata: Metadata = { title: 'Sitemap' }

export default async function AdminSitemapPage() {
  // Like every admin page: someone without the Sitemap section gets the no-access page, not a broken one.
  await requirePortalAdmin('sitemap')
  return (
    <>
      <PageHeader title="Sitemap" description="Every route on the new site plus every legacy WordPress URL and where it goes." />
      <SitemapManager />
    </>
  )
}
