'use client'

import { useMemo, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { ContractorMap, SEGMENT_PIN, type MapPoint } from '@/components/contractor/ContractorMap'
import { placeLabel, SEGMENT_LABEL } from '@/lib/contractors/types'
import type { ContractorListRow } from '@/lib/portal/admin/dealers'
import type { PipelineSummary } from '@/lib/portal/admin/contractor-pipeline'
import { ago, dateShort, money0, num } from '@/lib/portal/admin/format'
import { BoxSection } from './PageBox'
import { BUTTON } from './styles'
import { PORTAL_BADGE, TEAM_BADGE } from './portal-state'
import { Badge, CellLink, Empty, Table, TBody, Td, Th, THead } from './ui'

/** A contractor with their pipeline in numbers (the list page works it out from getPipelineSummaries). */
export interface ContractorBoardRow extends ContractorListRow {
  pipeline: PipelineSummary & {
    /** Open leads, open quotes and jobs priced without a quote. */
    open: number
    /** Days since their last activity (or their oldest open item, if later); null with nothing open. */
    idle: number | null
    /** Open work and no activity for QUIET_DAYS or more. */
    quiet: boolean
  }
}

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
 * Contractors: the map and the list in sync, as two parts of the page's box. The map has every
 * listed contractor's pin; the list shows 25 at a time with each contractor's spending. Pointing
 * at a row lights up its pin; clicking a pin opens their page in a new tab.
 * `range` is the dates picked in the page's date bar: its column's heading,
 * and the query that opens a contractor's page on the same dates.
 */
export function ContractorsBoard({
  rows,
  range,
  empty,
  quietDays,
  referralsReady,
  onboarding = {},
}: {
  rows: ContractorBoardRow[]
  range: { label: string; full: string; query: string }
  empty?: string
  quietDays: number
  /** Migration 058 is applied, so leads our team referred count as open leads. */
  referralsReady: boolean
  /** Getting started: "Qualified" or "Getting started" under each name that has either. */
  onboarding?: Record<string, OnboardingBadge>
}) {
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
    <>
      <BoxSection
        title="Contractor map"
        meta={`${points.length} listed pins · click one to open their page`}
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
        <ContractorMap points={points} selected={hover} newTab theme="admin" className="h-[420px] rounded-lg ring-1 ring-adm-line lg:h-[520px]" />
      </BoxSection>

      <BoxSection
        title="Contractors"
        meta={rows.length > shown.length ? `${shown.length} of ${rows.length}` : `${rows.length} shown`}
        help={{
          what: 'The contractors that match the tabs and search above, 25 at a time. Click a name to open their page here in the admin.',
          points: [
            'The order: active contractors first, biggest spenders first, then everyone else by lifetime spend.',
            'Active means they have signed in to the Pro Hub at least once and have spent money with us. A login we set up for them that they never used doesn’t count.',
            '“Open leads or quotes” puts the biggest open quotes first, and “Gone quiet” the longest quiet.',
          ],
        }}
        flush
      >
        {rows.length ? (
          <Table>
            <THead>
              <Th>Contractor</Th>
              <Th className="hidden @6xl:table-cell">Type</Th>
              <Th className="hidden @5xl:table-cell">Location</Th>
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
                className="hidden @5xl:table-cell"
                help="Their Pro Hub login (the account they sign in with). “Active”: signed in within 30 days. “Idle 30d+”: longer ago. “Never signed in”: they have a login but never used it."
              >
                Pro Hub
              </Th>
              <Th
                align="right"
                className="hidden @lg:table-cell"
                help={{
                  what: 'Their open leads: ones nobody has priced yet.',
                  points: [
                    'Projects in Lead on their pipeline, and quote requests from their page they haven’t opened in their portal yet.',
                    referralsReady ? 'Leads our team referred to them that are still open count too.' : 'Leads our team refers to them will count too, once the lead owners update is applied.',
                  ],
                }}
              >
                Leads
              </Th>
              <Th align="right" className="hidden @md:table-cell" help="Their open Crazy Seal quotes, the ones that aren’t ordered yet: what they’d pay us for those materials, and how many quotes.">
                Quotes
              </Th>
              <Th
                className="hidden @3xl:table-cell"
                help={`The last time someone on their team did something in their portal, or they ordered, whichever is later. “Quiet” means they have open leads or quotes and nothing has happened for ${quietDays} days or more.`}
              >
                Last activity
              </Th>
              <Th
                align="right"
                className="hidden @min-[54rem]:table-cell"
                help={`Their orders in the dates picked at the top (${range.full}). Includes tax and shipping, minus refunds.`}
              >
                {range.label}
              </Th>
              <Th align="right" help="Shopify’s own total of what their linked customer records have spent, back to 2019.">
                Lifetime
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
                    <CellLink href={`/portal/admin/dealers/contractors/${c.id}/${range.query ? `?${range.query}` : ''}`} className="block truncate">
                      {c.name}
                    </CellLink>
                    <span className="block truncate text-[11px] text-adm-muted">
                      {[c.contact, c.email].filter(Boolean).join(' · ') || '—'}
                      {c.statuses.length > 0 && ` · ${c.statuses.join(', ')}`}
                    </span>
                    {/* Narrow panels hide the pipeline columns: a short line here instead. */}
                    {(c.pipeline.openLeads > 0 || c.pipeline.openQuotes > 0) && (
                      <span className="block truncate text-[11px] text-adm-muted @lg:hidden">
                        {[
                          c.pipeline.openLeads > 0 && `${num(c.pipeline.openLeads)} open lead${c.pipeline.openLeads === 1 ? '' : 's'}`,
                          c.pipeline.openQuotes > 0 && `${money0(c.pipeline.openQuoteValue)} in ${num(c.pipeline.openQuotes)} quote${c.pipeline.openQuotes === 1 ? '' : 's'}`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    )}
                    {/* Narrow panels hide the Portal column: its badge joins this row instead. */}
                    <span className={`mt-0.5 flex flex-wrap gap-1 ${c.pipeline.quiet ? '' : '@md:hidden'}`}>
                      {c.pipeline.quiet && (
                        <span title={`Open leads or quotes, and no activity in ${c.pipeline.idle} days`}>
                          <Badge tone="warn">Quiet {c.pipeline.idle}d</Badge>
                        </span>
                      )}
                      <span className="@md:hidden" title={TEAM_BADGE[c.team].title}>
                        <Badge tone={TEAM_BADGE[c.team].tone}>{TEAM_BADGE[c.team].label}</Badge>
                      </span>
                    </span>
                    {onboarding[c.id] && (
                      <span className="mt-0.5 flex" title={onboarding[c.id].qualified ? 'Finished getting started, or marked Qualified' : `${onboarding[c.id].steps} getting-started steps done`}>
                        {onboarding[c.id].qualified ? <Badge tone="good">Qualified</Badge> : <Badge tone="warn">Getting started</Badge>}
                      </span>
                    )}
                  </Td>
                  <Td className="hidden @6xl:table-cell">
                    <Badge tone={c.segment === 'rv' ? 'good' : 'gold'} dot={false}>
                      {SEGMENT_LABEL[c.segment]}
                    </Badge>
                  </Td>
                  <Td muted className="hidden @5xl:table-cell">
                    {placeLabel(c) || '—'}
                  </Td>
                  <Td muted className="hidden @6xl:table-cell" title={c.reps.length ? `On their dealer orders: ${c.reps.join(', ')}` : undefined}>
                    {c.repName ?? faint}
                  </Td>
                  <Td className="hidden @md:table-cell" title={TEAM_BADGE[c.team].title}>
                    <Badge tone={TEAM_BADGE[c.team].tone}>{TEAM_BADGE[c.team].label}</Badge>
                  </Td>
                  <Td className="hidden @5xl:table-cell" title={c.lastLoginAt ? `Last sign-in ${dateShort(c.lastLoginAt)}` : undefined}>
                    <Badge tone={PORTAL_BADGE[c.portal].tone}>{PORTAL_BADGE[c.portal].label}</Badge>
                  </Td>
                  <Td
                    align="right"
                    className="hidden @lg:table-cell"
                    title={c.pipeline.referredLeads ? `${c.pipeline.referredLeads} referred by us` : undefined}
                  >
                    {c.pipeline.openLeads ? (
                      <span className="font-semibold text-adm-ink">
                        {num(c.pipeline.openLeads)}
                        {c.pipeline.referredLeads > 0 && <span className="ml-1 text-[11px] font-normal text-adm-muted">({num(c.pipeline.referredLeads)} ours)</span>}
                      </span>
                    ) : (
                      faint
                    )}
                  </Td>
                  <Td align="right" className="hidden @md:table-cell">
                    {c.pipeline.openQuotes ? (
                      <>
                        <span className="font-semibold text-adm-ink">{money0(c.pipeline.openQuoteValue)}</span>
                        <span className="block text-[11px] text-adm-muted">
                          {num(c.pipeline.openQuotes)} quote{c.pipeline.openQuotes === 1 ? '' : 's'}
                        </span>
                      </>
                    ) : (
                      faint
                    )}
                  </Td>
                  <Td className="hidden @3xl:table-cell" title={c.pipeline.lastActivityAt ?? undefined}>
                    {c.pipeline.lastActivityAt ? (
                      <span className={c.pipeline.quiet ? 'font-semibold text-adm-warn' : 'text-adm-muted'}>{ago(c.pipeline.lastActivityAt)}</span>
                    ) : c.pipeline.open ? (
                      <span className={c.pipeline.quiet ? 'font-semibold text-adm-warn' : 'text-adm-muted'}>None yet</span>
                    ) : (
                      faint
                    )}
                  </Td>
                  <Td align="right" muted className="hidden @min-[54rem]:table-cell" title={c.rangeOrders ? orderCount(c.rangeOrders) : undefined}>
                    {c.rangeSales ? money0(c.rangeSales) : faint}
                  </Td>
                  <Td align="right" className="font-semibold text-adm-ink" title={c.customerCount ? `${orderCount(c.lifetimeOrders)} since 2019` : undefined}>
                    {c.lifetime ? money0(c.lifetime) : faint}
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
      </BoxSection>
    </>
  )
}
