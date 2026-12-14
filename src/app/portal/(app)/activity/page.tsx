import type { Metadata } from 'next'
import Link from 'next/link'
import { listActivity, withoutAmounts } from '@/lib/contractor/activity'
import { feedItems, peopleNames } from '@/lib/contractor/dashboard'
import { requirePortal } from '@/lib/contractor/guard'
import { listTeam, memberName } from '@/lib/contractor/team-data'
import { Panel, ViewHeader } from '@/components/portal/ui'
import { ActivityFeed } from '@/components/contractor/ActivityFeed'

export const metadata: Metadata = { title: 'Activity' }

/**
 * What each kind of activity line is filed under (contractor_activity.entity), in the filter's order.
 * No "Orders": nothing files a line under it (ordering materials is filed under Quotes or Projects).
 * 'session' is only ever View as (src/app/api/admin/view-as/route.ts): the team's own sign-ins aren't recorded here.
 */
const ENTITIES: { key: string; label: string }[] = [
  { key: 'projects', label: 'Projects' },
  { key: 'roofs', label: 'Roofs' },
  { key: 'customers', label: 'Customers' },
  { key: 'quotes', label: 'Quotes' },
  { key: 'warranties', label: 'Warranties' },
  { key: 'team', label: 'Team' },
  { key: 'brand', label: 'Your brand' },
  { key: 'onboarding', label: 'Getting started' },
  { key: 'session', label: 'Crazy Seal visits' },
]

type SearchParams = Promise<Record<string, string | string[] | undefined>>

/**
 * Activity: everything everyone did in the portal, newest first, filterable by kind (?entity=projects) from the feed's type
 * picker, and to one person on the team (?person=<their account>, from the Team page's "What they did").
 */
export default async function ActivityPage({ searchParams }: { searchParams: SearchParams }) {
  const viewer = await requirePortal('activity.view')
  const sp = await searchParams
  const entity = typeof sp.entity === 'string' && /^[a-z_]{1,40}$/.test(sp.entity) ? sp.entity : ''
  const team = await listTeam(viewer.contractor.id)
  // Only someone on this team: another company's people are never looked up from here.
  const person = typeof sp.person === 'string' ? (team.find((m) => m.pro_user_id === sp.person) ?? null) : null
  const rows = withoutAmounts(viewer, await listActivity(viewer.contractor.id, { limit: 500, entity: entity || undefined, actorId: person?.pro_user_id }))
  const known = ENTITIES.some((e) => e.key === entity)
  const filters = [{ key: '', label: 'All activity' }, ...ENTITIES, ...(entity && !known ? [{ key: entity, label: entity.replace(/_/g, ' ') }] : [])]

  return (
    <div>
      <ViewHeader
        kicker={entity ? `Activity · ${filters.find((f) => f.key === entity)?.label ?? entity}` : 'Activity'}
        title={`Everything at ${viewer.contractorName}`}
        description="Who did what in your portal: projects, customers, quotes, orders, warranties and your team."
        helpLabel="Activity"
        help={{
          what: 'A record of what people did in your company’s portal, newest first. It shows the newest 500.',
          points: [
            'Each line says what was done, who did it, their role, and how long ago.',
            '“Crazy Seal” after a name means our staff did it, for example to help you.',
            'Tap “changed … fields” under a line to see what it was before and after.',
            'To see one person’s lines, tap What they did beside them on the Team page.',
            'Owners and admins can see this page. Nobody can change or delete these lines here.',
          ],
        }}
      />
      {person && (
        <p className="mb-4 flex flex-wrap items-center gap-2 text-sm text-[var(--p-muted)]">
          <span>
            Showing only what <strong className="text-[var(--p-ink)]">{memberName(person)}</strong> did.
          </span>
          <Link href={entity ? `/portal/activity/?entity=${entity}` : '/portal/activity/'} className="font-semibold text-[var(--p-accent)] hover:underline">
            Show everyone
          </Link>
        </p>
      )}
      <Panel>
        <ActivityFeed
          items={feedItems(rows)}
          people={peopleNames(team)}
          searchable
          filter={{
            options: filters,
            active: entity,
            basePath: person ? `/portal/activity/?person=${encodeURIComponent(person.pro_user_id)}` : '/portal/activity/',
            help: {
              what: 'Pick one kind of activity to see only those lines, like Quotes or Team. Pick All activity to see everything again.',
              points: ['Your brand: changes to your logo, colors, tagline, phone and website, made in Brand studio (they show on your page on the Crazy Seal website and your marketing kit).', 'Crazy Seal visits: times someone from Crazy Seal opened your portal to help you. Your team’s own sign-ins aren’t listed here: the Team page shows when each person last signed in.'],
            },
          }}
          emptyText={entity ? 'Nothing of this kind yet.' : 'No activity yet.'}
        />
      </Panel>
    </div>
  )
}
