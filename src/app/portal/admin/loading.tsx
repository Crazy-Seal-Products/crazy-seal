import { PagePanelPending } from '@/components/portal/admin/PagePanel'

/**
 * Shown inside the admin shell the moment a link is clicked, while the next
 * page's data loads, so navigation never looks stuck. Shaped like the pages
 * themselves: a title, then one box with its blue title bar and tabs; the
 * right-hand panel shows a placeholder too, not the Activity, until the page
 * says what goes there.
 */

const bar = 'rounded bg-adm-ink/[0.07]'

export default function AdminLoading() {
  return (
    <div role="status" aria-label="Loading" className="animate-pulse motion-reduce:animate-none">
      <PagePanelPending />
      <div className="mb-3 flex items-center justify-between gap-4">
        <div className={`h-7 w-44 ${bar}`} />
        <div className={`hidden h-8 w-64 sm:block ${bar}`} />
      </div>
      <div className="adm-glass overflow-hidden rounded-xl">
        <div className="bg-primary px-4 pb-3 pt-4 @lg:px-6">
          <div className="flex items-center gap-3">
            <div className="size-6 rounded bg-white/15" />
            <div className="h-6 w-48 rounded bg-white/15" />
          </div>
          <div className="mt-4 flex gap-2">
            {[64, 88, 72, 56].map((w, i) => (
              <div key={i} className="h-9 rounded-lg bg-white/10" style={{ width: w }} />
            ))}
          </div>
        </div>
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex items-center gap-4 border-b border-adm-line-soft px-4 py-3 last:border-0">
            <div className={`h-3 w-24 ${bar}`} />
            <div className={`h-3 flex-1 ${bar}`} />
            <div className={`hidden h-3 w-20 sm:block ${bar}`} />
            <div className={`h-3 w-14 ${bar}`} />
          </div>
        ))}
      </div>
    </div>
  )
}
