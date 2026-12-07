import Link from 'next/link'
import { Panel, ViewHeader } from '@/components/portal/ui'

/**
 * A portal page that isn't there (a removed project, a wrong link, or a page
 * this person's role doesn't include), drawn inside the portal: the menu, and
 * in View as the yellow Back to admin bar, stay on screen. Addresses no portal
 * route matches still get the site's plain 404 (src/app/not-found.tsx).
 */
export default function PortalNotFound() {
  return (
    <>
      <ViewHeader kicker="Page not found" title="We can’t find that page" />
      <Panel className="max-w-2xl">
        <p className="text-base leading-relaxed text-[var(--p-ink,#F5F1EC)]">
          It may have been removed, the link may be wrong, or your role may not include it.
        </p>
        <Link
          href="/portal/"
          className="mt-5 inline-flex h-11 items-center rounded-full bg-[image:var(--p-primary-grad)] bg-[var(--p-primary,#5BA411)] px-5 text-sm font-semibold text-[var(--p-primary-ink,#fff)]"
        >
          Back to your portal home
        </Link>
      </Panel>
    </>
  )
}
