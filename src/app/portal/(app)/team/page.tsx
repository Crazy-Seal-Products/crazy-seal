import type { Metadata } from 'next'
import { listActivity } from '@/lib/contractor/activity'
import { feedItems, peopleNames } from '@/lib/contractor/dashboard'
import { requirePortal } from '@/lib/contractor/guard'
import { listTeam } from '@/lib/contractor/team-data'
import { assignableRoles, can, canManageMember } from '@/lib/contractor/roles'
import { TeamView } from '@/components/contractor/team/TeamView'

export const metadata: Metadata = { title: 'Team' }

/** How many of the newest team changes the page lists (the Activity page has them all). */
const RECENT_CHANGES = 12

/**
 * The contractor's own mini admin: who can open the portal, their roles and,
 * for each Team member, the switches that decide what they see and do. Owners
 * and admins invite people, change switches, cancel invites, turn access off
 * and on, and remove people; everyone who can open the page sees the newest
 * team changes. A Team member can't open it (their switches never include the
 * team).
 */
export default async function TeamPage() {
  const viewer = await requirePortal('team.view')
  const seesActivity = can(viewer, 'activity.view')
  const [team, changes] = await Promise.all([
    listTeam(viewer.contractor.id),
    seesActivity ? listActivity(viewer.contractor.id, { entity: 'team', limit: RECENT_CHANGES }) : Promise.resolve(null),
  ])
  const canManage = can(viewer, 'team.manage')

  return (
    <TeamView
      companyName={viewer.contractorName}
      viewerId={viewer.proUserId}
      assignable={canManage ? assignableRoles(viewer.role) : []}
      seesActivity={seesActivity}
      changes={changes ? feedItems(changes) : null}
      people={peopleNames(team)}
      members={team.map((m) => ({
        ...m,
        manageable: canManage && canManageMember(viewer, { proUserId: m.pro_user_id, role: m.role }),
      }))}
    />
  )
}
