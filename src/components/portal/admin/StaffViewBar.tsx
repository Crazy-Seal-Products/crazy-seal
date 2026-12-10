'use client'

import { Eye, Loader2, Undo2 } from 'lucide-react'
import { useFormStatus } from 'react-dom'
import { twMerge } from 'tailwind-merge'
import { endStaffView } from '@/lib/portal/admin/staff-view-actions'
import { InfoTip } from './InfoTip'
import { BUTTON } from './styles'

/** Who a Developer is viewing the admin as (getStaffView in src/lib/portal/admin/auth.ts). */
export interface StaffViewing {
  name: string
  /** Their role, as a label ("Sales rep"). */
  role: string
}

function BackButton() {
  const { pending } = useFormStatus()
  return (
    <button type="submit" disabled={pending} className={twMerge(BUTTON.gold, 'h-7 shrink-0 px-2.5')}>
      {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5" />}
      Back to my view
    </button>
  )
}

/**
 * The bar under the top bar while a Developer views the admin as a staff
 * member: who, that it's only for looking, and the way back. It stays in
 * sight as the page scrolls.
 */
export function StaffViewBar({ viewing }: { viewing: StaffViewing }) {
  return (
    <div role="status" className="sticky top-12 z-20 border-b border-adm-gold/45 bg-adm-gold/15 px-3 py-1.5 backdrop-blur-xl sm:px-4 lg:px-5">
      <div className="mx-auto flex w-full max-w-[1500px] flex-wrap items-center gap-x-2 gap-y-1.5 text-[12px] leading-snug text-adm-gold-text">
        <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <p className="min-w-0 flex-1">
          <span className="font-semibold">
            Viewing as {viewing.name} · {viewing.role}
          </span>
          <span className="hidden sm:inline">. You see the admin as they do. Nothing can be saved or sent.</span>
        </p>
        <InfoTip
          label="View as"
          size="xs"
          help={{
            what: `You’re looking at this admin the way ${viewing.name} sees it: only the parts a ${viewing.role} can open, and their own start page, quotes and numbers.`,
            points: [
              'It’s only for looking. Nothing can be saved or sent while you look. A button that would change something takes you to a page that says nothing was saved.',
              'The account menu shows their name, because that’s what they see.',
              '“Back to my view” takes you back to them on Users & roles. The view also ends by itself after 2 hours, or when you sign out.',
            ],
          }}
        />
        <form action={endStaffView}>
          <BackButton />
        </form>
      </div>
    </div>
  )
}
