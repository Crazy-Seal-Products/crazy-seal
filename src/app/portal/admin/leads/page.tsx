import type { Metadata } from 'next'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getLeads, LEAD_STATUS_FILTERS, LEAD_STATUSES, LEAD_TYPES, leadInterest, leadStatus, leadType } from '@/lib/portal/admin/leads'
import { setLeadStatus } from '@/lib/portal/admin/lead-actions'
import { dateShort, dateTime, dayKey, num, pct } from '@/lib/portal/admin/format'
import { one, pageNum, pick, type SearchParams } from '@/lib/portal/admin/params'
import { parsePeriod, periodLabel, periodParams } from '@/lib/portal/admin/ranges'
import { RangeControl } from '@/components/portal/admin/RangeControl'
import {
  Badge,
  CellLink,
  Empty,
  hrefWith,
  PageHeader,
  Pagination,
  Panel,
  SearchBox,
  Segmented,
  Stat,
  StatGrid,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Toolbar,
  Tr,
} from '@/components/portal/admin/ui'
import { StatusSelect } from '@/components/portal/admin/controls'

export const metadata: Metadata = { title: 'Leads' }

const BASE = '/portal/admin/leads/'
const TYPE_BADGE = { quote: { tone: 'good', label: 'Quote' }, business: { tone: 'gold', label: 'Dealer' }, contact: { tone: 'neutral', label: 'Contact' } } as const

export default async function AdminLeadsPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin('leads')
  const sp = await searchParams
  const type = pick(sp.type, LEAD_TYPES, 'all')
  const status = pick(sp.status, LEAD_STATUS_FILTERS, 'open')
  const q = one(sp.q)
  const page = pageNum(sp.page)
  const today = dayKey(new Date())
  // Month to date, like every other page; the leads still marked New are counted (and linked) over every date.
  const period = parsePeriod(sp, { today })
  const data = await getLeads({ type, status, q, page, period })
  const params = { type: type === 'all' ? undefined : type, status: status === 'open' ? undefined : status, q, ...periodParams(period, data.window) }
  const s = data.summary
  const allNew = s.untouchedElsewhere > 0 && (
    <CellLink href={hrefWith(BASE, {}, { status: 'new', range: 'all' })} className="font-medium">
      Show all {num(s.untouched)}
    </CellLink>
  )
  // Leads matching the same tabs and search on other dates (an open lead from last month, an older one searched for).
  const elsewhere = data.elsewhere > 0 && (
    <>
      {num(data.elsewhere)} more from other dates ·{' '}
      <CellLink href={hrefWith(BASE, { type: params.type, status: params.status, q }, { range: 'all' })} className="font-medium">
        Show all
      </CellLink>
    </>
  )

  return (
    <>
      <PageHeader
        title="Leads"
        description={`${periodLabel(period.key, data.window, today)} · quote requests, dealer inquiries and contact messages from crazyseal.com. Each one is also sent to Zoho CRM when it arrives; the status here is the site's own follow-up flag.`}
        help={{
          what: 'People who filled in a form on our website: to get a price, to work with us as a business, or to ask something. Each one is a lead (someone who might buy).',
          points: [
            'Website leads are also sent to Zoho CRM, where our sales team keeps track of customers.',
            'Quote requests from a contractor’s own page show here too. They go to that contractor, not to Zoho.',
            'Change a lead’s Status as you follow up. It is saved here only: Zoho does not change, and nobody gets an email.',
            '“Open” shows New, Contacted and Qualified leads. Closed and Spam leads are hidden.',
            'The list and the numbers start on Month to date: the leads that came in since the 1st of this month. Pick Today, Year to date (from January 1), or Custom for any dates.',
            '“Never followed up” is the exception: it counts every lead still marked New, whatever the dates. “Show all” lists them.',
            'When leads from other dates match the same tabs and search (an open lead from last month, say), “Showing” says how many, and “Show all” lists them too.',
          ],
        }}
      >
        <StatGrid>
          <Stat
            hero
            label="Never followed up"
            value={num(s.untouched)}
            sub={allNew ? <>{num(s.untouchedElsewhere)} from other dates · {allNew}</> : 'status New · every date'}
            help="All leads still marked New: nobody has changed their status yet. It counts every lead, whatever the dates picked. “Show all” lists them, from every date."
          />
          <Stat label="Came in" value={num(s.total)} help="How many leads came in on the dates picked, of any type or status." />
          <Stat label="Purchase quotes" value={num(s.quotes)} tone="info" help="Leads from the dates picked, of any status, from people who want a price or help choosing what to buy." />
          <Stat
            label="Dealer / partner"
            value={num(s.business)}
            tone="dealers"
            help="Leads from the dates picked, of any status, from businesses that want to work with us, such as dealers and contractors."
          />
          <Stat
            label="Sent to Zoho"
            value={num(s.inZoho)}
            sub={pct(s.total ? s.inZoho / s.total : 0)}
            tone="info"
            help="How many leads from the dates picked reached Zoho CRM, and their share of those leads. Requests from a contractor’s page are never sent, so they lower the %."
          />
          <Stat
            label="Showing"
            value={num(data.total)}
            sub={elsewhere || 'with these filters'}
            tone="info"
            help="How many leads match the tabs, search and dates you picked. When leads from other dates match the same tabs and search, the small line says how many, and “Show all” lists them with every date."
          />
        </StatGrid>
        <Toolbar>
          <Segmented options={LEAD_TYPES.map((t) => ({ ...t, count: data.typeCounts[t.key] }))} value={type} param="type" base={BASE} params={params} />
          <Segmented options={LEAD_STATUS_FILTERS.map((s) => ({ ...s, count: data.statusCounts[s.key] }))} value={status} param="status" base={BASE} params={params} />
          <RangeControl value={period.key} window={data.window} today={today} min={data.firstDay} base={BASE} params={params} />
          <SearchBox base={BASE} params={params} value={q} placeholder="Name, email, phone, RV, business…" />
        </Toolbar>
      </PageHeader>

      <Panel>
        {data.rows.length ? (
          <Table>
            <THead>
              <Th className="hidden @sm:table-cell">Received</Th>
              <Th>Lead</Th>
              <Th
                className="hidden @xl:table-cell"
                help="Quote (blue): wants a price or help to buy. Dealer (gold): a business that wants to work with us. Contact (grey): any other message."
              >
                Type
              </Th>
              <Th className="hidden @3xl:table-cell">Interested in</Th>
              <Th className="hidden @5xl:table-cell">Location</Th>
              <Th className="hidden @6xl:table-cell" help="The page of our website where they filled in the form.">
                From page
              </Th>
              <Th className="hidden @2xl:table-cell" help="“Synced” means this lead is in Zoho CRM, where our sales team keeps track of customers.">
                Zoho
              </Th>
              <Th help="Where you are with this lead. Pick a new status and it saves right away. It changes nothing in Zoho and emails no one.">Status</Th>
            </THead>
            <TBody>
              {data.rows.map((r) => {
                const t = leadType(r)
                return (
                  <Tr key={r.id}>
                    <Td muted title={dateTime(r.created_at)} className="hidden @sm:table-cell">
                      {dateShort(r.created_at)}
                    </Td>
                    <Td className="max-w-[9rem] @md:max-w-[16rem]">
                      <CellLink href={`${BASE}${r.id}/`} className="block truncate">
                        {r.name || r.email || 'Unnamed'}
                      </CellLink>
                      <span className="block truncate text-[11px] text-adm-muted">
                        <span className="@sm:hidden">{dateShort(r.created_at)} · </span>
                        {[r.email, r.phone].filter(Boolean).join(' · ')}
                      </span>
                    </Td>
                    <Td className="hidden @xl:table-cell">
                      <Badge tone={TYPE_BADGE[t].tone}>{TYPE_BADGE[t].label}</Badge>
                    </Td>
                    <Td muted className="hidden max-w-[12rem] truncate @3xl:table-cell @6xl:max-w-[16rem]">
                      {leadInterest(r)}
                    </Td>
                    <Td muted className="hidden max-w-[10rem] truncate @5xl:table-cell">
                      {r.location || '—'}
                    </Td>
                    <Td muted className="hidden max-w-[12rem] truncate @6xl:table-cell">
                      {r.source_page ? `/${r.source_page.replace(/^\//, '')}` : '—'}
                    </Td>
                    <Td className="hidden @2xl:table-cell">{r.zoho_lead_id ? <Badge tone="info">Synced</Badge> : <span className="text-adm-faint">—</span>}</Td>
                    <Td>
                      <StatusSelect value={leadStatus(r)} options={LEAD_STATUSES} action={setLeadStatus.bind(null, r.id)} label={`Status for ${r.name ?? 'lead'}`} />
                    </Td>
                  </Tr>
                )
              })}
            </TBody>
          </Table>
        ) : (
          <Empty>
            No leads match{elsewhere ? ' in these dates' : ''}.{elsewhere && <> {elsewhere}</>}
          </Empty>
        )}
        <Pagination page={page} pages={data.pages} total={data.total} base={BASE} params={params} noun="leads" />
      </Panel>
    </>
  )
}
