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
 * account yet. A plain form post, so it needs no client JavaScript.
 */
export function OpenPortalButton({ contractorId, name, className }: { contractorId: string; name: string; className?: string }) {
  return (
    <form action="/api/admin/view-as/" method="post" target="_blank" className="inline-flex">
      <input type="hidden" name="contractor_id" value={contractorId} />
      <button type="submit" title={`Open ${name}’s contractor portal`} className={twMerge(BUTTON.default, 'whitespace-nowrap', className)}>
        Open portal <ArrowUpRight className="h-3.5 w-3.5 opacity-70" />
      </button>
    </form>
  )
}
