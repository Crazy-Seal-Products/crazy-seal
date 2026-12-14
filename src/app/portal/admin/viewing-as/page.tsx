import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { getAdminSections, getStaffView, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { one, type SearchParams } from '@/lib/portal/admin/params'
import { homeFor } from '@/lib/portal/admin/permissions'
import { roleLabel } from '@/lib/portal/admin/sections'
import { hasEndedStaffView } from '@/lib/portal/admin/staff-view'
import { StaffViewExit } from '@/components/portal/admin/StaffViewBar'
import { StaffViewNotice } from '@/components/portal/admin/StaffViewNotice'
import { BUTTON } from '@/components/portal/admin/styles'
import { PageHeader } from '@/components/portal/admin/ui'

export const metadata: Metadata = { title: 'View as' }

/**
 * Where a Developer lands when they press something that would save or send
 * while viewing the admin as a staff member (STAFF_VIEW_REFUSED in
 * src/lib/portal/admin/staff-view-cookie.ts): nothing was done, and the two
 * ways on. With a view that has ended but still sits in the browser, the way
 * to clear it.
 */
export default async function ViewingAsPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin()
  const [view, sections, ended] = await Promise.all([getStaffView(), getAdminSections(), hasEndedStaffView()])
  const refused = one((await searchParams).changes) === 'off'

  if (view) return <StaffViewNotice name={view.admin.name} role={roleLabel(view.admin.role)} refused={refused} home={homeFor(sections)} />
  if (ended) {
    return (
      <>
        <PageHeader
          title="A View as in this browser has ended"
          description="It still stops some changes here (uploads and some buttons) until you clear it."
          help="This browser still holds a View as from earlier. It ended because the person’s access or role changed, or someone else signed in. “Clear it” removes it, and nothing else changes."
        />
        <StaffViewExit label="Clear it" />
      </>
    )
  }
  return (
    <>
      <PageHeader
        title="You’re not viewing as anyone"
        description="You see the admin as yourself."
        help="Developers can look at the admin as another staff member sees it, from View as staff under Access. Right now you aren’t, so everything works as usual."
      />
      <Link href="/portal/admin/" className={BUTTON.default}>
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to the admin
      </Link>
    </>
  )
}
