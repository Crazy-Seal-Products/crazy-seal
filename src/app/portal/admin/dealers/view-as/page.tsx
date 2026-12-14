import type { Metadata } from 'next'
import { ScanEye } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getViewAsLog, getViewAsTargets, type ViewAsRow } from '@/lib/portal/admin/dealers'
import { ago, dateShort, dayKey, money0, num } from '@/lib/portal/admin/format'
import { one, pageNum, pick, type SearchParams } from '@/lib/portal/admin/params'
import { datesLabel, parsePeriod, periodLabel, periodParams } from '@/lib/portal/admin/ranges'
import { RangeControl } from '@/components/portal/admin/RangeControl'
import { ViewAsButton } from '@/components/portal/admin/ViewAsButton'
import { Badge, CellLink, Empty, hrefWith, PageHeader, Pagination, SearchBox, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'
import { PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelStat } from '@/components/portal/admin/PagePanel'
import { DemoButton } from '@/components/portal/admin/DemoButton'
import { PORTAL_BADGE } from '@/components/portal/admin/portal-state'

export const metadata: Metadata = { title: 'View as' }

const BASE = '/portal/admin/dealers/view-as/'
const PER_PAGE = 50

const FILTERS = [
  { key: 'all', label: 'Everyone' },
  { key: 'account', label: 'Has an account' },
  { key: 'base', label: 'No account · base view' },
] as const

type Filter = (typeof FILTERS)[number]['key']

/** The title bar's words for each tab. */
const FILTER_TITLE: Record<Filter, string> = {
  all: 'Everyone you can view as',
  account: 'Dealers with an account',
  base: 'Dealers with no account',
}

const test = (f: Filter, r: ViewAsRow) => (f === 'account' ? Boolean(r.proUserId) : f === 'base' ? !r.proUserId : true)

export default async function AdminViewAsPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin('view_as')
  const sp = await searchParams
  const q = one(sp.q)?.toLowerCase()
  const filter = pick(sp.filter, FILTERS, 'all')
  const today = dayKey(new Date())
  // The dates set the Views count; the list of people is everyone, whatever the dates.
  const period = parsePeriod(sp, { today })
  const [targets, log] = await Promise.all([getViewAsTargets(), getViewAsLog(period)])
  const rangeLabel = periodLabel(period.key, log.window, today)
  const rangeFull = period.key === 'custom' ? rangeLabel : `${rangeLabel}, ${datesLabel(log.window.from, log.window.to, today)}`

  const searched = q ? targets.filter((r) => [r.name, r.contact, r.email, r.location].some((v) => v?.toLowerCase().includes(q))) : targets
  const rows = searched.filter((r) => test(filter, r))
  const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE))
  const current = Math.min(pageNum(sp.page), pages)
  const shown = rows.slice((current - 1) * PER_PAGE, current * PER_PAGE)
  const params = { q: one(sp.q), filter: filter === 'all' ? undefined : filter, ...(period.key === 'mtd' ? {} : periodParams(period, log.window)) }
  const withAccount = targets.filter((r) => r.proUserId).length

  const tab = (key: string) => hrefWith(BASE, params, { filter: key === 'all' ? undefined : key, page: undefined })

  return (
    <>
      <PageHeader
        title="View as"
        help={{
          what: 'Open the portal (the contractor side of our website) as one of these people, to see what they see and help them.',
          points: [
            'It opens in a new tab, and anything you change there is saved as if they did it.',
            'Just looking changes nothing, and you can never set or change their password there.',
            'Every view is logged with your name, and it ends after 1 hour or when you click “Back to admin”.',
            '“Base view” means they have no login yet, so you see what they would get after signing up: the portal built from their Shopify record.',
            'A contractor’s company portal opens from their page under Contractors.',
            '“New contractor demo”, top right, opens a brand-new contractor’s portal from the very start, made fresh each time.',
          ],
        }}
        actions={
          <span className="flex flex-wrap items-center gap-2">
          <DemoButton />
          <RangeControl
            value={period.key}
            window={log.window}
            today={today}
            min={log.firstDay}
            base={BASE}
            params={params}
            help={{
              what: 'Pick the dates for how many times staff used View as, in the panel on the right.',
              points: [
                'Month to date: from the 1st of this month to today. Today and Year to date work the same way.',
                'Custom: any dates you like. Pick them on the calendar, or type them, then press Apply.',
                'The list below always shows everyone you can view.',
              ],
            }}
          />
          </span>
        }
      />

      <PagePanel
        title="View as"
        help={{
          what: 'Who you can open the portal as, and how often staff use View as.',
          points: ['Press a number to list those dealers.', 'These count everyone. They don’t change with the search.'],
        }}
      >
        <PanelStat
          hero
          label="Dealers you can view"
          value={num(targets.length)}
          sub="Roster plus portal accounts"
          href={tab('all')}
          active={filter === 'all'}
          help="Everyone in the list below: contractors with a login or an email on their Shopify record, plus logins that don’t belong to a contractor."
        />
        <PanelStat
          label="With a portal account"
          value={num(withAccount)}
          sub="Opens their account"
          href={tab('account')}
          active={filter === 'account'}
          help="People who have a login. View as opens their real account."
        />
        <PanelStat
          label="No account yet"
          value={num(targets.length - withAccount)}
          sub="Opens the base view"
          href={tab('base')}
          active={filter === 'base'}
          help="People with no login yet. View as opens the base view: what they would see after signing up."
        />
        <PanelStat
          label={`Views · ${rangeLabel}`}
          value={num(log.inRange)}
          sub="By all admins"
          help={`How many times anyone on our staff started View as in the dates picked at the top (${rangeFull}).`}
        />
      </PagePanel>

      <PageBox
        icon={<ScanEye />}
        title={FILTER_TITLE[filter]}
        help={{
          what: 'Who the list shows. The tabs switch it; the numbers on them count each one.',
          points: [
            'Has an account: they have a login, so View as opens their real account.',
            'No account · base view: no login yet, so View as opens the portal built from their Shopify record, as they’d see it after signing up.',
            'View as opens the Pro Portal in a new tab, where you work as them.',
          ],
        }}
        helpLabel="these dealers"
        meta={`${num(rows.length)} ${rows.length === 1 ? 'dealer' : 'dealers'}${one(sp.q) ? ` matching “${one(sp.q)}”` : ''}`}
        tabsLabel="Dealer filters"
        tabs={FILTERS.map((f) => ({ key: f.key, label: f.label, count: searched.filter((r) => test(f.key, r)).length, href: tab(f.key) }))}
        value={filter}
        toolbar={<SearchBox base={BASE} params={params} value={one(sp.q)} placeholder="Dealer, email, state…" />}
      >
        {shown.length ? (
          <>
            <Table>
              <THead>
                <Th>Dealer</Th>
                <Th
                  className="hidden @md:table-cell"
                  help="“Active”: signed in or used the portal within the last 30 days. “Idle 30d+”: not for more than 30 days. “Never signed in”: has a login but never used it. “No account”: no login yet.">
                  Portal
                </Th>
                <Th
                  className="hidden @5xl:table-cell"
                  help={{
                    what: 'A badge worked out from their Shopify record. Tags are labels on a customer in Shopify.',
                    points: [
                      'Pro: tagged Dealer, Pro or Professional. Commercial: a business tag, like Commercial or Fleet.',
                      'High Volume: 5 or more orders. Member: none of these.',
                    ],
                  }}
                >
                  Pro status
                </Th>
                <Th className="hidden @2xl:table-cell">Last sign-in</Th>
                <Th align="right" className="hidden @3xl:table-cell" help="What they have spent with us since 2019, from Shopify.">
                  Lifetime
                </Th>
                <Th align="right">
                  <span className="sr-only">View as</span>
                </Th>
              </THead>
              <TBody>
                {shown.map((r) => (
                  <Tr key={r.key}>
                    <Td className="max-w-[10rem] @xl:max-w-[16rem]">
                      {r.customerLegacyId ? (
                        <CellLink href={`/portal/admin/customers/${r.customerLegacyId}/`} className="block truncate">
                          {r.name}
                        </CellLink>
                      ) : (
                        <span className="block truncate font-semibold text-adm-ink">{r.name}</span>
                      )}
                      <span className="block truncate text-[11px] text-adm-muted">
                        {r.contact ?? r.email ?? 'No email'}
                        {r.location !== '—' && ` · ${r.location}`}
                      </span>
                      {/* Narrow panels hide the Portal and Lifetime columns: show them here instead. */}
                      <span className="mt-1 flex items-center gap-1.5 text-[11px] @3xl:hidden">
                        <span className="shrink-0 @md:hidden">
                          <Badge tone={PORTAL_BADGE[r.portal].tone}>{PORTAL_BADGE[r.portal].label}</Badge>
                        </span>
                        <span className="min-w-0 truncate font-semibold text-adm-ink tabular-nums">
                        {money0(r.spent)}<span className="hidden @sm:inline"> lifetime</span>
                      </span>
                      </span>
                    </Td>
                    <Td className="hidden @md:table-cell">
                      <Badge tone={PORTAL_BADGE[r.portal].tone}>{PORTAL_BADGE[r.portal].label}</Badge>
                    </Td>
                    <Td className="hidden @5xl:table-cell">
                      <span className="flex gap-1">
                        {r.statuses.map((s) => (
                          <Badge key={s} tone={s === 'Member' ? 'neutral' : 'gold'} dot={false}>
                            {s}
                          </Badge>
                        ))}
                      </span>
                    </Td>
                    <Td muted className="hidden @2xl:table-cell">
                      {r.lastLoginAt ? `${dateShort(r.lastLoginAt)} · ${ago(r.lastLoginAt)}` : '—'}
                    </Td>
                    <Td align="right" className="hidden font-semibold text-adm-ink @3xl:table-cell">
                      {money0(r.spent)}
                    </Td>
                    <Td align="right">
                      {r.proUserId || r.email ? (
                        <ViewAsButton proUserId={r.proUserId} customerId={r.customerId} name={r.name} />
                      ) : (
                        <span className="text-[11.5px] text-adm-faint" title="The portal works off the dealer’s email, and their Shopify record has none">
                          No email
                        </span>
                      )}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
            <Pagination page={current} pages={pages} total={rows.length} base={BASE} params={params} noun="dealers" />
          </>
        ) : (
          <Empty>No dealers match.</Empty>
        )}
      </PageBox>
    </>
  )
}
