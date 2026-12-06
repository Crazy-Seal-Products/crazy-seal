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
      <PageHeader
        title="Sitemap"
        description="Every route on the new site plus every legacy WordPress URL and where it goes."
        help={{
          what: 'Every page on our website in one list, plus every address from our old website and where it goes now.',
          points: [
            '“WordPress” rows are addresses from the old website. We keep them so old links and Google results still work.',
            'Live: the page is on the website. Redirected: an old address that sends people to a new page.',
            'Missing: an old address that leads nowhere. Add a redirect on the Redirects page to fix it.',
            '“Run health check” opens every address in the list and shows if it works.',
          ],
        }}
      />
      <SitemapManager />
    </>
  )
}
