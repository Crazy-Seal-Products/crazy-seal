import type { Metadata } from 'next'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { PageHeader } from '@/components/portal/admin/ui'
import { SitemapManager } from '@/components/portal/admin/sitemap/SitemapManager'

export const metadata: Metadata = { title: 'Sitemap' }

export default async function AdminSitemapPage() {
  // The page checks the role like every other admin page (its data route already did).
  await requirePortalAdmin('sitemap')
  return (
    <>
      <PageHeader title="Sitemap" description="Every route on the new site plus every legacy WordPress URL and where it goes." />
      <SitemapManager />
    </>
  )
}
