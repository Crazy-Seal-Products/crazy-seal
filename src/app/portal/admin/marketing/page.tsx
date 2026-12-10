import type { Metadata } from 'next'
import Link from 'next/link'
import { adminCan, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { adMoney, DAILY_TREND_DAYS, getGoogleReviews, getMarketingReport, getMetaAds } from '@/lib/portal/admin/marketing'
import { comparedWith, datesLabel, parsePeriod, periodLabel, periodParams } from '@/lib/portal/admin/ranges'
import { dateLong, dateShort, dayKey, dayLabel, money0, num, pct, STORE_TZ } from '@/lib/portal/admin/format'
import { RangeControl } from '@/components/portal/admin/RangeControl'
import type { SearchParams } from '@/lib/portal/admin/params'
import {
  Badge,
  delta,
  Empty,
  ExternalButton,
  HelpLabel,
  hrefWith,
  InfoTip,
  KV,
  PageHeader,
  Panel,
  Stat,
  StatGrid,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from '@/components/portal/admin/ui'
import { ColumnChart } from '@/components/portal/admin/charts'
import { SERIES } from '@/components/portal/admin/series'
import { BarList } from '@/components/portal/admin/BarList'

export const metadata: Metadata = { title: 'Marketing performance' }

const BASE = '/portal/admin/marketing/'

function ratio(part: number, whole: number): number | null {
  return whole ? part / whole : null
}

/** "53%", or "under 1%" for a small non-zero share. */
function share(part: number, whole: number): string {
  const r = ratio(part, whole)
  return r && r < 0.01 ? 'under 1%' : pct(r)
}

/** Only same-site paths become links (landing pages come from visitor URLs). */
function sitePath(path: string): string | null {
  return path.startsWith('/') && !path.startsWith('//') ? path : null
}

function Stars({ value }: { value: number }) {
  const n = Math.round(value)
  return (
    <span className="text-adm-gold-text" aria-label={`${value} out of 5 stars`}>
      {'★'.repeat(n)}
      <span className="text-adm-faint">{'★'.repeat(Math.max(0, 5 - n))}</span>
    </span>
  )
}

export default async function AdminMarketingPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin('marketing')
  const sp = await searchParams
  const today = dayKey(new Date())
  const period = parsePeriod(sp, { today })
  const [r, reviews, canWarranties] = await Promise.all([
    getMarketingReport(period),
    getGoogleReviews(),
    adminCan('warranties'),
  ])
  // Leads opens on the same days as these numbers: the dates shown here when they start where visit tracking began
  // (a range moved there, or range=all, which starts there too).
  const leadDates = r.clamped || period.sinceStart ? { range: 'custom', from: r.window.from, to: r.window.to } : periodParams(period, r.window)
  // The list (not the board, which someone may have picked on Leads), with everyone's leads.
  const leadsOf = (type: string) => hrefWith('/portal/admin/leads/', leadDates, { view: 'list', owner: 'all', status: 'all', type: type === 'quote' || type === 'business' ? type : 'contact' })
  const ads = await getMetaAds(r)
  const adsOn = ads.status === 'ok'
  const spend0 = adMoney(ads.status === 'ok' ? ads.account.currency : 'USD', 0)
  const spend2 = adMoney(ads.status === 'ok' ? ads.account.currency : 'USD', 2)
  const t = r.totals
  const c = r.customers
  const w = r.warranty
  // One day (Today, or one day picked with Custom): its charts show the two weeks up to it.
  const daily = r.window.days === 1
  const custom = r.key === 'custom'
  // The range's name for the header. A range that started before visits were counted was moved to start on
  // that day, so the labels beside the numbers name the real dates instead ("Jul 6 – Dec 7", not "year to date").
  const presetLabel = periodLabel(r.key, r.window, today)
  const rangeLabel = r.clamped ? periodLabel('custom', r.window, today) : presetLabel
  // "Thu, Nov 12" and Custom's "Nov 3 – Dec 2" keep their capitals mid-sentence; "today" and "month to date" don't need them.
  const rangeLower = custom || r.clamped || !/^(Today|Month to date|Year to date)$/.test(rangeLabel) ? rangeLabel : rangeLabel.toLowerCase()
  // The comparisons visit tracking covers: the period before, then the same days last year.
  const compared = r.compare.flatMap((x) => (x.totals ? [{ ...x, totals: x.totals }] : []))
  const noLastYear = r.compare.some((x) => x.kind === 'lastYear' && !x.totals)
  const vs = (k: 'visits' | 'leads' | 'leadRate') =>
    compared.map((x) => ({ delta: delta(t[k], x.totals[k]), label: x.brief, full: x.label, dates: datesLabel(x.window.from, x.window.to, today) }))
  const versus = comparedWith(compared, today)
  const tick = (key: string) => (r.bucket === 'day' ? dayLabel(key) : `Wk ${dayLabel(key)}`)
  const per = daily ? `${DAILY_TREND_DAYS} days to ${dayLabel(r.window.to)}` : r.bucket === 'day' ? 'Daily' : 'Weekly'

  return (
    <>
      <PageHeader
        title="Marketing performance"
        help={{
          what: 'How people find our website, and how many of them become leads and sales. Change the dates at the top right.',
          points: [
            'A visit is one trip to our website. It ends after 30 minutes with no activity.',
            'A lead is someone who might buy, from a quote, dealer or contact form. Spam is left out.',
            'The small % arrows compare with the same days before: yesterday for Today, the same days last month for Month to date, the same number of days just before for Custom, and the same days last year. The dates compared are named under the title.',
            '“Custom” shows any dates you like: click the first and last day on the calendar (or type them), then press Apply.',
            r.trackingSince
              ? `We started counting visits on ${dateLong(r.trackingSince)}. A date range that begins earlier is moved to start on that day, and the labels show the real dates.`
              : 'Visit numbers start once our website has counted its first visit.',
          ],
        }}
        description={
          <>
            {daily
              ? `${(!custom && !r.clamped) || /^(Today|Yesterday)$/.test(rangeLabel) ? `${rangeLabel} · ` : ''}${dateLong(`${r.window.from}T12:00:00Z`)}`
              : `${custom ? 'Custom' : presetLabel} · ${dateLong(`${r.window.from}T12:00:00Z`)} – ${dateLong(`${r.window.to}T12:00:00Z`)}`}
            {versus && ` · ${versus}`}
            {noLastYear && <span className="text-adm-faint"> · visit tracking doesn’t reach back to last year yet</span>}
            {r.trackingSince && <span className="text-adm-faint"> · site visit tracking since {dateLong(r.trackingSince)}</span>}
          </>
        }
        actions={
          <RangeControl value={r.key} window={r.window} today={today} min={r.trackingSince ? dayKey(r.trackingSince) : null} base={BASE} params={{}} />
        }
      />

      {/* Eight tiles with Meta connected, so four to a row. */}
      <StatGrid className={adsOn ? 'md:grid-cols-4 xl:grid-cols-4' : undefined}>
        <Stat
          hero
          label="Site visits"
          value={num(t.visits)}
          compare={vs('visits')}
          sub={daily ? rangeLabel : `${num(r.window.days)} days`}
          help="Visits to our website in the dates picked. One person can make many visits."
        />
        <Stat
          label="Visits from paid ads"
          value={num(t.paidVisits)}
          sub={`${pct(ratio(t.paidVisits, t.visits))} of visits`}
          help="Visits from ads we pay for: Meta (Facebook and Instagram), Google, Microsoft and other paid links. Below is their share of all visits."
        />
        <Stat
          label="Leads"
          value={num(t.leads)}
          compare={vs('leads')}
          sub={`${num(t.leadsTracked)} with a tracked visit`}
          help="New leads in the dates picked, from quote, dealer and contact forms. Spam is left out. “With a tracked visit”: we know which website visit sent the form."
        />
        <Stat
          label="Lead rate"
          value={pct(t.leadRate, 2)}
          compare={vs('leadRate')}
          sub="leads per visit"
          help="Leads divided by visits. For example, 2% means 2 leads for every 100 visits."
        />
        {ads.status === 'ok' && (
          <>
            <Stat
              label="Meta ad spend"
              value={spend0(ads.totals.spend)}
              sub={`${pct(ads.totals.ctr, 2)} CTR · ${spend2(ads.totals.cpc)} per click`}
              tone="dealers"
              help="What we spent on Facebook and Instagram ads (Meta) in the dates picked. CTR (click rate) is clicks divided by the times an ad was shown."
            />
            <Stat
              label="Meta cost per lead"
              value={spend2(ads.totals.costPerLead)}
              sub={`${num(ads.totals.siteLeads)} site leads · Meta counts ${num(ads.totals.metaLeads)}`}
              tone="dealers"
              help="Meta ad spend divided by the leads that came from Meta ad visits on our website. Meta also counts leads its own way, so its number can be different."
            />
          </>
        )}
        <Stat
          label="Email subscribers"
          value={num(c.email_subscribed)}
          sub={`+${num(c.new_email_subscribers)} opted in · ${rangeLower}`}
          tone="info"
          help="Shopify customers who agree to get our marketing emails, as of today. “Opted in” counts people who said yes in the dates picked."
        />
        <Stat
          label="Google rating"
          value={reviews ? `${reviews.rating.toFixed(1)} ★` : '—'}
          sub={reviews ? `${num(reviews.count)} reviews` : 'Reviews feed unavailable'}
          tone="info"
          help="Our average star rating on Google, from all our reviews. It doesn’t change with the dates picked."
        />
      </StatGrid>

      <div className="mt-2 grid gap-2 xl:grid-cols-2">
        <Panel
          title="Site visits"
          meta={`${per} · every tracked visit`}
          tone="sales"
          bodyClassName="pt-2"
          help={`${daily ? `Visits per day, for the ${DAILY_TREND_DAYS} days up to the day picked.` : 'Visits per day, or per week when the dates cover more than 3 months.'} Point at a bar to see its leads too.`}
        >
          <ColumnChart
            data={r.series.map((s) => ({ key: s.key, label: tick(s.key), value: s.visits, detail: `${num(s.leads)} lead${s.leads === 1 ? '' : 's'}` }))}
            valueLabel="Visits"
            format="int"
            color={SERIES.revenue}
          />
        </Panel>
        <Panel
          title="Leads"
          meta={`${per} · quote, dealer and contact forms`}
          tone="dealers"
          bodyClassName="pt-2"
          help={`${daily ? `Leads per day, for the ${DAILY_TREND_DAYS} days up to the day picked.` : 'Leads per day, or per week when the dates cover more than 3 months.'} Spam is left out.`}
        >
          <ColumnChart
            data={r.series.map((s) => ({ key: s.key, label: tick(s.key), value: s.leads, detail: `${num(s.visits)} visits` }))}
            valueLabel="Leads"
            format="int"
            color={SERIES.volume}
          />
        </Panel>
      </div>

      <Panel
        title="Channels"
        meta="where each visit came from · leads counted on the visit that sent the form"
        className="mt-2"
        tone="sales"
        help={{
          what: 'Where visits came from, like Google search, Facebook ads or email.',
          points: [
            '“Paid” marks ads we pay for.',
            'A lead counts under the visit that sent the form. Leads we can’t trace to a visit are left out here.',
            'Lead rate: leads divided by visits.',
          ],
        }}
      >
        {r.channels.length ? (
          <Table>
            <THead>
              <Th>Channel</Th>
              <Th align="right">Visits</Th>
              <Th align="right" className="hidden @md:table-cell">Share</Th>
              <Th align="right">Leads</Th>
              <Th align="right" className="hidden @xs:table-cell">
                Lead rate
              </Th>
            </THead>
            <TBody>
              {r.channels.map((ch) => (
                <Tr key={ch.key}>
                  <Td>
                    <span className="font-medium text-adm-ink">{ch.label}</span>
                    {ch.paid && (
                      <span className="ml-1.5">
                        <Badge tone="gold" dot={false}>
                          Paid
                        </Badge>
                      </span>
                    )}
                    <span className="ml-2 hidden text-[11px] text-adm-faint @2xl:inline">{ch.hint}</span>
                  </Td>
                  <Td align="right" className="font-semibold text-adm-ink">
                    {num(ch.visits)}
                  </Td>
                  <Td align="right" muted className="hidden @md:table-cell">
                    {pct(ratio(ch.visits, t.visits))}
                  </Td>
                  <Td align="right">{num(ch.leads)}</Td>
                  <Td align="right" muted className="hidden @xs:table-cell">
                    {ch.visits ? pct(ratio(ch.leads, ch.visits), 2) : '—'}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        ) : (
          <Empty>No tracked visits in this range.</Empty>
        )}
      </Panel>

      {/* With Meta spend the Campaigns table needs the full width; Landing pages then gets its own row. */}
      <div className={adsOn ? 'mt-2 grid gap-2' : 'mt-2 grid items-start gap-2 xl:grid-cols-2'}>
        <Panel
          title="Campaigns"
          help={{
            what: 'Visits from links tagged with a campaign name, mostly ads and emails. Up to 25 campaigns, most visits first.',
            points: adsOn
              ? ['Spend and the ad numbers come from Meta, for our Facebook and Instagram ads.', 'Meta campaigns that spent money but sent no tagged visits are listed too.']
              : ['Facebook and Instagram ads are tagged with a number, not a name. Names and spend show when Meta is connected and working.'],
          }}
          meta={
            ads.status === 'ok' ? (
              <>
                visits with a campaign tag · spend from Meta Ads ({ads.account.name})
                {ads.account.timezone !== STORE_TZ && <> · Meta days in {ads.account.timezone}</>}
              </>
            ) : (
              <>
                visits with a campaign tag · Meta tags campaigns by ID
                <span className="text-adm-faint" title={ads.status === 'error' ? ads.message : undefined}>
                  {ads.status === 'error' ? ' · Meta Ads unavailable' : ' · Meta Ads not connected'}
                </span>
              </>
            )
          }
        >
          {ads.campaigns.length ? (
            <Table>
              <THead>
                <Th>Campaign</Th>
                <Th className={adsOn ? 'hidden @4xl:table-cell' : 'hidden @xl:table-cell'}>Channel</Th>
                {adsOn && (
                  <>
                    <Th align="right">Spend</Th>
                    <Th align="right" className="hidden @2xl:table-cell" help="Impressions: how many times the ad was shown.">
                      Impr.
                    </Th>
                    <Th align="right" className="hidden @2xl:table-cell">Clicks</Th>
                    <Th align="right" className="hidden @3xl:table-cell" help="Click rate: clicks divided by the times the ad was shown.">
                      CTR
                    </Th>
                    <Th align="right" className="hidden @3xl:table-cell" help="Cost per click: spend divided by clicks.">
                      CPC
                    </Th>
                  </>
                )}
                <Th align="right" className={adsOn ? 'hidden @md:table-cell' : undefined}>Visits</Th>
                <Th align="right">Leads</Th>
                {adsOn && (
                  <Th align="right" help="Spend divided by the leads from this campaign’s visits on our website.">
                    Cost / lead
                  </Th>
                )}
                <Th align="right" className={adsOn ? 'hidden @xl:table-cell' : 'hidden @sm:table-cell'} help="Lead rate: leads divided by visits.">
                  Rate
                </Th>
              </THead>
              <TBody>
                {ads.campaigns.map((cp) => {
                  const a = cp.ads
                  const named = cp.name !== cp.campaign
                  return (
                    <Tr key={cp.campaign}>
                      <Td
                        className={adsOn ? 'max-w-[8rem] truncate @md:max-w-[16rem] @3xl:max-w-[22rem]' : 'max-w-[8rem] truncate @md:max-w-[16rem]'}
                        title={`${named ? `${cp.name} · ` : ''}${cp.campaign} · ${cp.src ?? '—'} / ${cp.med ?? '—'}`}
                      >
                        <span className={!named && /^\d{6,}$/.test(cp.campaign) ? 'font-mono text-[11.5px] text-adm-ink' : 'font-medium text-adm-ink'}>{cp.name}</span>
                      </Td>
                      <Td muted className={adsOn ? 'hidden @4xl:table-cell' : 'hidden @xl:table-cell'}>
                        {cp.channelLabel}
                      </Td>
                      {adsOn && (
                        <>
                          <Td align="right" className="font-semibold text-adm-ink">
                            {a ? spend0(a.spend) : '—'}
                          </Td>
                          <Td align="right" muted className="hidden @2xl:table-cell">
                            {a ? num(a.impressions) : '—'}
                          </Td>
                          <Td align="right" muted className="hidden @2xl:table-cell">
                            {a ? num(a.clicks) : '—'}
                          </Td>
                          <Td align="right" muted className="hidden @3xl:table-cell">
                            {a ? pct(a.ctr, 2) : '—'}
                          </Td>
                          <Td align="right" muted className="hidden @3xl:table-cell">
                            {a ? spend2(a.cpc) : '—'}
                          </Td>
                        </>
                      )}
                      <Td align="right" className={adsOn ? 'hidden @md:table-cell' : 'font-semibold text-adm-ink'}>
                        {num(cp.visits)}
                      </Td>
                      <Td align="right">{num(cp.leads)}</Td>
                      {adsOn && (
                        <Td align="right" className="font-semibold text-adm-ink" title={a ? `Meta counts ${num(a.metaLeads)} leads` : undefined}>
                          {a && cp.leads ? spend2(a.spend / cp.leads) : '—'}
                        </Td>
                      )}
                      <Td align="right" muted className={adsOn ? 'hidden @xl:table-cell' : 'hidden @sm:table-cell'}>
                        {cp.visits == null ? '—' : pct(ratio(cp.leads ?? 0, cp.visits), 2)}
                      </Td>
                    </Tr>
                  )
                })}
              </TBody>
            </Table>
          ) : (
            <Empty>No campaign-tagged visits in this range.</Empty>
          )}
        </Panel>

        <Panel
          title="Landing pages"
          meta="first page of each visit"
          help="The first page people saw on each visit, with the leads those visits sent. The 20 most visited pages. Rate is leads divided by visits."
        >
          {r.landing.length ? (
            <Table>
              <THead>
                <Th>Page</Th>
                <Th align="right">Visits</Th>
                <Th align="right">Leads</Th>
                <Th align="right" className="hidden @sm:table-cell">Rate</Th>
              </THead>
              <TBody>
                {r.landing.map((l) => {
                  const href = sitePath(l.path)
                  return (
                    <Tr key={l.path}>
                      <Td className="max-w-[10rem] truncate @md:max-w-[18rem]" title={l.path}>
                        {href ? (
                          <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium text-adm-ink hover:text-adm-blue-bright hover:underline">
                            {l.path}
                          </a>
                        ) : (
                          <span className="font-medium text-adm-ink">{l.path}</span>
                        )}
                      </Td>
                      <Td align="right" className="font-semibold text-adm-ink">
                        {num(l.visits)}
                      </Td>
                      <Td align="right">{num(l.leads)}</Td>
                      <Td align="right" muted className="hidden @sm:table-cell">
                        {pct(ratio(l.leads, l.visits), 2)}
                      </Td>
                    </Tr>
                  )
                })}
              </TBody>
            </Table>
          ) : (
            <Empty>No tracked visits in this range.</Empty>
          )}
        </Panel>
      </div>

      <div className="mt-2 grid items-start gap-2 lg:grid-cols-2 xl:grid-cols-3">
        <Panel
          title="Referring sites"
          meta="other sites and apps that sent visits"
          help="Other websites and apps that sent people to us, including search engines and social media. The top 10."
        >
          <BarList
            rows={r.referrers.map((h) => ({ key: h.host, label: h.host, value: h.visits, meta: `${num(h.leads)} lead${h.leads === 1 ? '' : 's'}` }))}
            format="int"
            limit={10}
          />
        </Panel>
        <Panel title="Devices" help="Visits from phones (mobile), tablets and computers (desktop), with the leads and the lead rate for each.">
          <BarList
            rows={r.devices.map((d) => ({
              key: d.device,
              label: d.device[0].toUpperCase() + d.device.slice(1),
              value: d.visits,
              meta: `${num(d.leads)} lead${d.leads === 1 ? '' : 's'} · ${pct(ratio(d.leads, d.visits), 2)}`,
            }))}
            format="int"
            color={SERIES.volume}
          />
        </Panel>
        <Panel
          title="Lead types"
          meta={rangeLabel}
          className="lg:col-span-2 xl:col-span-1"
          help={{
            what: 'Leads in the dates shown, by type, not counting ones marked Spam. Click one to open Leads on the same dates and type, any status: it also lists any marked Spam, so it can show a few more.',
            points: [
              'Purchase quotes: someone got a price for materials.',
              'Dealer / partner: someone asking about becoming a dealer or partner.',
              'Contact: other messages from our contact forms.',
            ],
          }}
        >
          <BarList rows={r.leadTypes.map((l) => ({ key: l.key, label: l.label, value: l.leads, href: leadsOf(l.key) }))} format="int" color={SERIES.volume} />
        </Panel>
      </div>

      <Panel
        title="Leads that became sales"
        meta="by each person's first visit · their orders on or after the lead, matched by email, any channel"
        className="mt-2"
        tone="dealers"
        help={{
          what: 'Did people who sent a form go on to buy? Each person counts once, by email, under where they first found our website.',
          points: [
            'Bought: people with an order on or after their lead, matched by email. Any order counts, including ones staff made.',
            'Sales: those orders’ totals after refunds, with tax and shipping. Orders after the dates picked count too. Test and cancelled orders are left out.',
            'Close rate: Bought divided by People.',
          ],
        }}
      >
        {r.leadSales.length ? (
          <Table>
            <THead>
              <Th>First came from</Th>
              <Th align="right" className="hidden @xs:table-cell">
                People
              </Th>
              <Th align="right">Bought</Th>
              <Th align="right" className="hidden @md:table-cell">Close rate</Th>
              <Th align="right" className="hidden @md:table-cell">Orders</Th>
              <Th align="right">Sales</Th>
            </THead>
            <TBody>
              {r.leadSales.map((row) => (
                <Tr key={row.key}>
                  <Td className="font-medium text-adm-ink">
                    {row.label}
                    <span className="block text-[11px] font-normal text-adm-muted @xs:hidden">
                      {num(row.people)} {row.people === 1 ? 'person' : 'people'}
                    </span>
                  </Td>
                  <Td align="right" className="hidden @xs:table-cell">
                    {num(row.people)}
                  </Td>
                  <Td align="right">{num(row.buyers)}</Td>
                  <Td align="right" muted className="hidden @md:table-cell">
                    {pct(ratio(row.buyers, row.people), 1)}
                  </Td>
                  <Td align="right" muted className="hidden @md:table-cell">
                    {num(row.orders)}
                  </Td>
                  <Td align="right" className="font-semibold text-adm-ink">
                    {money0(row.revenue)}
                  </Td>
                </Tr>
              ))}
              <Tr className="bg-adm-ink/[0.03] font-semibold text-adm-ink">
                <Td>
                  All leads
                  <span className="block text-[11px] font-normal text-adm-muted @xs:hidden">
                    {num(r.leadSalesTotals.people)} {r.leadSalesTotals.people === 1 ? 'person' : 'people'}
                  </span>
                </Td>
                <Td align="right" className="hidden @xs:table-cell">
                  {num(r.leadSalesTotals.people)}
                </Td>
                <Td align="right">{num(r.leadSalesTotals.buyers)}</Td>
                <Td align="right" className="hidden @md:table-cell">
                  {pct(ratio(r.leadSalesTotals.buyers, r.leadSalesTotals.people), 1)}
                </Td>
                <Td align="right" className="hidden @md:table-cell">
                  {num(r.leadSalesTotals.orders)}
                </Td>
                <Td align="right">{money0(r.leadSalesTotals.revenue)}</Td>
              </Tr>
            </TBody>
          </Table>
        ) : (
          <Empty>No leads in this range.</Empty>
        )}
      </Panel>

      <div className="mt-2 grid items-start gap-2 lg:grid-cols-2">
        <Panel
          title="Online orders by first source"
          meta={`${num(r.orders.tagged)} of ${num(r.orders.online)} online orders tracked`}
          help={{
            what: 'Orders in the dates picked that we can trace to a website visitor, by where that person first found our website.',
            points: [
              'Each bar is those orders’ totals after refunds, with tax and shipping. Test and cancelled orders are left out.',
              'We can only trace orders that carry our visitor tag, added at checkout. The line at the top says how many did.',
            ],
          }}
        >
          {r.orderSources.length ? (
            <BarList rows={r.orderSources.map((o) => ({ key: o.key, label: o.label, value: o.revenue, meta: `${num(o.orders)} order${o.orders === 1 ? '' : 's'}` }))} />
          ) : (
            <>
              <Empty>
                Starts with the next online checkout. Carts now carry the shopper’s site visitor ID, so each new order can be traced to the visit that first
                brought them in.
              </Empty>
              <KV
                rows={[
                  ['Online store orders', `${num(r.orders.online)} · ${money0(r.orders.online_revenue)}`],
                  [
                    <HelpLabel key="all" help="Every order in the dates picked, including draft orders (orders staff make by hand in Shopify).">
                      All orders, incl. draft orders
                    </HelpLabel>,
                    `${num(r.orders.total)} · ${money0(r.orders.revenue)}`,
                  ],
                ]}
                className="border-t border-adm-line"
              />
            </>
          )}
        </Panel>

        <Panel
          title="Discount codes"
          meta={`orders placed with a code · ${rangeLower}`}
          help={{
            what: 'Discount codes used on orders in the dates picked. The 12 used most.',
            points: ['Sales: those orders’ totals after refunds, with tax and shipping.', 'Discount: all money taken off those orders, not only by this code.'],
          }}
        >
          {r.codes.length ? (
            <Table>
              <THead>
                <Th>Code</Th>
                <Th align="right">Orders</Th>
                <Th align="right">Sales</Th>
                <Th align="right" className="hidden @sm:table-cell">Discount</Th>
              </THead>
              <TBody>
                {r.codes.map((code) => (
                  <Tr key={code.code}>
                    <Td className="max-w-[7rem] truncate font-mono text-[11.5px] font-semibold text-adm-ink @xs:max-w-[10rem]" title={code.code}>
                      {code.code}
                    </Td>
                    <Td align="right">{num(code.orders)}</Td>
                    <Td align="right" className="font-semibold text-adm-ink">
                      {money0(code.sales)}
                    </Td>
                    <Td align="right" muted className="hidden @sm:table-cell">
                      {money0(code.discount)}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          ) : (
            <Empty>No discount codes used in this range.</Empty>
          )}
        </Panel>
      </div>

      <div className="mt-2 grid items-start gap-2 lg:grid-cols-2">
        <Panel
          title="Email & SMS list"
          meta="Shopify customers"
          help="Our Shopify customers, and how many agree to get marketing emails or text messages (SMS). The first three rows are totals for today. The “New” rows are for the dates picked."
        >
          <KV
            rows={[
              ['Customers', num(c.total)],
              ['Email subscribers', `${num(c.email_subscribed)} · ${share(c.email_subscribed, c.total)}`],
              ['SMS subscribers', `${num(c.sms_subscribed)} · ${share(c.sms_subscribed, c.total)}`],
              [`New customers · ${rangeLower}`, num(c.new_customers)],
              [`New email opt-ins · ${rangeLower}`, num(c.new_email_subscribers)],
            ]}
          />
        </Panel>

        <Panel
          title="Reviews"
          help="Our rating on Google, and the star ratings customers gave when they registered their warranty."
          actions={
            reviews?.writeUrl ? (
              <>
                <ExternalButton href={reviews.writeUrl}>Google review link</ExternalButton>
                <InfoTip label="Google review link" help="Opens our Google page where people write a review. Share this link with happy customers." />
              </>
            ) : undefined
          }
        >
          <KV
            rows={[
              ['Google', reviews ? <><Stars value={reviews.rating} /> {reviews.rating.toFixed(1)} · {num(reviews.count)} reviews</> : 'Feed unavailable'],
              [
                <HelpLabel key="wr" label="Warranty ratings" help="The average star rating from warranty registrations in the dates picked.">
                  Warranty ratings · {rangeLower}
                </HelpLabel>,
                w.rated ? <><Stars value={w.avg_rating ?? 0} /> {Number(w.avg_rating ?? 0).toFixed(2)} · {num(w.rated)} rated</> : 'None yet',
              ],
              [
                <HelpLabel key="mr" help="Warranty registrations marked OK to use for marketing or on our website. “In range” means in the dates picked. Click to see them all, from every date.">
                  Marketing-ready photo sets
                </HelpLabel>,
                canWarranties ? (
                  <Link href="/portal/admin/warranties/?review=marketing&range=all" className="font-medium text-adm-ink hover:text-adm-blue-bright hover:underline">
                    {num(w.marketing_ready)} in range · {num(r.marketingReadyAll)} total
                  </Link>
                ) : (
                  `${num(w.marketing_ready)} in range · ${num(r.marketingReadyAll)} total`
                ),
              ],
            ]}
          />
          {reviews?.latest.length ? (
            <ul className="divide-y divide-adm-line-soft border-t border-adm-line">
              {reviews.latest.map((rv) => (
                <li key={rv.id} className="px-3 py-2 text-[12.5px]">
                  <div className="flex items-baseline gap-2">
                    <span className="font-medium text-adm-ink">{rv.author}</span>
                    <Stars value={rv.rating} />
                    <span className="ml-auto shrink-0 text-[11px] text-adm-faint">{dateShort(rv.publishedAt)}</span>
                  </div>
                  {rv.text && <p className="mt-0.5 line-clamp-2 text-adm-muted">{rv.text}</p>}
                </li>
              ))}
            </ul>
          ) : null}
        </Panel>
      </div>
    </>
  )
}
