'use client'

import { useLayoutEffect, useRef } from 'react'
import { Eye, Undo2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { InfoTip } from './InfoTip'
import { BUTTON } from './styles'

/**
 * A Developer's View as of a staff member (getStaffView in
 * src/lib/portal/admin/auth.ts): who they're looking as, or `ended` for a view
 * this browser still holds that no longer counts (it still stops some changes
 * until it's cleared).
 */
export type StaffViewing = { ended?: false; name: string; role: string } | { ended: true }

/** Where "Back to my view" and "Clear it" post: a plain form, so they work without JavaScript too. */
export const STAFF_VIEW_EXIT = '/api/admin/staff-view/exit/'

export function StaffViewExit({ label, className }: { label: string; className?: string }) {
  return (
    <form action={STAFF_VIEW_EXIT} method="post" className="shrink-0">
      <button type="submit" className={twMerge(BUTTON.gold, className)}>
        <Undo2 className="h-3.5 w-3.5" />
        {label}
      </button>
    </form>
  )
}

/**
 * The bar under the top bar while a Developer views the admin as a staff
 * member: who, that it's only for looking, and the way back. It stays in
 * sight as the page scrolls.
 */
export function StaffViewBar({ viewing }: { viewing: StaffViewing }) {
  const bar = useRef<HTMLElement>(null)
  // Its height, as --adm-view-bar on the admin: the boxes' title bars that stick under the top bar
  // (PageBox, Pricing) stick under this bar too, instead of sliding beneath it.
  useLayoutEffect(() => {
    const el = bar.current
    const shell = el?.closest<HTMLElement>('.cs-admin')
    if (!el || !shell) return
    const measure = () => shell.style.setProperty('--adm-view-bar', `${el.offsetHeight}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => {
      observer.disconnect()
      shell.style.removeProperty('--adm-view-bar')
    }
  }, [])
  return (
    <section ref={bar} aria-label="View as" className="sticky top-12 z-20 border-b border-adm-gold/45 bg-adm-gold/15 px-3 py-1.5 backdrop-blur-xl sm:px-4 lg:px-5">
      <div className="mx-auto flex w-full max-w-[1500px] flex-wrap items-center gap-x-2 gap-y-1.5 text-[12px] leading-snug text-adm-gold-text">
        <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {viewing.ended ? (
          <>
            <p className="min-w-0 flex-1">
              <span className="font-semibold">A View as in this browser has ended</span>
              <span className="hidden sm:inline">, but it still stops some changes here until you clear it.</span>
            </p>
            <InfoTip
              label="View as"
              size="xs"
              help={{
                what: 'This browser still holds a View as from earlier. It has ended (the person’s access or role changed, or someone else signed in), but until it’s cleared, uploads and some buttons here are refused.',
                points: ['“Clear it” removes it. Nothing else changes.'],
              }}
            />
            <StaffViewExit label="Clear it" className="h-7 px-2.5" />
          </>
        ) : (
          <>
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
                  '“Back to my view” takes you back to View as staff. The view also ends by itself after 2 hours, or when you sign out.',
                ],
              }}
            />
            <StaffViewExit label="Back to my view" className="h-7 px-2.5" />
          </>
        )}
      </div>
    </section>
  )
}
