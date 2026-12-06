import type { Metadata } from 'next'
import { Suspense } from 'react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { PageHeader } from '@/components/portal/admin/ui'
import { AssetManager } from '@/components/portal/admin/assets/AssetManager'

export const metadata: Metadata = { title: 'Site assets' }

export default async function AdminAssetsPage() {
  await requirePortalAdmin('assets')
  return (
    <>
      <PageHeader
        title="Site assets"
        description="Images, video, audio and documents for the website, stored in S3 (site-assets/) and served from media.crazyseal.com. Upload, organize, and copy links to paste into pages."
        help={{
          what: 'All the pictures, videos, sound files and documents our website uses. Each file has its own web address on media.crazyseal.com.',
          points: [
            'Open a folder to see its files. “Copy link” copies a file’s web address, so you can paste it into a page.',
            'Upload adds files from your computer. A file with the same name in that folder is replaced.',
            'Tick files to copy their links, move them to another folder, or delete them.',
            'Moving or deleting a file breaks every page that still uses its old address. Deleting can’t be undone.',
          ],
        }}
      />
      {/* AssetManager reads ?path= with useSearchParams. */}
      <Suspense>
        <AssetManager />
      </Suspense>
    </>
  )
}
