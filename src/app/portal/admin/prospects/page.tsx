import type { Metadata } from 'next'
import Link from 'next/link'
import { Ban, Columns3, ListChecks, NotebookPen, Radar, Rows3, UserRound, Users } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { dateTime, dayKey, num } from '@/lib/portal/admin/format'
import { one, pageNum, pick, type SearchParams } from '@/lib/portal/admin/params'
import { parsePeriod, periodLabel, periodParams, windowFor } from '@/lib/portal/admin/ranges'
import { getProspectBoard, getProspectList, getProspectSummary, getResearchLog, type ProspectRow } from '@/lib/prospects/data'
import { STATE_NAMES } from '@/lib/prospects/parse'
import {
  BOARD_STAGES,
  FIT_TIERS,
  PAGE_SIZE,
  PROSPECT_STAGES,
  SIZES,
  VERDICTS,
  isClosedStage,
  notFitLabel,
  prospectHref,
  stageLabel,
  verdictLabel,
  type ProspectStage,
} from '@/lib/prospects/stages'
import { RangeControl } from '@/components/portal/admin/RangeControl'
import { CellLink, Empty, hrefWith, InfoTip, PageHeader, Pagination, SearchBox, Segmented, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'
import { BoxSection, PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelBreakdown, PanelGrid, PanelHeading, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'
import { ParamSelect } from '@/components/portal/admin/leads/LeadViewControls'
import { LeadToaster } from '@/components/portal/admin/leads/LeadToaster'
import { FindingLine, FitBadge, LastChecked, ReasonChips, StagePill, placeText } from '@/components/portal/admin/prospects/bits'
import { ProspectBoard } from '@/components/portal/admin/prospects/ProspectBoard'
import { ResearchNext } from '@/components/portal/admin/prospects/ResearchNext'

export const metadata: Metadata = { title: 'Prospects' }

const BASE = '/portal/admin/prospects/'
/**
 * A select filter with its "?": never wider than the toolbar. On a narrow phone the select gives way
 * (its words are cut short) so the "?" after it stays in view.
 */
const FILTER = 'inline-flex min-w-0 max-w-full items-center gap-0.5'
const SELECT = 'min-w-0 [&>select]:min-w-0'

const TABS = [
  { key: 'queue', label: 'To research' },
  { key: 'board', label: 'Board' },
  { key: 'all', label: 'All companies' },
  { key: 'log', label: 'Research log' },
] as const
type Tab = (typeof TABS)[number]['key']

const FITS = [{ key: '', label: 'Any fit' }, ...FIT_TIERS.map((f) => ({ key: f.key, label: f.label }))] as const
const CHECKED_FILTERS = [
  { key: '', label: 'Checked or not' },
  { key: 'never', label: 'Never checked' },
  { key: 'checked', label: 'Checked' },
  { key: 'stale', label: 'Checked over a year ago' },
  { key: 'again', label: 'Check again due' },
] as const
const SORTS = [
  { key: 'fit', label: 'Best fit first' },
  { key: 'checked', label: 'Last checked' },
  { key: 'size', label: 'Most staff' },
  { key: 'name', label: 'Name A–Z' },
] as const
const STAGE_FILTERS = [{ key: '', label: 'Any stage' }, ...PROSPECT_STAGES.map((s) => ({ key: s.key, label: s.label }))]
const VERDICT_FILTERS = [{ key: '', label: 'Every verdict' }, ...VERDICTS.map((v) => ({ key: v.key, label: v.label }))]

const PAGE_HELP = {
  what: 'Roofing companies we found ourselves (not people who came to us: those are Leads, under Sales). We check each one to find the commercial flat-roof contractors who could use Crazy Seal, then reach out.',
  points: [
    'The list came from the owner: about 63,000 roofing companies across the US, with the people who work there (owners, managers, estimators), their emails and LinkedIn.',
    'Each company has a fit guess (Strong, Possible, Unlikely) worked out from what the list says: words like “commercial” or “TPO” in its name, how many staff, their job titles. It is only a guess to decide what to check first. Your research is what counts.',
    'To research: the companies nobody has checked yet, best guess first. Press Research next to open the best one; it is held for you for 20 minutes so nobody else checks it at the same time.',
    'On a company, open its website, Google Maps and LinkedIn, then save what you found and your verdict. That writes a line in its research log with the date, time and your name, and moves it: Good fit, Researching (need more info) or Not a fit.',
    'Board: every company someone has checked, by stage. Drag a card (or use its menu) to move it on: Reached out when you contact them, Talking when they answer, Won when they join.',
    'All companies: search and filter the whole list. Research log: every check on the dates picked at the top.',
    'The contacts are real people’s names and emails. Use them only to reach out about Crazy Seal, and turn on Do not contact for anyone who asks.',
  ],
}

export default async function ProspectsPage({ searchParams }: { searchParams: SearchParams }) {
  const admin = await requirePortalAdmin('prospects')
  const sp = await searchParams
  const tab = pick(sp.tab, TABS, 'queue') as Tab
  const today = dayKey(new Date())
  const period = parsePeriod(sp, { today })
  const window = windowFor(period, { today })
  const summary = await getProspectSummary(window)

  const fit = pick(sp.fit, FITS, '')
  const state = (one(sp.state) ?? '').toUpperCase()
  const stateOk = summary.stateList.includes(state) ? state : ''
  const size = pick(sp.size, SIZES, '')
  const people = one(sp.people) === 'decision' ? 'decision' : ''
  const checked = pick(sp.checked, CHECKED_FILTERS, '')
  const stage = pick(sp.stage, STAGE_FILTERS, '') as ProspectStage | ''
  const sort = pick(sp.sort, SORTS, 'fit')
  const verdict = pick(sp.verdict, VERDICT_FILTERS, '')
  const q = one(sp.q)
  const page = pageNum(sp.page)
  const datesLabel = periodLabel(period.key, window, today)
  const now = new Date().getTime()

  const params: Record<string, string | undefined> = {
    tab: tab === 'queue' ? undefined : tab,
    fit: fit || undefined,
    state: stateOk || undefined,
    size: tab === 'queue' || tab === 'all' ? size || undefined : undefined,
    people: tab === 'queue' ? people || undefined : undefined,
    checked: tab === 'all' ? checked || undefined : undefined,
    stage: tab === 'all' ? stage || undefined : undefined,
    sort: tab === 'all' && sort !== 'fit' ? sort : undefined,
    verdict: tab === 'log' ? verdict || undefined : undefined,
    q: tab === 'log' ? undefined : q,
    ...periodParams(period, window),
  }
  const link = (patch: Record<string, string | undefined>) => hrefWith(BASE, params, { page: undefined, ...patch })
  const tabLink = (key: Tab) => hrefWith(BASE, { ...periodParams(period, window), fit: params.fit, state: params.state, q: key === 'log' ? undefined : q }, { tab: key === 'queue' ? undefined : key })

  const header = (
    <PageHeader
      title="Prospects"
      help={PAGE_HELP}
      actions={
        summary.ready ? (
          <>
            <RangeControl
              value={period.key}
              window={window}
              today={today}
              min={summary.firstDay ?? today}
              base={BASE}
              params={params}
              help={{
                what: 'Pick which days the research numbers, the Research log and the Board’s closed columns cover.',
                points: [
                  'Today: today so far. Month to date: from the 1st of this month. Year to date: from January 1. Custom: any dates.',
                  'The research queue, the open stages on the Board and the “To do” numbers always count every date: they are work still to do.',
                  'Won and Not a fit on the Board show the companies moved there on these dates.',
                ],
              }}
            />
            <span className="inline-flex items-center gap-0.5">
              <ResearchNext filters={{ state: stateOk, fit, size: tab === 'queue' ? size : '', people: tab === 'queue' ? people : '' }} />
              <InfoTip
                label="Research next"
                help={{
                  what: 'Opens the best company nobody has checked yet, and holds it for you so nobody else checks it at the same time.',
                  points: [
                    'It follows the Fit, State and Size filters and “Has an owner contact” on To research (not the search box).',
                    'It skips companies marked Do not contact and ones that are already Crazy Seal contractors.',
                    'The hold lasts 20 minutes and renews while you have the company open.',
                  ],
                }}
              />
            </span>
          </>
        ) : undefined
      }
    />
  )

  if (!summary.ready) {
    return (
      <>
        {header}
        <p className="rounded-md bg-amber-400/10 px-3 py-2 text-[12.5px] text-adm-warn ring-1 ring-inset ring-amber-400/30">
          The prospect list isn’t set up yet. It needs the database update for prospects (069) and the list loaded with scripts/import-prospects.mjs.
        </p>
      </>
    )
  }

  const stages = summary.stages
  const notChecked = stages.new ?? 0
  const onBoard = BOARD_STAGES.filter((s) => !isClosedStage(s)).reduce((n, s) => n + (stages[s] ?? 0), 0)

  const list = tab === 'queue' || tab === 'all'
    ? await getProspectList({
        tab,
        stage: tab === 'all' ? stage : '',
        fit: fit as 'strong' | 'possible' | 'unlikely' | '',
        state: stateOk,
        size: size ? Number(size) : null,
        people: tab === 'queue' ? (people as 'decision' | '') : '',
        checked: tab === 'all' ? (checked as 'never' | 'checked' | 'stale' | 'again' | '') : '',
        q,
        sort: tab === 'all' ? sort : 'fit',
        page,
      })
    : null
  const board = tab === 'board' ? await getProspectBoard({ window, fit, state: stateOk, q }) : null
  const log = tab === 'log' ? await getResearchLog({ window, verdict, page }) : null

  const stateOptions = [{ key: '', label: 'Every state' }, ...summary.stateList.map((s) => ({ key: s, label: `${s} · ${STATE_NAMES[s] ?? s}` }))]
  const stateSelect = (
    <span className={FILTER}>
      <ParamSelect label="State" className={SELECT} value={stateOk} options={stateOptions} hrefs={Object.fromEntries(stateOptions.map((o) => [o.key, link({ state: o.key || undefined })]))} />
      <InfoTip
        label="State"
        help="Show only companies in one state. When the list had no address, the state was worked out from the map pin or the phone’s area code, and shows with a “?” after it."
      />
    </span>
  )
  const fitSegments = (
    <span className="inline-flex items-center gap-0.5">
      <Segmented
        // The counts are for the whole queue, so they only show while no other filter narrows it.
        options={FITS.map((f) => ({ key: f.key, label: f.label, count: tab === 'queue' && f.key && !stateOk && !size && !people && !q ? (summary.fits[f.key as 'strong'] ?? 0) : undefined }))}
        value={fit}
        param="fit"
        base={BASE}
        params={params}
      />
      <InfoTip
        label="Fit"
        help={{
          what: 'The fit guess: how likely the company is a commercial flat-roof contractor, from what the list says about it.',
          points: [
            'Strong: words like commercial, industrial, TPO, EPDM, flat roof or coatings in its name, or a bigger crew with estimators and project managers.',
            'Possible: some signs. Unlikely: none, or it looks homes-only or another trade.',
            'It’s only a guess for what to check first. Open a company to see the reasons behind its guess.',
          ],
        }}
      />
    </span>
  )

  const tabsCount: Record<Tab, number> = { queue: summary.queue, board: onBoard, all: summary.total, log: summary.checked }

  return (
    <>
      <LeadToaster />
      {header}

      <PagePanel
        title="Prospects"
        help={{
          what: 'What’s left to check and contact, and the research done on the dates picked.',
          points: [
            '“To do · every date” counts the work still waiting, whatever dates are picked.',
            'The numbers under the dates count research saved on the dates picked at the top.',
            'Tap a number to see those companies.',
          ],
        }}
      >
        <PanelHeading help="These count every company, whatever the dates picked: the work still waiting.">To do · every date</PanelHeading>
        <PanelStat
          hero
          label="Strong, not checked"
          value={num(summary.strongNew)}
          sub={`of ${num(notChecked)} not checked yet`}
          href={hrefWith(BASE, periodParams(period, window), { fit: 'strong' })}
          active={tab === 'queue' && fit === 'strong' && !stateOk}
          help="Companies with a Strong fit guess that nobody has checked yet (not marked do not contact, not already a Crazy Seal contractor). Start here."
        />
        <PanelGrid>
          <PanelStat
            compact
            label="To contact"
            value={num(stages.good_fit ?? 0)}
            sub="stage Good fit"
            href={hrefWith(BASE, periodParams(period, window), { tab: 'all', stage: 'good_fit' })}
            help="Companies research says are a good fit that nobody has reached out to yet. Contact them, then move them to Reached out."
          />
          <PanelStat
            compact
            label="Check again due"
            value={num(summary.checkAgainDue)}
            sub="need more info"
            href={hrefWith(BASE, periodParams(period, window), { tab: 'all', checked: 'again' })}
            help="Companies marked Need more info whose check-again day has come. Look at them again."
          />
        </PanelGrid>
        <PanelBreakdown
          title="Pipeline"
          help="How many companies are in each stage now, whatever the dates picked. Tap a stage to list them."
          rows={PROSPECT_STAGES.map((s) => ({ label: s.label, value: stages[s.key] ?? 0, href: hrefWith(BASE, periodParams(period, window), { tab: 'all', stage: s.key }) }))}
        />
        <PanelHeading help="These count the research saved on the dates picked at the top.">{datesLabel}</PanelHeading>
        <PanelGrid>
          <PanelStat
            compact
            label="Checks saved"
            value={num(summary.checked)}
            sub={`${num(summary.companiesChecked)} ${summary.companiesChecked === 1 ? 'company' : 'companies'}`}
            href={hrefWith(BASE, periodParams(period, window), { tab: 'log' })}
            help="Research entries saved on the dates picked, and how many different companies they were about."
          />
          <PanelStat
            compact
            label="Good fits found"
            value={num(summary.foundGood)}
            sub={`${num(summary.foundNotFit)} not a fit`}
            href={hrefWith(BASE, periodParams(period, window), { tab: 'log', verdict: 'good_fit' })}
            help="Research entries on the dates picked that said Good fit, and how many said Not a fit."
          />
          <PanelStat
            compact
            label="Reached out"
            value={num(summary.movedTo.reached_out ?? 0)}
            sub={`${num(summary.movedTo.talking ?? 0)} to Talking`}
            help="Companies moved to Reached out on the dates picked, and how many moved to Talking. Each company counts once, however often it was moved."
          />
          <PanelStat
            compact
            label="Won"
            value={num(summary.won)}
            sub="joined us"
            href={hrefWith(BASE, periodParams(period, window), { tab: 'board' })}
            help="Companies in Won now that were moved there on the dates picked: they became a Crazy Seal contractor or customer. The same as the Board’s Won column."
          />
        </PanelGrid>
        <PanelBreakdown title="Who checked" help="Research entries saved on the dates picked, by the person who saved them." rows={summary.byPerson.map((p) => ({ label: p.name, value: p.n }))} empty="No research saved on these dates yet." />
        <PanelBreakdown
          title="Strong, not checked, by state"
          help="Where the Strong companies nobody has checked yet are, top 8 states. Tap a state to list them."
          rows={summary.states.map((s) => ({ label: `${STATE_NAMES[s.state] ?? s.state}`, value: s.n, href: hrefWith(BASE, periodParams(period, window), { fit: 'strong', state: s.state }) }))}
        />
        <PanelNote>
          {num(summary.total)} companies from {summary.importBatch ? `“${summary.importBatch}”` : 'the list'}
          {summary.importedAt ? `, loaded ${dateTime(summary.importedAt)}` : ''}.{summary.contractors ? ` ${num(summary.contractors)} are already Crazy Seal contractors.` : ''}
        </PanelNote>
      </PagePanel>

      <PageBox
        icon={<Radar />}
        title={TABS.find((t) => t.key === tab)!.label}
        help={{
          what: 'Four ways to look at the list.',
          points: [
            'To research: nobody has checked these yet, best fit guess first. Press Research next, or open any one.',
            'Board: every company someone has checked, by stage. Drag cards (or use their menu) to move them on. Researching, Good fit, Reached out and Talking show every company in them, whatever the date; Won and Not a fit show the ones moved there on the dates picked at the top.',
            'All companies: the whole list, any stage, to search and filter.',
            'Research log: every check saved on the dates picked, newest first.',
          ],
        }}
        helpLabel="these views"
        tabsLabel="Prospect views"
        tabs={TABS.map((t) => ({
          key: t.key,
          label: t.label,
          href: tabLink(t.key),
          count: tabsCount[t.key],
          icon: t.key === 'queue' ? <ListChecks /> : t.key === 'board' ? <Columns3 /> : t.key === 'all' ? <Rows3 /> : <NotebookPen />,
        }))}
        value={tab}
        meta={
          tab === 'log'
            ? `${num(log?.total ?? 0)} checks · ${datesLabel}`
            : tab === 'board'
              ? `Open stages: every date · Won and Not a fit: ${datesLabel}`
              : `${num(list?.total ?? 0)} ${list?.total === 1 ? 'company' : 'companies'}${q ? ` matching “${q}”` : ''}`
        }
        toolbar={
          tab === 'log' ? (
            <span className="inline-flex items-center gap-0.5">
              <Segmented options={VERDICT_FILTERS} value={verdict} param="verdict" base={BASE} params={params} />
              <InfoTip label="Verdict" help="Show only the checks that ended in one verdict: Good fit, Need more info or Not a fit." />
            </span>
          ) : (
            <>
              {fitSegments}
              {stateSelect}
              {tab === 'all' && (
                <span className={FILTER}>
                  <ParamSelect label="Stage" className={SELECT} value={stage} options={STAGE_FILTERS} hrefs={Object.fromEntries(STAGE_FILTERS.map((o) => [o.key, link({ stage: o.key || undefined })]))} />
                  <InfoTip label="Stage" help="Show only companies in one stage: Not checked, Researching, Good fit, Reached out, Talking, Won or Not a fit." />
                </span>
              )}
              {(tab === 'queue' || tab === 'all') && (
                <span className={FILTER}>
                  <ParamSelect label="Size" className={SELECT} value={size} options={SIZES} hrefs={Object.fromEntries(SIZES.map((o) => [o.key, link({ size: o.key || undefined })]))} />
                  <InfoTip label="Size" help="Only companies with at least this many staff, as the list or research says. Companies whose size is unknown are left out when you pick one." />
                </span>
              )}
              {tab === 'all' && (
                <>
                  <span className={FILTER}>
                    <ParamSelect label="Checked" className={SELECT} value={checked} options={CHECKED_FILTERS} hrefs={Object.fromEntries(CHECKED_FILTERS.map((o) => [o.key, link({ checked: o.key || undefined })]))} />
                    <InfoTip
                      label="Checked"
                      help="Never checked: nobody has saved research on it. Checked: someone has. Checked over a year ago: time to look again. Check again due: marked Need more info, and its check-again day has come."
                    />
                  </span>
                  <span className={FILTER}>
                    <ParamSelect label="Sort" className={SELECT} value={sort} options={SORTS} hrefs={Object.fromEntries(SORTS.map((o) => [o.key, link({ sort: o.key === 'fit' ? undefined : o.key })]))} />
                    <InfoTip label="Sort" help="The order of the list: best fit guess first, most recently checked first, most staff first, or by name." />
                  </span>
                </>
              )}
              {tab === 'queue' && (
                <span className="inline-flex items-center gap-0.5">
                  <Link
                    href={link({ people: people ? undefined : 'decision' })}
                    scroll={false}
                    aria-pressed={people === 'decision'}
                    className={twMerge(
                      'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium transition',
                      people ? 'border-adm-gold/60 bg-adm-gold/15 text-adm-gold-text' : 'border-adm-line bg-adm-input text-adm-soft hover:text-adm-ink',
                    )}
                  >
                    <UserRound aria-hidden className="h-3.5 w-3.5" /> Has an owner contact
                  </Link>
                  <InfoTip label="Has an owner contact" help="Only companies where the list names an owner, partner, president or vice president: someone who can say yes." />
                </span>
              )}
              <SearchBox base={BASE} params={params} value={q} placeholder="Company, town, ZIP, phone, person, email…" />
            </>
          )
        }
      >
        {list && (
          <BoxSection flush>
            {list.rows.length ? (
              <>
                <CompanyTable rows={list.rows} showStage={tab === 'all'} showChecked={tab === 'all'} now={now} me={admin.email} />
                <Pagination page={list.page} pages={Math.max(1, Math.ceil(list.total / PAGE_SIZE))} total={list.total} base={BASE} params={params} noun="companies" singular="company" />
              </>
            ) : (
              <Empty>{tab === 'queue' ? 'Nothing left to check with these filters. Try another state or fit.' : 'No company matches these filters.'}</Empty>
            )}
          </BoxSection>
        )}

        {board && (
          <BoxSection>
            <ProspectBoard
              columns={board}
              now={now}
              seeAll={Object.fromEntries(BOARD_STAGES.map((s) => [s, hrefWith(BASE, periodParams(period, window), { tab: 'all', stage: s, fit: fit || undefined, state: stateOk || undefined, q })]))}
            />
          </BoxSection>
        )}

        {log && (
          <BoxSection flush>
            {log.rows.length ? (
              <>
                <ul className="divide-y divide-adm-line-soft">
                  {log.rows.map((e) => (
                    <li key={e.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-4 py-2.5 @lg:px-6">
                      <div className="w-40 shrink-0 text-[12px] text-adm-muted">
                        <div className="font-medium text-adm-text">{dateTime(e.at)}</div>
                        <div>{e.author_name || e.author_email}</div>
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <CellLink href={prospectHref(e.prospect_id)}>{e.company?.name ?? `Company ${e.prospect_id}`}</CellLink>
                          <span className="text-[12px] text-adm-muted">{placeText(e.company?.city ?? null, e.company?.state ?? null)}</span>
                          <VerdictBadge verdict={e.verdict} />
                          {e.verdict === 'not_fit' && e.not_fit_reason && <span className="text-[12px] text-adm-muted">{notFitLabel(e.not_fit_reason)}</span>}
                          {e.stage_to && <span className="text-[11.5px] text-adm-muted">→ {stageLabel(e.stage_to)}</span>}
                        </div>
                        <FindingLine checked={e.checked} findings={e.findings} />
                        {e.notes && <p className="text-[12.5px] leading-snug text-adm-text [overflow-wrap:anywhere]">{e.notes}</p>}
                      </div>
                    </li>
                  ))}
                </ul>
                <Pagination page={log.page} pages={Math.max(1, Math.ceil(log.total / PAGE_SIZE))} total={log.total} base={BASE} params={params} noun="checks" singular="check" />
              </>
            ) : (
              <Empty>No research saved on these dates{verdict ? ` with the verdict ${verdictLabel(verdict)}` : ''}. Pick other dates at the top, or press Research next to start.</Empty>
            )}
          </BoxSection>
        )}
      </PageBox>
    </>
  )
}

function CompanyTable({ rows, showStage, showChecked, now, me }: { rows: ProspectRow[]; showStage: boolean; showChecked: boolean; now: number; me: string }) {
  return (
    <Table>
      <THead>
        <Th>Company</Th>
        <Th>Where</Th>
        <Th align="right" help="How many people work there, from the list (LinkedIn) or from research. Blank when nobody knows.">
          Staff
        </Th>
        <Th help="The best person to reach on the list (owners and presidents first), and how many people it names.">Contacts</Th>
        <Th help="The fit guess from the list, and its main reasons. Open the company for all of them.">Fit guess</Th>
        {showStage && <Th>Stage</Th>}
        {showChecked && <Th help="When someone last saved research on it, and who. Green: in the last 90 days. Amber: within a year. Red: over a year ago.">Last checked</Th>}
      </THead>
      <TBody>
        {rows.map((r) => {
          const heldByOther = r.claimed_until && new Date(r.claimed_until).getTime() > now && r.claimed_by_email && r.claimed_by_email !== me.toLowerCase()
          return (
            <Tr key={r.id} className="align-top">
              <Td className="max-w-[22rem] whitespace-normal py-2">
                <CellLink href={prospectHref(r.id)}>{r.name}</CellLink>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-adm-muted">
                  {r.domain && <span className="truncate">{r.domain}</span>}
                  {r.contractor_id && <span className="rounded bg-adm-blue-bright/12 px-1.5 py-px text-[10.5px] font-semibold text-adm-blue-bright">Already a contractor</span>}
                  {r.do_not_contact && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-red-500/10 px-1.5 py-px text-[10.5px] font-semibold text-adm-red">
                      <Ban aria-hidden className="h-3 w-3" /> Do not contact
                    </span>
                  )}
                  {heldByOther && <span className="rounded bg-sky-400/10 px-1.5 py-px text-[10.5px] font-semibold text-sky-300">Open by {r.claimed_by_name || 'someone'}</span>}
                </div>
              </Td>
              <Td className="py-2" muted>
                {placeText(r.city, r.state, r.state_guessed)}
              </Td>
              <Td align="right" className="py-2">
                {r.employees != null ? num(r.employees) : <span className="text-adm-faint">—</span>}
              </Td>
              <Td className="max-w-[16rem] whitespace-normal py-2">
                {r.top_contact_name ? (
                  <>
                    <div className="truncate text-adm-text">{r.top_contact_name}</div>
                    <div className="truncate text-[11.5px] text-adm-muted">{r.top_contact_title ?? '—'}</div>
                  </>
                ) : (
                  <span className="text-adm-muted">{r.contacts_count ? 'Inbox only' : '—'}</span>
                )}
                <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-adm-faint">
                  <Users aria-hidden className="h-3 w-3" /> {num(r.people_count)} {r.people_count === 1 ? 'person' : 'people'}
                  {r.decision_makers ? ` · ${num(r.decision_makers)} owner/exec` : ''}
                </div>
              </Td>
              <Td className="max-w-[18rem] whitespace-normal py-2">
                <FitBadge fit={r.fit} score={r.fit_score} />
                <ReasonChips reasons={r.fit_reasons} max={2} className="mt-1" />
              </Td>
              {showStage && (
                <Td className="py-2">
                  <StagePill stage={r.stage} />
                  {r.stage === 'not_fit' && r.not_fit_reason && <div className="text-[11px] text-adm-muted">{notFitLabel(r.not_fit_reason)}</div>}
                </Td>
              )}
              {showChecked && (
                <Td className="py-2">
                  <LastChecked at={r.last_checked_at} by={r.last_checked_by} count={r.checks_count} now={now} />
                </Td>
              )}
            </Tr>
          )
        })}
      </TBody>
    </Table>
  )
}

function VerdictBadge({ verdict }: { verdict: string | null }) {
  if (!verdict) return null
  const tone =
    verdict === 'good_fit'
      ? 'bg-adm-green/12 text-adm-green ring-adm-green/35'
      : verdict === 'not_fit'
        ? 'bg-red-500/10 text-adm-red ring-red-400/30'
        : 'bg-sky-400/10 text-sky-300 ring-sky-400/30'
  return <span className={twMerge('inline-flex rounded px-1.5 py-[3px] text-[10.5px] font-semibold leading-none ring-1 ring-inset', tone)}>{verdictLabel(verdict)}</span>
}
