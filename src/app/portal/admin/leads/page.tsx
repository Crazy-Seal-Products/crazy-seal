import type { Metadata } from 'next'
import Link from 'next/link'
import { DollarSign, Flame, Inbox, PhoneCall, Settings, Timer } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { adminCan, requirePortalAdmin } from '@/lib/portal/admin/auth'
import {
  BOARD_GROUPS,
  getLeads,
  HOT_LABEL,
  isClosedStatus,
  isOwnerFilter,
  leadsMark,
  LEAD_SOURCES,
  LEAD_STATUS_FILTERS,
  LEAD_TYPES,
  LEAD_VIEWS,
  OWNER_SCOPES,
  SOURCE_LABEL,
  statusOptions,
  type HotFlag,
  type OwnerScope,
} from '@/lib/portal/admin/leads'
import { claimsLeads, getMyStaffId, leadPermissions, mayWorkLead } from '@/lib/portal/admin/lead-owners'
import { markAllLeadsSeen } from '@/lib/portal/admin/lead-actions'
import { getLeadViewPref } from '@/lib/portal/admin/lead-view'
import { dateShort, dateTime, dayKey, money0, num, pct } from '@/lib/portal/admin/format'
import { one, pageNum, pick, type SearchParams } from '@/lib/portal/admin/params'
import { parsePeriod, periodLabel, periodParams } from '@/lib/portal/admin/ranges'
import { RangeControl } from '@/components/portal/admin/RangeControl'
import {
  Badge,
  CellLink,
  Empty,
  hrefWith,
  InfoTip,
  PageHeader,
  Pagination,
  SearchBox,
  Segmented,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from '@/components/portal/admin/ui'
import { BoxSection, PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelGrid, PanelHeading, PanelStat } from '@/components/portal/admin/PagePanel'
import { ActionButton } from '@/components/portal/admin/controls'
import { BUTTON } from '@/components/portal/admin/styles'
import { LeadBoard } from '@/components/portal/admin/leads/LeadBoard'
import { LeadOwnerControl } from '@/components/portal/admin/leads/LeadOwnerControl'
import { LeadStatusSelect } from '@/components/portal/admin/leads/LeadStatusSelect'
import { LeadToaster } from '@/components/portal/admin/leads/LeadToaster'
import { LiveRefresh } from '@/components/portal/admin/leads/LiveRefresh'
import { LeadViewControls, ParamSelect } from '@/components/portal/admin/leads/LeadViewControls'

export const metadata: Metadata = { title: 'Leads' }

const BASE = '/portal/admin/leads/'
const TYPE_BADGE = { quote: { tone: 'good', label: 'Quote' }, business: { tone: 'gold', label: 'Dealer' }, contact: { tone: 'neutral', label: 'Contact' } } as const
const HOT_ICON: Record<HotFlag, typeof PhoneCall> = { call: PhoneCall, big: DollarSign, expiring: Timer }
/** The title bar's words for each "whose leads" tab. */
const OWNER_TITLE: Record<OwnerScope, string> = {
  mine_open: 'Your leads and unclaimed ones',
  mine: 'Your leads',
  unclaimed: 'Unclaimed leads',
  all: 'Every lead',
}
/** Before migration 058 there are no owners: the tabs are the lead types instead. */
const TYPE_TITLE: Record<(typeof LEAD_TYPES)[number]['key'], string> = {
  all: 'All leads',
  quote: 'Purchase quotes',
  business: 'Dealer / partner leads',
  contact: 'Contact messages',
}

export default async function AdminLeadsPage({ searchParams }: { searchParams: SearchParams }) {
  const admin = await requirePortalAdmin('leads')
  const sp = await searchParams
  const isRep = claimsLeads(admin)
  const [me, pref, canOpenQuotes, mark] = await Promise.all([
    getMyStaffId().catch(() => null),
    // A Sales rep starts on the board (Mike and Amber work in Kanban), everyone else on the list.
    getLeadViewPref(admin, { view: isRep ? 'board' : 'list', group: 'status' }),
    adminCan('quotes'),
    leadsMark().catch(() => ''),
  ])

  const view = pick(sp.view, LEAD_VIEWS, pref.view)
  let group = pick(sp.group, BOARD_GROUPS, pref.group)
  const type = pick(sp.type, LEAD_TYPES, 'all')
  const status = pick(sp.status, LEAD_STATUS_FILTERS, 'open')
  const source = pick(sp.source, LEAD_SOURCES, 'all')
  // A Sales rep starts on their own leads plus the unclaimed ones.
  const defaultOwner: OwnerScope = isRep ? 'mine_open' : 'all'
  const ownerParam = one(sp.owner)
  const owner = ownerParam && isOwnerFilter(ownerParam) ? ownerParam : defaultOwner
  const hot = one(sp.hot) === '1'
  const q = one(sp.q)
  const page = pageNum(sp.page)
  let board = view === 'board' ? group : null
  const today = dayKey(new Date())
  // Month to date, like every other page. The list shows the leads that came in on these dates; the board
  // shows every open lead whatever its date, and the closed stages from these dates (see getLeads).
  const period = parsePeriod(sp, { today })

  let data = await getLeads({ type, status, source, owner, hot, q, page, board, me, mark, period })
  // Before migration 058 there are no owners to group by: the board shows the stages.
  if (!data.ready && board === 'owner') {
    group = 'status'
    board = 'status'
    data = await getLeads({ type, status, source, owner, hot, q, page, board, me, mark, period })
  }
  const perms = await leadPermissions(admin, data.ready)
  const ready = data.ready

  const params = {
    view,
    group: view === 'board' ? group : undefined,
    type: type === 'all' ? undefined : type,
    status: status === 'open' ? undefined : status,
    source: source === 'all' ? undefined : source,
    owner: owner === defaultOwner ? undefined : owner,
    hot: hot ? '1' : undefined,
    q,
    ...periodParams(period, data.window),
  }
  const link = (patch: Record<string, string | undefined>) => hrefWith(BASE, params, { page: undefined, ...patch })
  const scopeParam = (key: string) => (key === defaultOwner ? undefined : key)
  /** The same view over every date. */
  const allDates = (patch: Record<string, string | undefined> = {}) => link({ range: 'all', from: undefined, to: undefined, ...patch })
  const datesLabel = periodLabel(period.key, data.window, today)
  // What the board's closed stages hold: the leads closed on the dates picked. Before 058 nothing records when a
  // lead was closed, so they hold the closed leads that came in on those dates.
  const closedStages = ready ? 'Won, Lost, Spam, and Closed for older leads' : 'Closed and Spam'
  const closedRule = ready ? 'the leads closed on the dates picked' : 'the leads that came in on the dates picked'
  const closedNames = data.columns.filter((c) => c.closed).map((c) => c.label)
  const named = closedNames.join(', ').replace(/, ([^,]*)$/, ' and $1')
  const openOnBoard = board === 'status' || !isClosedStatus(status)
  const closedOnBoard = board === 'status' ? closedNames.length > 0 : board === 'owner' && (status === 'all' || isClosedStatus(status))
  const boardLine = [
    openOnBoard
      ? board === 'owner' && status !== 'open' && status !== 'all'
        ? `Every ${LEAD_STATUS_FILTERS.find((f) => f.key === status)?.label ?? 'open'} lead, whatever day it came in.`
        : 'Every open lead, whatever day it came in.'
      : null,
    closedOnBoard
      ? board === 'status'
        ? `${named} ${closedNames.length === 1 ? 'shows' : 'show'} ${closedRule} (${datesLabel}).`
        : status === 'all'
          ? `Closed leads: ${closedRule} (${datesLabel}).`
          : `${LEAD_STATUS_FILTERS.find((f) => f.key === status)?.label ?? 'These'} leads: ${closedRule} (${datesLabel}).`
      : null,
  ]
    .filter(Boolean)
    .join(' ')
  const s = data.summary
  // The leads still marked New count every date (a to-do); "Show all" lists them all, whoever has them.
  const allNew = s.untouchedElsewhere > 0 && (
    <CellLink href={allDates({ view: 'list', group: undefined, status: 'new', type: undefined, source: undefined, hot: undefined, q: undefined, owner: scopeParam('all') })} className="font-medium">
      Show all {num(s.untouched)}
    </CellLink>
  )
  // Leads matching the same filters and search outside what's shown (an open lead from last month in the list, a
  // lead won last month on the board).
  const elsewhere = data.elsewhere > 0 && (
    <>
      {num(data.elsewhere)} more from other dates ·{' '}
      <CellLink href={allDates()} className="font-medium">
        Show all
      </CellLink>
    </>
  )
  const scopes = OWNER_SCOPES.filter((s) => perms.canClaim || (s.key !== 'mine' && s.key !== 'mine_open'))
  const oneRep = data.reps.some((r) => r.id === owner) ? owner : ''
  const options = statusOptions(ready)
  // A stage a card can be dragged to. "Closed" is only for older leads once Won and Lost exist.
  const targets = options.filter((s) => !ready || s.key !== 'closed').map(({ key, label }) => ({ key, label }))

  // The box's tabs: whose leads (once leads have owners), or before that the lead types.
  const repPicked = data.reps.find((r) => r.id === owner)
  const boxTitle = ready
    ? repPicked
      ? repPicked.id === me
        ? 'Your leads'
        : `${repPicked.name}’s leads`
      : (OWNER_TITLE[owner as OwnerScope] ?? 'Leads')
    : TYPE_TITLE[type]
  const typeLabel = LEAD_TYPES.find((t) => t.key === type)?.label
  const statusLabel = LEAD_STATUS_FILTERS.find((f) => f.key === status)?.label
  const boxMeta = [
    board
      ? `${num(data.total)} ${data.total === 1 ? 'lead' : 'leads'} on the board`
      : `${num(data.total)} ${status === 'all' ? '' : `${status === 'open' ? 'open' : statusLabel} `}${data.total === 1 ? 'lead' : 'leads'} · ${datesLabel}`,
    ready && type !== 'all' ? typeLabel : null,
    source !== 'all' ? LEAD_SOURCES.find((x) => x.key === source)?.label : null,
    hot ? 'hot only' : null,
    q ? `matching “${q}”` : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <>
      <LeadToaster />
      <PageHeader
        title="Leads"
        help={{
          what: 'People who filled in a form on our website, asked for a quote, or were quoted by our team on the phone. Each one is a lead (someone who might buy).',
          points: [
            'People who may buy or work with us: quote requests, dealer inquiries and contact messages. Claim a lead to work it, so nobody else calls the same person.',
            'Each lead has an owner: the sales rep working it. Sales reps press Claim to take an unclaimed lead; then everyone sees it’s theirs and nobody else calls.',
            'Admins can give a lead to a rep, or move it to another rep, with the Owner menu.',
            'The status is where the lead is in the sales pipeline: New, Contacted, Qualified, Quoted, then Won or Lost. On the Board, drag a card to change it.',
            'Gold cards are hot: the buyer asked for a call, the quote is big, or its price lock is ending soon. After you call someone back, press “Called them” on the card.',
            'Website leads are also sent to Zoho CRM. Changing the owner or status here changes nothing in Zoho and emails no customer.',
            'The list and the numbers start on Month to date: the leads that came in since the 1st of this month. Pick Today, Year to date (from January 1), or Custom for any dates.',
            ready
              ? 'The Board shows every lead still open (New, Contacted, Qualified, Quoted), whatever day it came in, so nothing you’re working drops off. Its closed stages (Won, Lost, Spam, and Closed for older leads) show the leads closed on the dates picked: win an old lead today and it’s in Won on Today. A lead closed before the board began goes by the day it came in.'
              : 'The Board shows every lead still open (New, Contacted, Qualified), whatever day it came in, so nothing you’re working drops off. Its closed stages (Closed, Spam) show the closed leads that came in on the dates picked.',
            'The numbers are in the panel on the right (the Summary button on smaller screens).',
            '“Never followed up”, “Unclaimed” and “Hot leads” count every date: they are your to-do list. “Show all” lists the leads still New.',
            'When leads from other dates match the same filters and search (an open lead from last month, say), “Showing” says how many, and “Show all” lists them too.',
          ],
        }}
        actions={
          <>
            <RangeControl
              value={period.key}
              window={data.window}
              today={today}
              min={data.firstDay}
              base={BASE}
              params={params}
              help={{
                what: 'Pick which days the list and the numbers cover: the leads that came in on those days.',
                points: [
                  'Today: today so far.',
                  'Month to date: from the 1st of this month to today.',
                  'Year to date: from January 1 to today.',
                  'Custom: any dates you like. Pick them on the calendar, or type them, then press Apply.',
                  `On the Board, every lead still open shows whatever day it came in; ${closedStages} show ${closedRule.replace('the dates picked', 'these dates')}.`,
                  '“Never followed up”, “Unclaimed” and “Hot leads” always count every date.',
                ],
              }}
            />
            <LeadViewControls
              view={view}
              group={group}
              grouping={data.ready}
              hrefs={{
                board: link({ view: 'board', group }),
                list: link({ view: 'list', group: undefined }),
                status: link({ view: 'board', group: 'status' }),
                owner: link({ view: 'board', group: 'owner' }),
              }}
            />
            {perms.canEditSettings && (
              <Link href={`${BASE}settings/`} className={BUTTON.default}>
                <Settings aria-hidden="true" className="h-3.5 w-3.5" /> Settings
              </Link>
            )}
          </>
        }
      >
        {!ready && (
          <p className="rounded-md bg-amber-400/10 px-3 py-2 text-[12px] text-adm-warn ring-1 ring-inset ring-amber-400/30">
            Claiming leads, owners, the Quoted, Won and Lost stages and each lead’s history start once the database update for lead owners (058) is applied. Until then the page works as it did.
          </p>
        )}
      </PageHeader>

      <PagePanel
        title="Leads"
        help={{
          what: 'The leads waiting for someone to act, and how many came in on the dates picked.',
          points: [
            ready
              ? '“Never followed up”, “Unclaimed” and “Hot leads” count every date, whatever dates are picked: they are your to-do list.'
              : '“Never followed up” and “Hot leads” count every date, whatever dates are picked: they are your to-do list.',
            'The numbers under the dates count the leads that came in on the dates picked at the top.',
            '“Showing” counts the leads in the list or on the board.',
          ],
        }}
      >
        <PanelHeading help="These count every lead, whatever the dates picked: they are your to-do list.">To do · every date</PanelHeading>
        <PanelStat
          hero
          label="Never followed up"
          value={num(s.untouched)}
          sub={allNew ? <>{num(s.untouchedElsewhere)} from other dates · {allNew}</> : 'status New · every date'}
          help="All leads still marked New: nobody has moved them on yet. It counts every lead, whatever the dates picked. “Show all” lists them, from every date."
        />
        {ready ? (
          <PanelGrid>
            <PanelStat
              compact
              label="Unclaimed"
              value={num(s.unclaimed)}
              sub="open · every date"
              help="Open leads (New, Contacted, Qualified or Quoted) that no sales rep has claimed yet. It counts every lead, whatever the dates picked."
            />
            <HotStat count={s.hot} settings={data.settings} compact />
          </PanelGrid>
        ) : (
          <HotStat count={s.hot} settings={data.settings} />
        )}
        <PanelHeading help="These count the leads that came in on the dates picked at the top.">{datesLabel}</PanelHeading>
        <PanelGrid>
          <PanelStat compact label="Came in" value={num(s.total)} sub={`${num(s.quotes)} purchase quotes`} help="How many leads came in on the dates picked, of any type or status, and how many of them want a price." />
          <PanelStat
            compact
            label="Sent to Zoho"
            value={num(s.inZoho)}
            sub={pct(s.total ? s.inZoho / s.total : 0)}
            help="How many leads from the dates picked reached Zoho CRM, and their share of those leads. Requests from a contractor’s page aren’t sent, so they lower the %."
          />
        </PanelGrid>
        {!ready && (
          <PanelStat label="Dealer / partner" value={num(s.business)} help="Leads from the dates picked, of any status, from businesses that want to work with us, such as dealers and contractors." />
        )}
        <PanelStat
          label="Showing"
          value={num(data.total)}
          sub={elsewhere || 'with these filters'}
          help={
            board
              ? `How many leads are on the board: open leads whatever day they came in, and closed ones (${closedStages}): ${closedRule}. When more match from other dates, the small line says how many, and “Show all” lists them with every date.`
              : 'How many leads match the tabs, search and dates you picked. When leads from other dates match the same tabs and search, the small line says how many, and “Show all” lists them with every date.'
          }
        />
      </PagePanel>

      <PageBox
        icon={<Inbox />}
        title={boxTitle}
        help={
          ready
            ? {
                what: 'Which leads to show, by who is working them.',
                points: [
                  ...(perms.canClaim ? ['Mine + unclaimed: yours, and the ones nobody has claimed yet. This is where you start.', 'Mine: only the leads you’ve claimed or been given.'] : []),
                  'Unclaimed: nobody is working these yet.',
                  'Everyone: every lead, whoever has it.',
                  'The numbers count the leads each one would show with the other filters you picked.',
                ],
              }
            : {
                what: 'Which leads to show, by what they asked for. The numbers count the leads each one would show with the other filters you picked.',
                points: ['Purchase quotes: they want a price or help to buy.', 'Dealer / partner: a business that wants to work with us.', 'Contact: any other message.'],
              }
        }
        helpLabel={ready ? 'Whose leads' : 'these leads'}
        meta={boxMeta}
        tabsLabel={ready ? 'Whose leads' : 'Lead types'}
        tabs={
          ready
            ? scopes.map((x) => ({ key: x.key, label: x.label, count: data.scopeCounts[x.key], href: link({ owner: scopeParam(x.key) }) }))
            : LEAD_TYPES.map((t) => ({ key: t.key, label: t.label, count: data.typeCounts[t.key], href: link({ type: t.key === 'all' ? undefined : t.key }) }))
        }
        value={ready ? owner : type}
        toolbar={
          <>
            {ready && <Segmented options={LEAD_TYPES.map((t) => ({ ...t, count: data.typeCounts[t.key] }))} value={type} param="type" base={BASE} params={params} />}
            {board !== 'status' && (
              <Segmented
                options={LEAD_STATUS_FILTERS.filter((s) => s.key === 'open' || s.key === 'all' || options.some((o) => o.key === s.key)).map((s) => ({ ...s, count: data.statusCounts[s.key] }))}
                value={status}
                param="status"
                base={BASE}
                params={params}
              />
            )}
            {ready && data.reps.length > 0 && (
              <span className="inline-flex items-center gap-0.5">
                <ParamSelect
                  label="Rep"
                  value={oneRep}
                  options={[{ key: '', label: 'Any rep' }, ...data.reps.map((r) => ({ key: r.id, label: r.id === me ? `${r.name} (you)` : r.name }))]}
                  hrefs={Object.fromEntries([['', link({ owner: scopeParam('all') })], ...data.reps.map((r) => [r.id, link({ owner: r.id })])])}
                />
                <InfoTip label="Rep" help="Show only the leads one sales rep is working. “Any rep” shows everyone’s." />
              </span>
            )}
            <span className="inline-flex items-center gap-0.5">
              <ParamSelect label="Source" value={source} options={LEAD_SOURCES} hrefs={Object.fromEntries(LEAD_SOURCES.map((s) => [s.key, link({ source: s.key === 'all' ? undefined : s.key })]))} />
              <InfoTip
                label="Source"
                help={{
                  what: 'Where the lead came from.',
                  points: [
                    'Website quote builder: they priced their roof on our site.',
                    'Staff quote (phone): one of us built a quote for them in the admin.',
                    'Contractor’s page: a quote request from one of our contractors’ own pages.',
                    'Website form: the contact, dealer and other forms on our site.',
                  ],
                }}
              />
            </span>
            <span className="inline-flex items-center gap-0.5">
              <Link
                href={link({ hot: hot ? undefined : '1' })}
                scroll={false}
                aria-pressed={hot}
                className={twMerge(
                  'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium transition',
                  hot ? 'border-adm-gold/60 bg-adm-gold/15 text-adm-gold-text' : 'border-adm-line bg-adm-input text-adm-soft hover:text-adm-ink',
                )}
              >
                <Flame aria-hidden="true" className="h-3.5 w-3.5" /> Hot only
              </Link>
              <InfoTip label="Hot only" help="Show only hot leads: the buyer asked for a call, the quote is big, or its price lock ends soon. Press again to show all." />
            </span>
            <SearchBox base={BASE} params={params} value={q} placeholder="Name, email, phone, RV, business…" />
          </>
        }
      >
        {data.notices.length > 0 && (
          <BoxSection
            title="Assigned to you"
            meta={`${data.notices.length} new`}
            help="An admin gave you these leads. Open one and it stops showing here. “Mark all as seen” clears the list without opening them."
            actions={<ActionButton action={markAllLeadsSeen}>Mark all as seen</ActionButton>}
            flush
            className="bg-adm-gold/[0.04]"
          >
            <ul className="divide-y divide-adm-line-soft pb-1 text-[12.5px]">
              {data.notices.slice(0, 8).map((n) => (
                <li key={n.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-1.5 @lg:px-6">
                  <CellLink href={`${BASE}${n.id}/`}>{n.name}</CellLink>
                  <span className="min-w-0 flex-1 truncate text-adm-muted">{[n.interest !== '—' ? n.interest : null, n.quote ? money0(n.quote.total) : null].filter(Boolean).join(' · ')}</span>
                  <span className="text-[11px] text-adm-faint">{n.claimedAt ? `assigned ${dateTime(n.claimedAt)}` : null}</span>
                </li>
              ))}
            </ul>
          </BoxSection>
        )}

        {board ? (
          <BoxSection>
            <p className="mb-2.5 text-[12px] text-adm-muted">
              {boardLine}
              {elsewhere && <> {elsewhere}</>}
            </p>
            <LeadBoard
              group={board}
              columns={data.columns}
              perms={{ ready, myStaffId: perms.myStaffId, canClaim: perms.canClaim, canAssign: perms.canAssign, limitedToOwn: perms.limitedToOwn }}
              reps={data.reps}
              targets={targets}
              canOpenQuotes={canOpenQuotes}
              mark={mark}
              seeAll={Object.fromEntries(
                // The list over every date: an open column holds leads from every date, and the list goes by the day a
                // lead came in, not the day it was closed, so the dated list could show fewer than the column.
                // `exact`: the column holds open leads only, so the list over every date has just those.
                data.columns.map((c) => [
                  c.key,
                  {
                    href: allDates({ view: 'list', group: undefined, ...(board === 'status' ? { status: c.key } : { owner: c.key }) }),
                    exact: board === 'status' ? !c.closed : status !== 'all' && !isClosedStatus(status),
                  },
                ]),
              )}
            />
          </BoxSection>
        ) : (
          <BoxSection flush>
            {data.rows.length ? (
              <Table>
                <THead>
                  <Th className="hidden @sm:table-cell">Received</Th>
                  <Th>Lead</Th>
                  {ready && (
                    <Th help="The sales rep working this lead. Sales reps press Claim to take an unclaimed one; admins pick a rep from the menu.">Owner</Th>
                  )}
                  <Th className="hidden @lg:table-cell" align="right" help="The lead’s quote: its newest open one, or its newest. Gold marks show why a lead is hot.">
                    Quote
                  </Th>
                  <Th className="hidden @xl:table-cell" help="Quote (blue): wants a price or help to buy. Dealer (gold): a business that wants to work with us. Contact (grey): any other message.">
                    Type
                  </Th>
                  <Th className="hidden @3xl:table-cell">Interested in</Th>
                  <Th className="hidden @5xl:table-cell">Location</Th>
                  <Th className="hidden @6xl:table-cell" help="Where the lead came from: the quote builder, a staff quote, a contractor’s page, or a form on our website.">
                    Source
                  </Th>
                  <Th className="hidden @7xl:table-cell" help="“Synced” means this lead is in Zoho CRM, where our sales team keeps track of customers.">
                    Zoho
                  </Th>
                  <Th help="Where the lead is in the pipeline. Pick a new status and it saves right away. It changes nothing in Zoho and emails no one.">Status</Th>
                </THead>
                <TBody>
                  {data.rows.map((r) => {
                    const t = TYPE_BADGE[r.type]
                    const canWork = mayWorkLead(perms, r.owner?.id ?? null)
                    return (
                      <Tr key={r.id} className={r.hot.length ? 'bg-adm-gold/[0.04]' : undefined}>
                        <Td muted title={dateTime(r.createdAt)} className="hidden @sm:table-cell">
                          {dateShort(r.createdAt)}
                        </Td>
                        <Td className="max-w-[9rem] @md:max-w-[16rem]">
                          <span className="flex items-center gap-1">
                            <CellLink href={`${BASE}${r.id}/`} className="block truncate">
                              {r.name}
                            </CellLink>
                            {r.hot.map((f) => {
                              const Icon = HOT_ICON[f]
                              return (
                                <span key={f} title={HOT_LABEL[f]} className="shrink-0 text-adm-gold-text">
                                  <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                                  <span className="sr-only">{HOT_LABEL[f]}</span>
                                </span>
                              )
                            })}
                            {r.notice && <Badge tone="info">New for you</Badge>}
                          </span>
                          <span className="block truncate text-[11px] text-adm-muted">
                            <span className="@sm:hidden">{dateShort(r.createdAt)} · </span>
                            {[r.company, r.email, r.phone].filter(Boolean).join(' · ')}
                          </span>
                        </Td>
                        {ready && (
                          <Td>
                            <LeadOwnerControl leadId={r.id} leadName={r.name} owner={r.owner} perms={perms} reps={data.reps} compact closed={isClosedStatus(r.status)} />
                          </Td>
                        )}
                        <Td align="right" className="hidden @lg:table-cell">
                          {r.quote ? (
                            canOpenQuotes ? (
                              <Link href={`/portal/admin/quotes/${r.quote.id}/`} className="font-medium text-adm-ink hover:text-adm-blue-bright hover:underline" title={`Quote ${r.quote.number}`}>
                                {money0(r.quote.total)}
                              </Link>
                            ) : (
                              <span title={`Quote ${r.quote.number}`}>{money0(r.quote.total)}</span>
                            )
                          ) : (
                            <span className="text-adm-faint">—</span>
                          )}
                        </Td>
                        <Td className="hidden @xl:table-cell">
                          <Badge tone={t.tone}>{t.label}</Badge>
                        </Td>
                        <Td muted className="hidden max-w-[12rem] truncate @3xl:table-cell @6xl:max-w-[16rem]">
                          {r.interest}
                        </Td>
                        <Td muted className="hidden max-w-[10rem] truncate @5xl:table-cell">
                          {r.location || '—'}
                        </Td>
                        <Td muted className="hidden max-w-[12rem] truncate @6xl:table-cell" title={r.sourcePage ?? undefined}>
                          {SOURCE_LABEL[r.source]}
                          {r.referred && <span className="block truncate text-[11px] text-adm-faint">Referred to {r.referred.name}</span>}
                        </Td>
                        <Td className="hidden @7xl:table-cell">{r.zoho ? <Badge tone="info">Synced</Badge> : <span className="text-adm-faint">—</span>}</Td>
                        <Td>
                          {canWork ? (
                            <LeadStatusSelect leadId={r.id} leadName={r.name} value={r.status} options={options} label={`Status for ${r.name}`} />
                          ) : (
                            <span title={`${r.owner?.name ?? 'Another rep'} is working this lead`}>
                              <Badge tone="neutral">{options.find((o) => o.key === r.status)?.label ?? 'New'}</Badge>
                            </span>
                          )}
                        </Td>
                      </Tr>
                    )
                  })}
                </TBody>
              </Table>
            ) : (
              <Empty>
                {q || hot || type !== 'all' || source !== 'all' ? 'No leads match these filters' : owner === 'mine' && !elsewhere ? 'You have no leads yet. Claim one from Unclaimed' : 'No leads match'}
                {elsewhere ? ' in these dates' : ''}.{elsewhere && <> {elsewhere}</>}
              </Empty>
            )}
            <Pagination page={page} pages={data.pages} total={data.total} base={BASE} params={params} noun="leads" />
            {/* Owners and statuses others change show up here within half a minute (the board has its own). */}
            <LiveRefresh mark={mark} />
          </BoxSection>
        )}
      </PageBox>
    </>
  )
}

/** Hot leads, every date: what counts depends on the settings, so the note says which rules are on. */
function HotStat({ count, settings, compact = false }: { count: number; settings: { hotWantsCall: boolean; hotQuoteOver: number; hotExpiringHours: number }; compact?: boolean }) {
  return (
    <PanelStat
      compact={compact}
      label="Hot leads"
      value={num(count)}
      sub="open · every date"
      help={{
        what: 'Open leads that stand out, whatever day they came in:',
        points: [
          settings.hotWantsCall ? 'the buyer asked for a sales rep to call, and nobody has yet;' : 'asking for a call doesn’t count right now;',
          settings.hotQuoteOver > 0 ? `an open quote of ${money0(settings.hotQuoteOver)} or more;` : 'big quotes don’t count right now;',
          settings.hotExpiringHours > 0 ? `an open quote whose price lock ends within ${settings.hotExpiringHours} hours.` : 'price locks ending soon don’t count right now.',
          'An admin can change these under Settings.',
        ],
      }}
    />
  )
}
