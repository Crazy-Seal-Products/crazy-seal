import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { getAdminSections, getStaffView, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { one, type SearchParams } from '@/lib/portal/admin/params'
import { homeFor } from '@/lib/portal/admin/permissions'
import { roleLabel } from '@/lib/portal/admin/sections'
import { StaffViewNotice } from '@/components/portal/admin/StaffViewNotice'
import { BUTTON } from '@/components/portal/admin/styles'
import { PageHeader } from '@/components/portal/admin/ui'

export const metadata: Metadata = { title: 'View as' }

/**
 * Where a Developer lands when they press something that would save or send
 * while viewing the admin as a staff member (STAFF_VIEW_REFUSED in
 * src/lib/portal/admin/staff-view-cookie.ts): nothing was done, and the two
 * ways on.
 */
export default async function ViewingAsPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin()
  const [view, sections] = await Promise.all([getStaffView(), getAdminSections()])
  const refused = one((await searchParams).changes) === 'off'

  if (!view) {
    return (
      <>
        <PageHeader
          title="You’re not viewing as anyone"
          description="You see the admin as yourself."
          help="Developers can look at the admin as another staff member sees it, from Users & roles. Right now you aren’t, so everything works as usual."
        />
        <Link href="/portal/admin/" className={BUTTON.default}>
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to the admin
        </Link>
      </>
    )
  }
  return <StaffViewNotice name={view.admin.name} role={roleLabel(view.admin.role)} refused={refused} home={homeFor(sections)} />
}
