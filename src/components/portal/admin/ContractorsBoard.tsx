'use client'

import { useMemo, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { ContractorMap, SEGMENT_PIN, type MapPoint } from '@/components/contractor/ContractorMap'
import { placeLabel, SEGMENT_LABEL } from '@/lib/contractors/types'
import type { ContractorListRow } from '@/lib/portal/admin/dealers'
import { ago, dateShort, money0, num } from '@/lib/portal/admin/format'
import { BUTTON } from './styles'
import { PORTAL_BADGE, TEAM_BADGE } from './portal-state'
import { Badge, CellLink, Empty, Panel, Table, TBody, Td, Th, THead } from './ui'

/** Rows in the list at a time; Show more adds this many again. */
const PAGE = 25

const faint = <span className="font-normal text-adm-faint">—</span>

/** "1 order", "3 orders". */
const orderCount = (n: number) => `${num(n)} ${n === 1 ? 'order' : 'orders'}`

/** Getting started, for the list: Qualified, or how many steps they've done. */
export interface OnboardingBadge {
  qualified: boolean
  steps: number
}

/**
 * Contractors: the map and the list in sync. The map has every
 * listed contractor's pin; the list shows 25 at a time with each contractor's
 * spending. Pointing at a
 * row lights up its pin; clicking a pin opens their page in a new tab. Under
 * each name, "Qualified" or "Getting started" when they have either.
 */
export function ContractorsBoard({ rows, since, empty, onboarding = {} }: { rows: ContractorListRow[]; since: string; empty?: string; onboarding?: Record<string, OnboardingBadge> }) {
  const [hover, setHover] = useState<string | null>(null)
  const [limit, setLimit] = useState(PAGE)
  const shown = rows.slice(0, limit)
  const points = useMemo<MapPoint[]>(
    () =>
      rows
        .filter((c) => c.lat !== null && c.lng !== null && c.isListed)
        .map((c) => ({ id: c.id, slug: c.slug, name: c.name, place: placeLabel(c), segment: c.segment, lat: c.lat!, lng: c.lng! })),
    [rows],
  )

  return (
    <div className="space-y-2">
      <Panel
        title="Contractor map"
        meta={`${points.length} listed pins · click one to open their page`}
        tone="dealers"
        help="A pin for each listed contractor in the list below, placed by their ZIP. Point at a row to light up its pin. Click a pin to open their public page in a new tab."
        actions={
          <span className="flex items-center gap-3 text-[11px] text-adm-muted">
            {(['rv', 'commercial'] as const).map((s) => (
              <span key={s} className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full ring-2 ring-white/70" style={{ background: SEGMENT_PIN[s] }} />
                {SEGMENT_LABEL[s]}
              </span>
            ))}
          </span>
        }
      >
        <ContractorMap points={points} selected={hover} newTab theme="admin" className="h-[420px] lg:h-[520px]" />
      </Panel>

      <Panel
        title="Contractors"
        meta={rows.length > shown.length ? `${shown.length} of ${rows.length}` : `${rows.length} shown`}
        tone="dealers"
        help="The contractors that match the tabs and search above, 25 at a time. Click a name to open their page here in the admin."
      >
        {rows.length ? (
          <Table>
            <THead>
              <Th>Contractor</Th>
              <Th className="hidden @xl:table-cell">Type</Th>
              <Th className="hidden @3xl:table-cell">Location</Th>
              <Th className="hidden @6xl:table-cell" help="The Crazy Seal sales rep who looks after them. You set it on their page, under Pricing & account.">
                Rep
              </Th>
              <Th
                className="hidden @md:table-cell"
                help={{
                  what: 'Their team on the contractor portal (their own side of our website).',
                  points: [
                    '“Owner linked”: their owner can sign in.',
                    '“No owner yet”: some people can sign in, but nobody is the owner.',
                    '“Invited”: someone was invited but hasn’t joined yet. “No account”: nobody on the team can sign in.',
                  ],
                }}
              >
                Portal
              </Th>
              <Th
                className="hidden @lg:table-cell"
                help="Their Pro Hub login (the account they sign in with). “Active”: signed in within 30 days. “Idle 30d+”: longer ago. “Never signed in”: they have a login but never used it."
              >
                Pro Hub
              </Th>
              <Th align="right" help="Shopify’s own total of what their linked customer records have spent, back to 2019.">
                Lifetime
              </Th>
              <Th
                align="right"
                className="hidden @4xl:table-cell"
                help={`Their orders since ${since}, when our order history starts. Includes tax and shipping, minus refunds.`}
              >
                {`Since ${since}`}
              </Th>
              <Th align="right" className="hidden @5xl:table-cell" help="Their orders in the last 90 days, added up the same way.">
                90 days
              </Th>
              <Th className="hidden @min-[88rem]:table-cell">Last order</Th>
              <Th className="hidden @7xl:table-cell" help="“Listed”: they have a public page and a pin on our map. “Hidden”: they don’t.">
                Status
              </Th>
              <Th align="right" className="hidden @7xl:table-cell">
                Page
              </Th>
            </THead>
            <TBody>
              {shown.map((c) => (
                // A plain row with Tr's look, so it can light up the pin on hover.
                <tr
                  key={c.id}
                  onMouseEnter={() => setHover(c.id)}
                  onMouseLeave={() => setHover((h) => (h === c.id ? null : h))}
                  className="transition-colors hover:bg-adm-ink/[0.03]"
                >
                  <Td className="max-w-[10rem] @4xl:max-w-[13rem] @6xl:max-w-[16rem]">
                    <CellLink href={`/portal/admin/dealers/contractors/${c.id}/`} className="block truncate">
                      {c.name}
                    </CellLink>
                    <span className="block truncate text-[11px] text-adm-muted">
                      {[c.contact, c.email].filter(Boolean).join(' · ') || '—'}
                      {c.statuses.length > 0 && ` · ${c.statuses.join(', ')}`}
                    </span>
                    {/* Narrow panels hide the Portal column: its badge joins this row instead. */}
                    <span className={`mt-0.5 flex flex-wrap gap-1 ${c.origin === 'shopify' || c.customerCount === 0 ? '' : '@md:hidden'}`}>
                      <span className="@md:hidden" title={TEAM_BADGE[c.team].title}>
                        <Badge tone={TEAM_BADGE[c.team].tone}>{TEAM_BADGE[c.team].label}</Badge>
                      </span>
                      {c.origin === 'shopify' && (
                        <Badge tone="info" dot={false}>
                          From Shopify
                        </Badge>
                      )}
                      {c.customerCount === 0 && (
                        <Badge tone="neutral" dot={false}>
                          No Shopify match
                        </Badge>
                      )}
                    </span>
                    {onboarding[c.id] && (
                      <span className="mt-0.5 flex" title={onboarding[c.id].qualified ? 'Finished getting started, or marked Qualified' : `${onboarding[c.id].steps} getting-started steps done`}>
                        {onboarding[c.id].qualified ? <Badge tone="good">Qualified</Badge> : <Badge tone="warn">Getting started</Badge>}
                      </span>
                    )}
                  </Td>
                  <Td className="hidden @xl:table-cell">
                    <Badge tone={c.segment === 'rv' ? 'good' : 'gold'} dot={false}>
                      {SEGMENT_LABEL[c.segment]}
                    </Badge>
                  </Td>
                  <Td muted className="hidden @3xl:table-cell">
                    {placeLabel(c) || '—'}
                    {c.lat === null && <span className="block text-[11px] text-adm-warn">Not on the map: {c.zip ? 'unknown ZIP' : 'no ZIP'}</span>}
                  </Td>
                  <Td muted className="hidden @6xl:table-cell" title={c.reps.length ? `On their dealer orders: ${c.reps.join(', ')}` : undefined}>
                    {c.repName ?? faint}
                  </Td>
                  <Td className="hidden @md:table-cell" title={TEAM_BADGE[c.team].title}>
                    <Badge tone={TEAM_BADGE[c.team].tone}>{TEAM_BADGE[c.team].label}</Badge>
                  </Td>
                  <Td className="hidden @lg:table-cell" title={c.lastLoginAt ? `Last sign-in ${dateShort(c.lastLoginAt)}` : undefined}>
                    <Badge tone={PORTAL_BADGE[c.portal].tone}>{PORTAL_BADGE[c.portal].label}</Badge>
                  </Td>
                  <Td align="right" className="font-semibold text-adm-ink" title={c.customerCount ? `${orderCount(c.lifetimeOrders)} since 2019` : undefined}>
                    {c.lifetime ? money0(c.lifetime) : faint}
                  </Td>
                  <Td align="right" muted className="hidden @4xl:table-cell" title={c.historyOrders ? orderCount(c.historyOrders) : undefined}>
                    {c.historySales ? money0(c.historySales) : faint}
                  </Td>
                  <Td align="right" muted className="hidden @5xl:table-cell" title={c.recentOrders ? orderCount(c.recentOrders) : undefined}>
                    {c.recentSales ? money0(c.recentSales) : faint}
                  </Td>
                  <Td muted className="hidden @min-[88rem]:table-cell" title={c.lastOrderAt ?? undefined}>
                    {c.lastOrderAt ? `${dateShort(c.lastOrderAt)} · ${ago(c.lastOrderAt)}` : '—'}
                  </Td>
                  <Td className="hidden @7xl:table-cell">
                    <Badge tone={c.isListed ? 'good' : 'neutral'}>{c.isListed ? 'Listed' : 'Hidden'}</Badge>
                  </Td>
                  <Td align="right" className="hidden @7xl:table-cell">
                    {c.isListed ? (
                      <a
                        href={`/contractor/${c.slug}/`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[12px] font-medium text-adm-blue-bright hover:underline"
                        title={`/contractor/${c.slug}`}
                      >
                        Open <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : (
                      <span className="text-[11px] text-adm-faint">Hidden</span>
                    )}
                  </Td>
                </tr>
              ))}
            </TBody>
          </Table>
        ) : (
          <Empty>{empty ?? 'No contractors match.'}</Empty>
        )}
        {rows.length > shown.length && (
          <div className="flex items-center justify-between gap-2 border-t border-adm-line px-3 py-2 text-[12px] text-adm-muted">
            <span>
              Showing {shown.length} of {rows.length}
            </span>
            <span className="flex gap-1.5">
              <button type="button" onClick={() => setLimit((n) => n + PAGE)} className={BUTTON.default}>
                Show {Math.min(PAGE, rows.length - shown.length)} more
              </button>
              <button type="button" onClick={() => setLimit(rows.length)} className={BUTTON.default}>
                Show all
              </button>
            </span>
          </div>
        )}
      </Panel>
    </div>
  )
}
