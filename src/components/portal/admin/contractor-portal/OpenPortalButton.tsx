import { ArrowUpRight } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { BUTTON } from '../styles'

/** The "?" note beside an Open portal button. */
export function openPortalHelp(name: string) {
  return {
    what: `Opens ${name}’s portal in a new tab, as their owner, so you see what they see. This is “View as”.`,
    points: [
      'Anything you change there is saved to their portal, as if their owner did it. Just looking changes nothing.',
      'Their activity log shows that someone from Crazy Seal opened it. You can’t set passwords there.',
      'Each view is logged with your name. It ends after 1 hour, or when you click “Back to admin”.',
      'If nobody on their team has a login yet, it still opens their portal, with the owner’s access.',
    ],
  }
}

/**
 * Opens this contractor's portal in a new tab as their owner (View as,
 * src/lib/pro/view-as.ts), where staff can work as them. A base view when nobody on their team has an
 * account yet. A plain form post, so it needs no client JavaScript. `next` starts it on one of their
 * portal pages (a job, a quote) instead of the dashboard; the route only follows a portal page.
 */
export function OpenPortalButton({
  contractorId,
  name,
  className,
  next,
  label = 'Open portal',
}: {
  contractorId: string
  name: string
  className?: string
  next?: string
  label?: string
}) {
  return (
    <form action="/api/admin/view-as/" method="post" target="_blank" className="inline-flex">
      <input type="hidden" name="contractor_id" value={contractorId} />
      {next && <input type="hidden" name="next" value={next} />}
      <button type="submit" title={`Open ${name}’s contractor portal`} className={twMerge(BUTTON.default, 'whitespace-nowrap', className)}>
        {label} <ArrowUpRight className="h-3.5 w-3.5 opacity-70" />
      </button>
    </form>
  )
}

/**
 * A record's name that opens it in the contractor's portal, in a new tab, through View as (for
 * their jobs, which have no admin page). Styled as the table's name link.
 */
export function ViewAsItemLink({ contractorId, path, children, title }: { contractorId: string; path: string; children: React.ReactNode; title: string }) {
  return (
    <form action="/api/admin/view-as/" method="post" target="_blank" className="inline min-w-0">
      <input type="hidden" name="contractor_id" value={contractorId} />
      <input type="hidden" name="next" value={path} />
      <button
        type="submit"
        title={title}
        className="inline-flex min-w-0 max-w-full items-center gap-1 text-left font-semibold text-adm-ink underline-offset-2 hover:text-adm-blue-bright hover:underline"
      >
        <span className="truncate">{children}</span>
        <ArrowUpRight className="h-3 w-3 shrink-0 opacity-60" />
      </button>
    </form>
  )
}
