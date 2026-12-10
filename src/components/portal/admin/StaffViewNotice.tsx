import Link from 'next/link'
import { ArrowLeft, Undo2 } from 'lucide-react'
import { endStaffView } from '@/lib/portal/admin/staff-view-actions'
import { BUTTON } from './styles'
import { PageHeader, Panel } from './ui'

/**
 * What /portal/admin/viewing-as/ shows while a Developer views the admin as
 * a staff member: that nothing was saved (`refused`, after pressing something
 * that would change something), and the two ways on.
 */
export function StaffViewNotice({ name, role, refused, home }: { name: string; role: string; refused: boolean; home: string }) {
  return (
    <>
      <PageHeader
        title={refused ? 'Nothing was saved' : `Viewing as ${name}`}
        description={`You’re looking at the admin as ${name} (${role}) sees it. That’s only for looking, so nothing can be saved or sent.`}
        help={{
          what: refused
            ? 'You pressed something that would save, send or change something. While you view the admin as someone else, that’s turned off, so nothing happened.'
            : 'While you view the admin as someone else, you see what they see, and nothing can be saved or sent.',
          points: [
            '“Keep looking” goes back to their start page.',
            '“Back to my view” ends the view. Then you can make the change as yourself.',
            'If they need something changed, do it as yourself, or ask them to.',
          ],
        }}
      />
      <Panel title="What next" help="Keep looking as them, or end the view and go back to being yourself.">
        <div className="flex flex-wrap items-center gap-2 p-3">
          <Link href={home} className={BUTTON.default}>
            <ArrowLeft className="h-3.5 w-3.5" />
            Keep looking
          </Link>
          <form action={endStaffView}>
            <button type="submit" className={BUTTON.gold}>
              <Undo2 className="h-3.5 w-3.5" />
              Back to my view
            </button>
          </form>
        </div>
      </Panel>
    </>
  )
}
