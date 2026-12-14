import type { Metadata } from 'next'
import { Eye } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { ago, dateTime, num } from '@/lib/portal/admin/format'
import { getPermissionMatrix } from '@/lib/portal/admin/permissions'
import { ADMIN_SECTIONS, TOP_ROLE, type AdminRole } from '@/lib/portal/admin/sections'
import { startStaffView } from '@/lib/portal/admin/staff-view-actions'
import { canViewAsStaff, getAdminUsers, USER_STATUS } from '@/lib/portal/admin/users'
import { ActionButton } from '@/components/portal/admin/controls'
import { BoxSection, PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelGrid, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'
import { Badge, Empty, PageHeader, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'

export const metadata: Metadata = { title: 'View as staff' }

/** Sales reps first, the role this is most often for; Developers can't be viewed as. */
const ROLES: { key: AdminRole; title: string }[] = [
  { key: 'sales_rep', title: 'Sales reps' },
  { key: 'staff', title: 'Staff' },
  { key: 'admin', title: 'Admins' },
]

/**
 * Developers only (DEVELOPER_ONLY in src/lib/portal/admin/sections.ts): everyone a Developer can
 * look at the admin as, by role, each with its View as button (startStaffView, the same as on
 * Users & roles). Kept apart from the contractor View as, which opens their portal to work in.
 * "Back to my view" comes back here (src/lib/portal/admin/staff-view.ts). One box, a part per
 * role; the counts are in the right-hand panel.
 */
export default async function StaffViewPage() {
  const me = await requirePortalAdmin('staff_view')
  const [users, matrix] = await Promise.all([getAdminUsers(), getPermissionMatrix()])
  const people = users.filter((u) => canViewAsStaff(me, u))
  const others = users.filter((u) => u.type === 'staff' && u.role !== TOP_ROLE && u.email !== me.email && !canViewAsStaff(me, u)).length

  return (
    <>
      <PageHeader
        title="View as staff"
        help={{
          what: 'Check what someone on our staff sees in this admin: only the parts their role opens, and their own start page, quotes and numbers. Only Developers have this page.',
          points: [
            'Press “View as” next to a name. The admin opens on their start page, as they see it.',
            'It’s only for looking. Nothing can be saved or sent while you look. A button that would change something takes you to a page that says nothing was saved.',
            'A bar at the top shows who you’re viewing as. “Back to my view” brings you back here. The view also stops by itself after 2 hours, or when you sign out.',
            'Each start and stop is written in the access log, under Users & roles → Roles & permissions.',
            'To work in a contractor’s portal as them, use View as under Contractors instead.',
          ],
        }}
      />

      <PagePanel
        title="View as staff"
        help={{
          what: 'How many people you can view as, by role.',
          points: ['Developers can’t be viewed as, so they aren’t counted.', '“Not shown” counts staff left off the list, and says why.'],
        }}
      >
        <PanelStat hero label="You can view as" value={num(people.length)} sub={people.length === 1 ? 'person' : 'people'} help="Staff below Developer whose access is on, who have a login, and who don’t also have a backup login." />
        <PanelGrid>
          {ROLES.map((role) => {
            const n = people.filter((p) => p.role === role.key).length
            return (
              <PanelStat
                key={role.key}
                compact
                label={role.title}
                value={num(n)}
                sub={`opens ${matrix[role.key].length} of ${ADMIN_SECTIONS.length}`}
                help="People with this role you can view as. The small line counts the parts of the admin this role can open. Developers set them on Users & roles, under Roles & permissions."
              />
            )
          })}
          <PanelStat
            compact
            label="Not shown"
            value={num(others)}
            sub={others ? 'on the staff list' : 'everyone is shown'}
            help="Staff on the list who aren’t shown: their access is off, they have no login yet, or they also have a backup login (which signs in as a Developer)."
          />
        </PanelGrid>
        <PanelNote>Viewing as someone is only for looking: nothing can be saved or sent.</PanelNote>
      </PagePanel>

      <PageBox
        icon={<Eye />}
        title="Staff you can view as"
        meta={`${num(people.length)} ${people.length === 1 ? 'person' : 'people'} · sales reps first`}
        help={{
          what: 'Everyone you can view as, in a part for each role. Press “View as” next to a name.',
          points: ['Developers aren’t on the list: nobody can view as a Developer.'],
        }}
      >
        {ROLES.map((role) => {
          const list = people.filter((p) => p.role === role.key)
          const opens = matrix[role.key].length
          return (
            <BoxSection
              key={role.key}
              title={role.title}
              meta={`${list.length} ${list.length === 1 ? 'person' : 'people'} · opens ${opens} of ${ADMIN_SECTIONS.length} sections`}
              flush
              help={{
                what: 'Everyone with this role you can view as. Their role decides which parts of the admin they can open.',
                points: [
                  'The “opens … of … sections” line counts the parts of the admin this role can open. Developers set them on Users & roles, under Roles & permissions.',
                  'Viewing as someone shows exactly those parts, with their own start page, quotes and numbers.',
                ],
              }}
            >
              {list.length ? (
                <Table>
                  <THead>
                    <Th>Name</Th>
                    <Th
                      className="hidden @md:table-cell"
                      help={{
                        what: 'When they last used this admin.',
                        points: ['Active: in the last 30 days. Idle 30d+: not for more than 30 days.', 'Never signed in: they have a login but haven’t used it yet.'],
                      }}
                    >
                      Status
                    </Th>
                    <Th className="hidden @lg:table-cell">Last sign-in</Th>
                    <Th align="right">
                      <span className="sr-only">View as</span>
                    </Th>
                  </THead>
                  <TBody>
                    {list.map((p) => (
                      <Tr key={p.key}>
                        <Td className="max-w-[14rem] @xl:max-w-[22rem]">
                          <span className="block truncate font-semibold text-adm-ink">{p.name}</span>
                          <span className="block truncate text-[11px] text-adm-muted">{p.email}</span>
                        </Td>
                        <Td className="hidden @md:table-cell">
                          <Badge tone={USER_STATUS[p.status].tone}>{USER_STATUS[p.status].label}</Badge>
                        </Td>
                        <Td muted className="hidden @lg:table-cell" title={p.lastSignInAt ? dateTime(p.lastSignInAt) : undefined}>
                          {p.lastSignInAt ? ago(p.lastSignInAt) : 'Never'}
                        </Td>
                        {/* As narrow as the button, so a "couldn't start" message wraps under it instead of widening the table. */}
                        <Td align="right" className="w-px whitespace-normal">
                          <ActionButton action={startStaffView.bind(null, p.staffId!)} className="h-8 whitespace-nowrap px-3">
                            <Eye className="h-3.5 w-3.5" />
                            View as {p.name.split(' ')[0] || p.name}
                          </ActionButton>
                        </Td>
                      </Tr>
                    ))}
                  </TBody>
                </Table>
              ) : (
                <Empty>No {role.title.toLowerCase()} with access right now.</Empty>
              )}
            </BoxSection>
          )
        })}
      </PageBox>
    </>
  )
}
