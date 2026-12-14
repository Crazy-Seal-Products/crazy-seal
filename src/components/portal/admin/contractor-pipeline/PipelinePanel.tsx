import { CircleAlert } from 'lucide-react'
import { adminCan, getPortalAdmin } from '@/lib/portal/admin/auth'
import { adminOpensQuote, getContractorPipeline, type AdminPipelineJob, type AdminPipelineLead, type AdminPipelineQuote, type ContractorPipeline } from '@/lib/portal/admin/contractor-pipeline'
import { getRepRoster, repForAdmin } from '@/lib/portal/admin/reps'
import { ago, dateShort, dateTime, money0, num } from '@/lib/portal/admin/format'
import { daysSince, dayCount, earliest, ENDING_SOON_HOURS, idleDays, latest, QUIET_DAYS, QUOTE_STATE_LABEL, REQUEST_OPEN_DAYS, timeLeft, type QuoteState } from '@/lib/contractor/pipeline-shared'
import { INSTALL_STEP_LABEL, PROJECT_STAGE_LABEL, type ProjectStage } from '@/lib/contractor/types'
import { OpenPortalButton, ViewAsItemLink } from '../contractor-portal/OpenPortalButton'
import { Badge, CellLink, Empty, InfoTip, Table, TBody, Td, Th, THead, Tr } from '../ui'
import { BoxSection } from '../PageBox'
import { PanelHeading, PanelStat } from '../PagePanel'

/** Rows each table shows; the rest are a View as away. */
const ROWS = 8

type KindInfo = { label: string; tone: 'gold' | 'info' | 'warn' | 'bad'; help: string }

const NOT_EMAILED: KindInfo = {
  label: 'Not emailed',
  tone: 'bad',
  help: 'A quote request from their Crazy Seal page that never reached them by email (no email on their record, or the send failed). “Send again” under Quote requests, lower on this page, tries again.',
}

/** Where a lead came from. A request reads differently when it wasn't emailed, or nobody on their team can sign in to the portal. */
function kinds(hasPortal: boolean): Record<AdminPipelineLead['kind'], KindInfo> {
  return {
    project: { label: 'Their lead', tone: 'info', help: 'A project in Lead on their pipeline: a request from their page they opened, or one they added.' },
    request: hasPortal
      ? { label: 'Not opened yet', tone: 'warn', help: `A quote request from their Crazy Seal page, emailed to them, that came in since they last opened their portal. It counts for ${REQUEST_OPEN_DAYS} days.` }
      : { label: 'Emailed to them', tone: 'warn', help: `A quote request from their Crazy Seal page. We emailed it to them, but nobody on their team can sign in to the portal yet, so only a phone call tells you what happened. It counts for ${REQUEST_OPEN_DAYS} days.` },
    referral: { label: 'Referred by us', tone: 'gold', help: 'A lead our team handed to them (Referred to contractor, on the lead). It shows here, not in their portal.' },
  }
}

const QUOTE_TONE: Record<QuoteState, 'good' | 'warn' | 'neutral'> = { ready: 'good', checkout: 'warn', expired: 'neutral' }

const JOB_STAGES: readonly ProjectStage[] = ['won', 'ordered', 'in_progress', 'complete']

/** The pipeline's two parts on a contractor's record: its numbers for the right-hand panel, and its tab in the page's box. */
export interface PipelineParts {
  /** Open leads, open quotes and jobs priced without a quote: the tab's count. */
  open: number
  /** PanelHeading + PanelStats for the page's PagePanel. */
  panel: React.ReactNode
  /** BoxSections for the page's Pipeline tab. */
  content: React.ReactNode
}

/**
 * A contractor's pipeline on their admin record: their open leads (theirs and
 * the ones we referred), their open Crazy Seal quotes with value and expiry,
 * their jobs by stage, when their team last did anything, and warnings when
 * things have gone quiet. Staff see it without View as; each item opens in
 * the admin when this login may open it there, else in their portal through
 * View as (when this login has it). Loads its own data, so the page only has
 * to place the two parts.
 */
export async function getPipelineParts({
  contractorId,
  name,
  lastOrderAt,
  done,
}: {
  contractorId: string
  name: string
  lastOrderAt: string | null
  /** The dates picked on the page: the finished jobs listed are the ones completed in them. */
  done?: { from: string; to: string; label: string }
}): Promise<PipelineParts> {
  const [pipeline, admin, canQuotes, canLeads, canViewAs, roster] = await Promise.all([
    // A failed read shows a note in the panel instead of taking the contractor's whole page down.
    getContractorPipeline(contractorId, undefined, done ? { from: done.from, to: done.to } : undefined).catch((err: unknown): ContractorPipeline | null => {
      console.error('[contractor-pipeline] record panel', err)
      return null
    }),
    getPortalAdmin(),
    adminCan('quotes'),
    adminCan('leads'),
    adminCan('view_as'),
    getRepRoster(),
  ])
  if (!pipeline) {
    return {
      open: 0,
      panel: null,
      content: (
        <BoxSection title="Pipeline" help={`What ${name} has going on: their open leads, quotes and jobs.`}>
          <Empty>Their leads and quotes couldn’t load just now. Reload the page in a minute.</Empty>
        </BoxSection>
      ),
    }
  }
  const now = new Date().getTime()
  const { leads, quotes, quoted, jobs, lastActivity, hasPortal } = pipeline
  const KIND = kinds(hasPortal)
  const kindOf = (l: AdminPipelineLead): KindInfo => (l.kind === 'request' && l.emailed === false ? NOT_EMAILED : KIND[l.kind])
  const myRepId = admin ? (repForAdmin(admin, roster)?.id ?? null) : null
  // A Sales rep opens in the admin only their own quotes (and the website's unclaimed ones), as on the Quotes page.
  const opensQuote = (q: AdminPipelineQuote) => (admin ? adminOpensQuote({ role: admin.role, canQuotes, repId: myRepId }, q) : false)

  const openJobs = jobs.filter((j) => j.stage !== 'complete')
  const quoteValue = quotes.reduce((s, q) => s + q.total, 0)
  const activityAt = latest(lastActivity?.at, lastOrderAt)
  const open = leads.length + quotes.length + quoted.length
  const oldestOpen = earliest(...leads.map((l) => l.createdAt), ...quotes.map((q) => q.createdAt), ...quoted.map((j) => j.createdAt))
  const idle = idleDays({ open, lastActivityAt: activityAt, oldestOpenAt: oldestOpen }, now)

  const warnings: string[] = []
  if (idle !== null && idle >= QUIET_DAYS) {
    warnings.push(
      `No activity from their team in ${dayCount(idle)}, with ${[leads.length && `${num(leads.length)} open lead${leads.length === 1 ? '' : 's'}`, quotes.length && `${num(quotes.length)} open quote${quotes.length === 1 ? '' : 's'}`, quoted.length && `${num(quoted.length)} job${quoted.length === 1 ? '' : 's'} priced without a quote`].filter(Boolean).join(' and ')}.`,
    )
  }
  const coldLeads = leads.filter((l) => (daysSince(l.touchedAt, now) ?? 0) >= QUIET_DAYS)
  if (coldLeads.length) warnings.push(`${num(coldLeads.length)} lead${coldLeads.length === 1 ? ' hasn’t' : 's haven’t'} changed in ${QUIET_DAYS} days or more.`)
  const notEmailed = leads.filter((l) => l.kind === 'request' && l.emailed === false)
  if (notEmailed.length) {
    warnings.push(
      `${num(notEmailed.length)} quote request${notEmailed.length === 1 ? '' : 's'} from their page never reached them by email. Use Send again under Quote requests, or call them.`,
    )
  }
  const unopened = leads.filter((l) => l.kind === 'request' && l.emailed !== false)
  if (unopened.length) {
    const n = `${num(unopened.length)} quote request${unopened.length === 1 ? '' : 's'} from their page`
    warnings.push(
      hasPortal
        ? `${n} ${unopened.length === 1 ? 'is' : 'are'} waiting for them to open their portal.`
        : `${n} ${unopened.length === 1 ? 'was' : 'were'} emailed to them. Nobody on their team can sign in to the portal yet, so call them to follow up.`,
    )
  }
  const expired = quotes.filter((q) => q.state === 'expired')
  if (expired.length) warnings.push(`${num(expired.length)} quote${expired.length === 1 ? '’s price has' : 's’ prices have'} run out. They need refreshing before they can be ordered.`)
  const ending = quotes.filter((q) => q.state !== 'expired' && Date.parse(q.expiresAt) - now < ENDING_SOON_HOURS * 3_600_000)
  if (ending.length) warnings.push(`${num(ending.length)} quote${ending.length === 1 ? '’s price runs' : 's’ prices run'} out within a day.`)
  const stuckWon = jobs.filter((j) => j.stage === 'won' && (daysSince(j.updatedAt, now) ?? 0) >= QUIET_DAYS)
  if (stuckWon.length) warnings.push(`${num(stuckWon.length)} won job${stuckWon.length === 1 ? ' hasn’t' : 's haven’t'} moved in ${QUIET_DAYS} days or more (materials not ordered yet?).`)

  const stageCounts = JOB_STAGES.map((stage) => {
    const items = jobs.filter((j) => j.stage === stage)
    return { stage, count: items.length, value: items.reduce((s, j) => s + j.value, 0) }
  })

  const viewAsButton = canViewAs ? (
    <span className="flex items-center gap-0.5">
      <OpenPortalButton contractorId={contractorId} name={name} next="/portal/pipeline/" label="Their Leads & quotes" className="h-7 px-2 text-[11.5px]" />
      <InfoTip
        label="Their Leads & quotes"
        help="Opens their portal’s Leads & quotes page in a new tab, as their owner (View as), so you can see exactly what they see and help them. Each view is logged with your name."
      />
    </span>
  ) : null

  const panel = (
    <>
      <PanelHeading
        help={{
          what: `What ${name} has going on: their open leads, their Crazy Seal quotes that aren’t ordered yet, and their jobs. The Pipeline tab lists them.`,
          points: [`A warning shows on the Pipeline tab when nothing has happened for ${QUIET_DAYS} days or more, so you know who to call.`],
        }}
        label="Pipeline"
      >
        Pipeline
      </PanelHeading>
      <PanelStat
        label="Open leads"
        value={num(leads.length)}
        sub={leads.length ? breakdown(leads) : 'none'}
        help="Leads nobody has priced yet: projects in Lead on their pipeline, quote requests from their page they haven’t opened, and leads our team referred to them that are still open."
      />
      <PanelStat
        label="Open quotes"
        value={money0(quoteValue)}
        sub={quotes.length ? `${num(quotes.length)} quote${quotes.length === 1 ? '' : 's'}${expired.length ? ` · ${num(expired.length)} expired` : ''}` : 'none'}
        help="Their Crazy Seal quotes that aren’t ordered yet, added up: what they’d pay us for the materials. An expired one needs its price refreshed before it can be ordered."
      />
      <PanelStat
        label="Jobs underway"
        value={num(openJobs.length)}
        sub={openJobs.length ? `${money0(openJobs.reduce((s, j) => s + j.value, 0))} in jobs` : 'none'}
        help="Jobs they’ve won that aren’t finished: waiting for materials, materials ordered, or installing. The amount is the job’s price to their customer, as they typed it."
      />
      <PanelStat
        label="Last activity"
        value={activityAt ? ago(activityAt, now) : 'None yet'}
        sub={lastActivity && lastActivity.at === activityAt ? activityLine(lastActivity) : activityAt ? `Order on ${dateShort(activityAt)}` : 'nothing in their portal'}
        help="The last time someone on their team did something in their portal (added or moved a job, saved or ordered a quote, and so on), or placed an order with us, whichever is later. Crazy Seal staff working in View as don’t count."
      />
    </>
  )

  const content = (
    <>
      {warnings.length > 0 && (
        <ul className="space-y-1 border-b border-adm-line bg-amber-400/[0.06] px-4 py-2.5 text-[12.5px] text-adm-ink @lg:px-6">
          {warnings.map((w) => (
            <li key={w} className="flex items-start gap-1.5">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-adm-warn" />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      )}

      <Sub title="Open leads" help="Oldest waiting first. “Waiting” is how long since anything changed on it." actions={viewAsButton}>
        {leads.length ? (
          <Table>
            <THead>
              <Th>Lead</Th>
              <Th className="hidden @md:table-cell" help={{ what: 'Where the lead came from.', points: [...Object.values(KIND), NOT_EMAILED].map((k) => `“${k.label}”: ${k.help}`) }}>
                Kind
              </Th>
              <Th className="hidden @2xl:table-cell">About</Th>
              <Th className="hidden @lg:table-cell">Came in</Th>
              <Th>Waiting</Th>
            </THead>
            <TBody>
              {leads.slice(0, ROWS).map((l) => (
                <Tr key={`${l.kind}:${l.id}`}>
                  <Td className="max-w-[13rem] @md:max-w-[14rem]">
                    <LeadName lead={l} contractorId={contractorId} canLeads={canLeads} canViewAs={canViewAs} />
                    {(l.contact || l.assigneeName) && <span className="block truncate text-[11px] text-adm-muted">{l.contact || `Assigned to ${l.assigneeName}`}</span>}
                    {/* Narrow panels hide the Kind column: its badge goes under the name. */}
                    <span className="mt-0.5 block @md:hidden">
                      <Badge tone={kindOf(l).tone} dot={false}>
                        {kindOf(l).label}
                      </Badge>
                    </span>
                  </Td>
                  <Td className="hidden @md:table-cell">
                    <Badge tone={kindOf(l).tone} dot={false}>
                      {kindOf(l).label}
                    </Badge>
                  </Td>
                  <Td muted className="hidden max-w-[16rem] truncate @2xl:table-cell">
                    {l.detail || '—'}
                  </Td>
                  <Td muted className="hidden @lg:table-cell" title={l.createdAt}>
                    {dateShort(l.createdAt)}
                  </Td>
                  <Td className={(daysSince(l.touchedAt, now) ?? 0) >= QUIET_DAYS ? 'font-semibold text-adm-warn' : 'text-adm-muted'} title={l.touchedAt}>
                    {dayCount(daysSince(l.touchedAt, now) ?? 0)}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        ) : (
          <Empty>No open leads.</Empty>
        )}
        <More shown={Math.min(leads.length, ROWS)} total={leads.length} rest="The rest are under Leads (search their name), and their own leads on their Leads & quotes page." />
        {!pipeline.referralsReady && (
          <p className="border-t border-adm-line-soft px-4 py-2 text-[11.5px] text-adm-faint @lg:px-6">Leads our team referred to them will show here once the lead owners update is applied.</p>
        )}
      </Sub>

      <Sub title="Open quotes" help="Their Crazy Seal quotes that aren’t ordered yet, soonest to run out first. The total is what they’d pay us for the materials.">
        {quotes.length ? (
          <Table>
            <THead>
              <Th>Quote</Th>
              <Th
                help={{
                  what: 'Where the quote stands.',
                  points: [
                    '“Ready to order”: we’re holding the price, so they can order now.',
                    '“At checkout”: they opened checkout but haven’t paid.',
                    '“Price expired”: the held price ran out. They (or you, in View as) refresh it to order.',
                  ],
                }}
              >
                Status
              </Th>
              <Th className="hidden @2xl:table-cell">Roof</Th>
              <Th align="right">Total</Th>
              <Th className="hidden @md:table-cell" help="How long we hold the price. After that it has to be priced again at today’s prices.">
                Price held
              </Th>
            </THead>
            <TBody>
              {quotes.slice(0, ROWS).map((q) => (
                <Tr key={q.id}>
                  <Td className="max-w-[12rem]">
                    {opensQuote(q) ? (
                      <CellLink href={`/portal/admin/quotes/${q.id}/`}>{q.number}</CellLink>
                    ) : canViewAs ? (
                      <ViewAsItemLink contractorId={contractorId} path={`/portal/quotes/${q.id}/`} title={`Open ${q.number} in ${name}’s portal (View as)`}>
                        {q.number}
                      </ViewAsItemLink>
                    ) : (
                      <span className="font-semibold text-adm-ink">{q.number}</span>
                    )}
                    <span className="block truncate text-[11px] text-adm-muted">
                      {[q.projectName, q.byStaff ? 'made by our team' : null].filter(Boolean).join(' · ') || `Made ${dateShort(q.createdAt)}`}
                    </span>
                  </Td>
                  <Td>
                    <Badge tone={QUOTE_TONE[q.state]}>{QUOTE_STATE_LABEL[q.state]}</Badge>
                  </Td>
                  <Td muted className="hidden max-w-[18rem] truncate @2xl:table-cell" title={q.roof}>
                    {q.roof}
                  </Td>
                  <Td align="right" className="font-semibold text-adm-ink">
                    {money0(q.total)}
                  </Td>
                  <Td className="hidden @md:table-cell" title={dateTime(q.expiresAt)}>
                    {q.state === 'expired' ? (
                      <span className="text-adm-muted">ran out {ago(q.expiresAt, now)}</span>
                    ) : (
                      <span className={Date.parse(q.expiresAt) - now < ENDING_SOON_HOURS * 3_600_000 ? 'font-semibold text-adm-warn' : 'text-adm-muted'}>{timeLeft(q.expiresAt, now)}</span>
                    )}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        ) : (
          <Empty>No open quotes.</Empty>
        )}
        <More shown={Math.min(quotes.length, ROWS)} total={quotes.length} />
      </Sub>

      <Sub
        title="Jobs by stage"
        help={`Their jobs from Won to Complete, with the job’s price to their customer. Complete ones are those finished ${done ? `in the dates picked at the top (${done.label})` : `in the last ${pipeline.recentDays} days`}. Jobs open in their portal through View as.`}
      >
        <div className="grid grid-cols-2 gap-2 border-b border-adm-line-soft px-4 pb-3 @xl:grid-cols-4 @lg:px-6">
          {stageCounts.map((s) => (
            <div key={s.stage} className="rounded-md bg-adm-ink/[0.03] px-3 py-2">
              <p className="text-[11px] font-medium text-adm-muted">{s.stage === 'complete' ? `Complete · ${done ? done.label : `${pipeline.recentDays} days`}` : PROJECT_STAGE_LABEL[s.stage]}</p>
              <p className="text-[15px] font-semibold tabular-nums text-adm-ink">
                {num(s.count)}
                {s.value ? <span className="ml-1.5 text-[11.5px] font-normal text-adm-muted">{money0(s.value)}</span> : null}
              </p>
            </div>
          ))}
        </div>
        {jobs.length + quoted.length ? (
          <Table>
            <THead>
              <Th>Job</Th>
              <Th>Stage</Th>
              <Th align="right" className="hidden @md:table-cell">
                Value
              </Th>
              <Th className="hidden @lg:table-cell" help="How long since anything on the job changed.">
                Last change
              </Th>
              <Th className="hidden @3xl:table-cell">Owner</Th>
            </THead>
            <TBody>
              {[...quoted, ...jobs.filter((j) => j.stage !== 'complete'), ...jobs.filter((j) => j.stage === 'complete')].slice(0, ROWS).map((j) => (
                <Tr key={j.id}>
                  <Td className="max-w-[14rem]">
                    <JobName job={j} contractorId={contractorId} canViewAs={canViewAs} name={name} />
                    {j.customerName && <span className="block truncate text-[11px] text-adm-muted">{j.customerName}</span>}
                  </Td>
                  <Td>
                    <Badge tone={j.stage === 'complete' ? 'good' : j.stage === 'won' ? 'gold' : 'info'} dot={false}>
                      {j.stage === 'quoted' ? 'Quoted, no open quote' : PROJECT_STAGE_LABEL[j.stage]}
                    </Badge>
                    {j.stage === 'in_progress' && j.installStep && <span className="ml-1.5 text-[11px] text-adm-muted">{INSTALL_STEP_LABEL[j.installStep]}</span>}
                  </Td>
                  <Td align="right" className="hidden font-semibold text-adm-ink @md:table-cell">
                    {j.value ? money0(j.value) : '—'}
                  </Td>
                  <Td
                    className={twQuiet(j, now) ? 'hidden font-semibold text-adm-warn @lg:table-cell' : 'hidden text-adm-muted @lg:table-cell'}
                    title={j.updatedAt}
                  >
                    {ago(j.updatedAt, now)}
                  </Td>
                  <Td muted className="hidden @3xl:table-cell">
                    {j.assigneeName ?? '—'}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        ) : (
          <Empty>No jobs yet.</Empty>
        )}
        <More shown={Math.min(jobs.length + quoted.length, ROWS)} total={jobs.length + quoted.length} />
      </Sub>
    </>
  )

  return { open, panel, content }
}

/** "Rob Vance opened checkout for Q-1044", or "Rob Vance: …" when the summary doesn't already say who. */
function activityLine(a: { who: string; summary: string }): string {
  return a.summary.startsWith(a.who) ? a.summary : `${a.who}: ${a.summary}`
}

function twQuiet(j: AdminPipelineJob, now: number): boolean {
  return j.stage !== 'complete' && (daysSince(j.updatedAt, now) ?? 0) >= QUIET_DAYS
}

/** "2 theirs · 1 referred · 1 not opened". */
function breakdown(leads: AdminPipelineLead[]): string {
  const n = (k: AdminPipelineLead['kind']) => leads.filter((l) => l.kind === k).length
  return [n('project') && `${num(n('project'))} theirs`, n('referral') && `${num(n('referral'))} referred`, n('request') && `${num(n('request'))} not opened`].filter(Boolean).join(' · ')
}

/** One part of the Pipeline tab: a titled section with its table running edge to edge. */
function Sub({ title, help, actions, children }: { title: string; help: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <BoxSection title={title} help={help} actions={actions} flush>
      {children}
    </BoxSection>
  )
}

function More({ shown, total, rest = 'Their Leads & quotes page has the rest.' }: { shown: number; total: number; rest?: string }) {
  if (total <= shown) return null
  return (
    <p className="border-t border-adm-line-soft px-4 py-2 text-[11.5px] text-adm-muted @lg:px-6">
      Showing {shown} of {num(total)}. {rest}
    </p>
  )
}

function LeadName({ lead, contractorId, canLeads, canViewAs }: { lead: AdminPipelineLead; contractorId: string; canLeads: boolean; canViewAs: boolean }) {
  if (lead.kind !== 'project') {
    return canLeads ? (
      <CellLink href={`/portal/admin/leads/${lead.id}/`} className="block truncate">
        {lead.name}
      </CellLink>
    ) : (
      <span className="block truncate font-semibold text-adm-ink">{lead.name}</span>
    )
  }
  return canViewAs ? (
    <ViewAsItemLink contractorId={contractorId} path={`/portal/projects/${lead.id}/`} title={`Open ${lead.name} in their portal (View as)`}>
      {lead.name}
    </ViewAsItemLink>
  ) : (
    <span className="block truncate font-semibold text-adm-ink">{lead.name}</span>
  )
}

function JobName({ job, contractorId, canViewAs, name }: { job: AdminPipelineJob; contractorId: string; canViewAs: boolean; name: string }) {
  return canViewAs ? (
    <ViewAsItemLink contractorId={contractorId} path={`/portal/projects/${job.id}/`} title={`Open ${job.name} in ${name}’s portal (View as)`}>
      {job.name}
    </ViewAsItemLink>
  ) : (
    <span className="block truncate font-semibold text-adm-ink">{job.name}</span>
  )
}
