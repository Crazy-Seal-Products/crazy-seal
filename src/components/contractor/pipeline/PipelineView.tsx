'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import {
  ArrowRight,
  CalendarClock,
  CircleAlert,
  Clock,
  FileText,
  FolderKanban,
  Globe,
  HardHat,
  Inbox,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  ShoppingCart,
  UserRound,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import {
  arrangePipeline,
  daysSince,
  dayCount,
  ENDING_SOON_HOURS,
  LEAD_WAIT_DAYS,
  QUIET_DAYS,
  QUOTE_STATE_LABEL,
  timeLeft,
  type PipelineData,
  type PipelineProject,
  type PipelineQuote,
  type QuoteState,
  type Tally,
} from '@/lib/contractor/pipeline-shared'
import { INSTALL_STEP_LABEL, PROJECT_STAGE_LABEL, type ProjectStage } from '@/lib/contractor/types'
import { dateShort, money0, num } from '@/lib/portal/admin/format'
import { EASE_OUT_EXPO } from '@/components/motion'
import { InfoTip, Panel, StatusPill, ViewHeader, portalButton, portalGhostButton, type Help } from '@/components/portal/ui'
import { QUOTE_STATUS_HELP } from '@/components/quotes/portal-quote-rows'
import { Segmented } from '../Segmented'
import { OwnerPill, Pill, STAGE_COLOR, StageDot } from '../projects/kit'
import { STAGE_HELP } from '../projects/StagePanel'
import { useShowPrices } from '../prices'

/** The status pill's meanings, after the buttons' (the same words as the quote lists' "?"). */
const QUOTE_STATUS_HELP_POINTS: readonly string[] = typeof QUOTE_STATUS_HELP === 'string' ? [QUOTE_STATUS_HELP] : (QUOTE_STATUS_HELP.points ?? [])

type Who = 'all' | 'mine'

export interface PipelineViewProps {
  data: PipelineData
  /** The role sees the whole company, so it gets Everyone / Mine. */
  canViewAll: boolean
  initialWho: Who
}

const QUOTE_GROUP_HELP: Record<QuoteState, string> = {
  ready: 'Crazy Seal is holding the price, so you can order these now. The ones running out soonest are first.',
  checkout: 'Someone tapped Place order, but it isn’t paid yet. Open the quote to finish paying.',
  expired: 'The held price ran out. Open the quote and tap Refresh my price to price it again at today’s prices.',
}

const JOB_GROUP_LABEL: Partial<Record<ProjectStage, string>> = {
  won: 'Won',
  ordered: 'Materials ordered',
  in_progress: 'Installing',
  complete: 'Finished lately',
}

/* Small buttons that are still easy to tap on a phone (40px tall). */
const ACTION = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition duration-300'
const ACTION_MAIN = twMerge(
  ACTION,
  'bg-[var(--p-primary,#5BA411)] bg-[image:var(--p-primary-grad)] text-[var(--p-primary-ink,#fff)] shadow-[var(--p-glow)] hover:brightness-110',
)
const ACTION_GHOST = twMerge(ACTION, 'border border-[var(--p-line,rgba(255,255,255,0.12))] bg-white/[0.04] text-[var(--p-ink,#F5F1EC)] hover:bg-white/[0.08]')

/**
 * Leads & quotes: a contractor's whole pipeline on one screen, built for a
 * phone. Three tiles (Leads, Quotes, Jobs) jump to their sections; on a wide
 * screen the sections sit side by side. Each card opens with a tap and has
 * its next step on a button: call or email a lead and price it, order or
 * change a quote, order a won job's materials.
 */
export function PipelineView({ data, canViewAll, initialWho }: PipelineViewProps) {
  const [who, setWho] = useState<Who>(canViewAll ? initialWho : 'all')
  // Without See prices (a Team member's switch) job values come as 0: say nothing about amounts.
  const prices = useShowPrices()
  const mineOnly = canViewAll && who === 'mine'
  const view = useMemo(() => arrangePipeline(data, mineOnly), [data, mineOnly])
  const quoteById = useMemo(() => new Map((data.quotes ?? []).map((q) => [q.id, q])), [data.quotes])
  const { now, can } = data
  const { totals } = view
  const seesQuotes = view.quotes !== null
  const empty = !totals.leads.count && !totals.quotes.count && !view.quoted.count && !view.jobGroups.some((g) => g.count)

  const summary = [
    `${num(totals.leads.count)} lead${totals.leads.count === 1 ? '' : 's'}`,
    seesQuotes ? `${num(totals.quotes.count)} open quote${totals.quotes.count === 1 ? '' : 's'}` : null,
    `${num(totals.jobs.count)} job${totals.jobs.count === 1 ? '' : 's'} underway`,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div>
      <ViewHeader
        kicker={mineOnly ? 'My pipeline' : canViewAll ? 'Team pipeline' : 'My pipeline'}
        title="Leads & quotes"
        description={summary}
        helpLabel="Leads & quotes"
        help={{
          what: 'Everything you have going on, on one screen: people who asked for a price, your Crazy Seal quotes, and the jobs you’ve won.',
          points: [
            'Tap Leads, Quotes or Jobs at the top to jump to that list.',
            'Tap any card to open it. The buttons on a card do its next step, like calling the customer or ordering the materials.',
            'Quote amounts are what you pay Crazy Seal for the materials. Lead and job amounts are the job’s price to your customer, as typed on the project.',
            canViewAll ? 'Everyone shows your whole company. Mine shows only what’s assigned to you or that you made.' : 'You see the projects assigned to you or that you made, and the quotes you made.',
          ],
        }}
      >
        {canViewAll && (
          <span className="inline-flex items-center gap-0.5">
            <Segmented
              id="pipeline-who"
              label="Whose pipeline"
              options={[
                { key: 'all', label: 'Everyone', icon: Users },
                { key: 'mine', label: 'Mine', icon: UserRound },
              ]}
              value={who}
              onChange={setWho}
            />
            <InfoTip
              label="Everyone or Mine"
              help="Everyone shows all your company’s leads, quotes and jobs. Mine shows only the projects assigned to you or that you added, and the quotes you made. The numbers change to match."
            />
          </span>
        )}
        {can.createQuote && (
          <Link href="/portal/quotes/new/" className={portalButton}>
            <Plus className="h-4 w-4" /> New quote
          </Link>
        )}
      </ViewHeader>

      <nav aria-label="Jump to" className="mb-6 grid grid-cols-3 gap-2 sm:gap-3">
        <Tile
          href="#leads"
          icon={Inbox}
          label="Leads"
          count={totals.leads.count}
          hint={!prices ? undefined : totals.leads.value ? money0(totals.leads.value) : 'Not priced yet'}
          hintMore={prices && totals.leads.value ? 'in jobs' : undefined}
          help={prices ? 'People who asked for a price that you haven’t priced yet. The amount adds up the job value typed on each one.' : 'People who asked for a price that you haven’t priced yet.'}
          delay={0}
        />
        <Tile
          href="#quotes"
          icon={FileText}
          label="Quotes"
          count={totals.quotes.count}
          hint={seesQuotes ? money0(totals.quotes.value) : 'Not for your role'}
          hintMore={seesQuotes ? 'in materials' : undefined}
          help="Your Crazy Seal quotes that aren’t ordered yet. The amount is what you’d pay Crazy Seal for those materials."
          delay={0.05}
        />
        <Tile
          href="#jobs"
          icon={HardHat}
          label="Jobs"
          count={totals.jobs.count}
          hint={totals.installing ? `${num(totals.installing)} installing` : prices && totals.jobs.value ? money0(totals.jobs.value) : totals.jobs.count ? undefined : 'None underway'}
          hintMore={!totals.installing && prices && totals.jobs.value ? 'in jobs' : undefined}
          help="Jobs you’ve won that aren’t finished yet: waiting for materials, materials ordered, or your crew installing."
          delay={0.1}
        />
      </nav>

      {empty ? (
        <Nothing canQuote={can.createQuote} canProject={can.editProjects} mine={mineOnly} />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-3">
          {/* Leads */}
          <Section
            id="leads"
            icon={Inbox}
            title="Leads"
            tally={totals.leads}
            help={{
              what: STAGE_HELP.lead,
              points: [
                `A lead with no change for ${LEAD_WAIT_DAYS} days or more says how long it has waited.`,
                can.createQuote ? 'Price it makes a Crazy Seal quote for that roof. Saving the quote moves the lead to Quotes.' : 'Whoever makes quotes on your team prices it.',
              ],
            }}
            delay={0.12}
          >
            {view.leads.length ? (
              <ul className="space-y-2.5">
                {view.leads.map((p, i) => (
                  <LeadCard key={p.id} p={p} now={now} canQuote={can.createQuote} quote={firstQuote(p, quoteById)} index={i} />
                ))}
              </ul>
            ) : (
              <EmptyLine>
                No new leads. Quote requests from your Crazy Seal page land here{can.editProjects ? ', and so do projects you add' : ''}.
              </EmptyLine>
            )}
          </Section>

          {/* Quotes */}
          <Section
            id="quotes"
            icon={FileText}
            title="Quotes"
            tally={totals.quotes}
            tallyNote="materials"
            help={{
              what: 'Your Crazy Seal quotes that aren’t ordered yet, with what you’d pay for the materials.',
              points: [
                'Order opens the quote at its order box. Edit changes the roof or ship-to and prices it again.',
                'Each price is held for a set time. The card says how long is left.',
                'Ordered quotes leave this list. Their orders are under Orders.',
              ],
            }}
            delay={0.16}
          >
            {!seesQuotes ? (
              <EmptyLine>Your role doesn’t see Crazy Seal quotes. Your owner or an admin can change that on the Team page.</EmptyLine>
            ) : (
              <>
                {view.quoteGroups
                  .filter((g) => g.count)
                  .map((g) => (
                    <Group key={g.state} label={QUOTE_STATE_LABEL[g.state]} tally={g} help={QUOTE_GROUP_HELP[g.state]} dot={g.state === 'expired' ? 'muted' : 'accent'}>
                      {g.items.map((q, i) => (
                        <QuoteCard key={q.id} q={q} now={now} canEdit={can.createQuote} canOrder={can.order} index={i} />
                      ))}
                    </Group>
                  ))}
                {view.quoted.count > 0 && (
                  <Group
                    label="Other quoted jobs"
                    tally={view.quoted}
                    help="Jobs in Quoted that aren’t in the quote lists above: you priced them another way, their Crazy Seal quote was closed, or someone else on your team made it. The button opens its quote, or prices the materials if it has none."
                    stage="quoted"
                  >
                    {view.quoted.items.map((p, i) => (
                      <JobCard key={p.id} p={p} now={now} canQuote={can.createQuote} canOrder={can.order} quote={firstQuote(p, quoteById)} index={i} />
                    ))}
                  </Group>
                )}
                {!totals.quotes.count && !view.quoted.count && (
                  <EmptyLine>
                    No open quotes.{' '}
                    {can.createQuote && (
                      <Link href="/portal/quotes/new/" className="font-semibold text-[var(--p-ink)] underline underline-offset-2">
                        Make one
                      </Link>
                    )}
                  </EmptyLine>
                )}
              </>
            )}
          </Section>

          {/* Jobs */}
          <Section
            id="jobs"
            icon={HardHat}
            title="Jobs"
            tally={totals.jobs}
            help={{
              what: 'Jobs you’ve won, from ordering the materials to the finished roof.',
              points: [
                'Won: your customer said yes. Order the materials from its quote.',
                'Materials ordered: paid for. A job moves here by itself when its quote’s order is paid.',
                'Installing: your crew is on the roof.',
                `Finished lately: completed in the last ${data.recentDays} days. They don’t count in the number at the top.`,
              ],
            }}
            delay={0.2}
          >
            {view.jobGroups.some((g) => g.count) ? (
              view.jobGroups
                .filter((g) => g.count)
                .map((g) =>
                  g.stage === 'complete' ? (
                    <FinishedGroup key={g.stage} tally={g} days={data.recentDays}>
                      {g.items.map((p, i) => (
                        <JobCard key={p.id} p={p} now={now} canQuote={false} canOrder={false} index={i} />
                      ))}
                    </FinishedGroup>
                  ) : (
                    <Group
                      key={g.stage}
                      label={JOB_GROUP_LABEL[g.stage] ?? PROJECT_STAGE_LABEL[g.stage]}
                      tally={g}
                      help={g.stage === 'won' ? `${STAGE_HELP.won} Next step: order the materials from its quote.` : STAGE_HELP[g.stage]}
                      stage={g.stage}
                    >
                      {g.items.map((p, i) => (
                        <JobCard key={p.id} p={p} now={now} canQuote={can.createQuote} canOrder={can.order} quote={firstQuote(p, quoteById)} index={i} />
                      ))}
                    </Group>
                  ),
                )
            ) : (
              <EmptyLine>No jobs underway. A lead becomes a job when your customer says yes: move it to Won on its project.</EmptyLine>
            )}
          </Section>
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-[var(--p-muted)]">More detail:</span>
        <FooterLink href="/portal/projects/">Pipeline board</FooterLink>
        {seesQuotes && <FooterLink href="/portal/quotes/">All quotes</FooterLink>}
        <FooterLink href="/portal/jobs/">Jobs</FooterLink>
      </div>
    </div>
  )
}

/** The first open quote on a project that's still shown (quotes are soonest-to-run-out first). */
function firstQuote(p: PipelineProject, byId: Map<string, PipelineQuote>): PipelineQuote | undefined {
  for (const id of p.quoteIds) {
    const q = byId.get(id)
    if (q) return q
  }
  return undefined
}

/* ------------------------------------------------------------------ layout */

function Tile({
  href,
  icon: Icon,
  label,
  count,
  hint,
  hintMore,
  help,
  delay,
}: {
  href: string
  icon: LucideIcon
  label: string
  count: number
  /** The small line under the count; none when there's nothing to say (no amounts without See prices). */
  hint?: string
  /** More words after the hint, shown from tablet width up (a phone's tile is narrow). */
  hintMore?: string
  help: Help
  delay: number
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: EASE_OUT_EXPO, delay }}
      className="relative min-w-0"
    >
      <a
        href={href}
        className="group block h-full min-w-0 overflow-hidden rounded-2xl border border-[var(--p-line,rgba(255,255,255,0.08))] bg-[image:var(--p-panel)] p-3 pb-9 shadow-[var(--p-shadow)] outline-none transition hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-[var(--p-primary,#6DC015)] sm:p-4 sm:pb-4"
      >
        <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-[var(--p-muted)] sm:pr-7">
          <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--p-accent)]" />
          <span className="truncate">{label}</span>
        </span>
        <span className="mt-1 block text-2xl font-bold tabular-nums text-[var(--p-ink)] sm:text-3xl">{num(count)}</span>
        <span className="mt-0.5 block truncate text-[11px] text-[var(--p-muted)] sm:text-xs">
          {hint}
          {hintMore && <span className="hidden sm:inline"> {hintMore}</span>}
        </span>
      </a>
      {/* Its "?" sits in the tile's bottom corner on a phone (the top row is too narrow) and top corner above that. */}
      <InfoTip label={label} help={help} size="xs" className="absolute bottom-1.5 right-1.5 sm:bottom-auto sm:top-2.5" />
    </motion.div>
  )
}

function Section({
  id,
  icon: Icon,
  title,
  tally,
  tallyNote,
  help,
  delay,
  children,
}: {
  id: string
  icon: LucideIcon
  title: string
  tally: Tally
  tallyNote?: string
  help: Help
  delay: number
  children: React.ReactNode
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="min-w-0 scroll-mt-24">
      <Panel delay={delay} className="!p-4 md:!p-5">
        <header className="mb-3 flex items-center justify-between gap-3">
          <h2 id={`${id}-title`} className="flex min-w-0 items-center gap-2 text-base font-bold text-[var(--p-ink)] md:text-lg">
            <Icon className="h-4 w-4 shrink-0 text-[var(--p-accent)]" />
            {title}
            <InfoTip label={title} help={help} size="xs" className="-my-1.5 -ml-1" />
          </h2>
          <span className="shrink-0 text-xs tabular-nums text-[var(--p-muted)]">
            {num(tally.count)}
            {tally.value ? ` · ${money0(tally.value)}${tallyNote ? ` ${tallyNote}` : ''}` : ''}
          </span>
        </header>
        <div className="space-y-4">{children}</div>
      </Panel>
    </section>
  )
}

function Group({
  label,
  tally,
  help,
  stage,
  dot,
  children,
}: {
  label: string
  tally: Tally
  help: string
  stage?: ProjectStage
  dot?: 'accent' | 'muted'
  children: React.ReactNode
}) {
  return (
    <div>
      <h3 className="mb-2 flex items-center justify-between gap-2 px-0.5 text-xs font-semibold text-[var(--p-muted)]">
        <span className="flex min-w-0 items-center gap-1.5">
          {stage ? (
            <StageDot stage={stage} />
          ) : (
            <span aria-hidden="true" className={twMerge('h-2 w-2 shrink-0 rounded-full', dot === 'muted' ? 'bg-white/30' : 'bg-[var(--p-accent)]')} />
          )}
          <span className="truncate uppercase tracking-[0.1em]">{label}</span>
          <InfoTip label={label} help={help} size="xs" className="-my-1.5 -ml-1" />
        </span>
        <span className="shrink-0 tabular-nums">
          {num(tally.count)}
          {tally.value ? ` · ${money0(tally.value)}` : ''}
        </span>
      </h3>
      <ul className="space-y-2.5">{children}</ul>
    </div>
  )
}

/** Finished jobs, folded away until asked for: they're done, so they don't crowd what needs doing. */
function FinishedGroup({ tally, days, children }: { tally: Tally; days: number; children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <h3 className="mb-2 flex items-center justify-between gap-2 px-0.5 text-xs font-semibold text-[var(--p-muted)]">
        <span className="flex min-w-0 items-center gap-1.5">
          <StageDot stage="complete" />
          <span className="truncate uppercase tracking-[0.1em]">{JOB_GROUP_LABEL.complete}</span>
          <InfoTip
            label="Finished lately"
            help={`Jobs completed in the last ${days} days. They’re folded away so they don’t crowd what still needs doing. Tap Show to see them.`}
            size="xs"
            className="-my-1.5 -ml-1"
          />
        </span>
        <span className="shrink-0 tabular-nums">
          {num(tally.count)}
          {tally.value ? ` · ${money0(tally.value)}` : ''}
        </span>
      </h3>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={twMerge(ACTION_GHOST, 'w-full')}
      >
        {open ? 'Hide finished jobs' : `Show ${num(tally.count)} finished job${tally.count === 1 ? '' : 's'}`}
      </button>
      {open && <ul className="mt-2.5 space-y-2.5">{children}</ul>}
    </div>
  )
}

function EmptyLine({ children }: { children: React.ReactNode }) {
  return <p className="rounded-2xl border border-dashed border-[var(--p-line,rgba(255,255,255,0.1))] px-3 py-5 text-center text-xs text-[var(--p-muted)]">{children}</p>
}

function FooterLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="group inline-flex min-h-10 items-center gap-1 rounded-full px-2 font-semibold text-[var(--p-ink)] hover:text-[var(--p-accent)]">
      {children}
      <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" />
    </Link>
  )
}

function Nothing({ canQuote, canProject, mine }: { canQuote: boolean; canProject: boolean; mine: boolean }) {
  return (
    <Panel className="grid place-items-center px-6 py-14 text-center">
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-[var(--p-primary,#5BA411)] bg-[image:var(--p-primary-grad)] text-[var(--p-primary-ink,#fff)] shadow-[var(--p-glow)]">
        <FolderKanban className="h-6 w-6" />
      </span>
      <h2 className="mt-5 text-xl font-bold text-[var(--p-ink)]">{mine ? 'Nothing of yours yet' : 'Nothing going on yet'}</h2>
      <p className="mt-2 max-w-md text-sm text-[var(--p-muted)]">
        {mine
          ? 'Switch to Everyone to see your whole company’s leads, quotes and jobs.'
          : 'Quote requests from your Crazy Seal page show up here as leads. Make a quote to price a roof’s materials.'}
      </p>
      {!mine && (canQuote || canProject) && (
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {canQuote && (
            <Link href="/portal/quotes/new/" className={portalButton}>
              <Plus className="h-4 w-4" /> New quote
            </Link>
          )}
          {canProject && (
            <Link href="/portal/projects/new/" className={portalGhostButton}>
              <Plus className="h-4 w-4" /> New project
            </Link>
          )}
        </div>
      )}
    </Panel>
  )
}

/* ------------------------------------------------------------------- cards */

function Card({ color, index, children }: { color: string; index: number; children: React.ReactNode }) {
  return (
    <motion.li
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: EASE_OUT_EXPO, delay: Math.min(0.2 + index * 0.04, 0.6) }}
      className="relative overflow-hidden rounded-2xl border border-[var(--p-line,rgba(255,255,255,0.08))] bg-white/[0.035] p-3.5 pl-4 transition-[border-color] duration-300 hover:border-[color-mix(in_oklab,var(--p-primary)_40%,transparent)]"
    >
      <span aria-hidden="true" className="absolute bottom-3 left-0 top-3 w-[3px] rounded-r-full" style={{ background: color }} />
      {children}
    </motion.li>
  )
}

/** The tappable top of a card: the whole block opens the record. */
function CardLink({ href, label, children }: { href: string; label: string; children: React.ReactNode }) {
  return (
    <Link href={href} aria-label={label} className="block rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-[var(--p-primary,#6DC015)]">
      {children}
    </Link>
  )
}

function Meta({ icon: Icon, children, tone }: { icon: LucideIcon; children: React.ReactNode; tone?: 'warn' }) {
  return (
    <span className={twMerge('inline-flex min-w-0 items-center gap-1 text-[11.5px]', tone === 'warn' ? 'font-semibold text-[#ff8a66]' : 'text-[var(--p-muted)]')}>
      <Icon className="h-3 w-3 shrink-0" />
      <span className="truncate">{children}</span>
    </span>
  )
}

function Actions({ children }: { children: React.ReactNode }) {
  return <div className="mt-3 flex flex-wrap items-center gap-2 empty:hidden">{children}</div>
}

/** Call and email buttons for a customer the viewer may contact. */
function ContactButtons({ phone, email, name }: { phone: string | null; email: string | null; name: string }) {
  return (
    <>
      {phone && (
        <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className={ACTION_GHOST} aria-label={`Call ${name}`}>
          <Phone className="h-3.5 w-3.5" /> Call
        </a>
      )}
      {email && (
        <a href={`mailto:${email}`} className={ACTION_GHOST} aria-label={`Email ${name}`}>
          <Mail className="h-3.5 w-3.5" /> Email
        </a>
      )}
    </>
  )
}

function LeadCard({ p, now, canQuote, quote, index }: { p: PipelineProject; now: number; canQuote: boolean; quote?: PipelineQuote; index: number }) {
  const age = daysSince(p.createdAt, now) ?? 0
  const waiting = daysSince(p.updatedAt, now) ?? 0
  const specs = [p.roofType, p.sqft ? `${num(p.sqft)} sq ft` : null].filter(Boolean).join(' · ')
  return (
    <Card color={STAGE_COLOR.lead} index={index}>
      <CardLink href={`/portal/projects/${p.id}/`} label={`Open ${p.name}`}>
        <div className="flex items-start justify-between gap-2">
          <p className="min-w-0 text-[13.5px] font-semibold leading-snug text-[var(--p-ink)]">{p.name}</p>
          {p.value > 0 && <span className="shrink-0 text-[13px] font-bold tabular-nums text-[var(--p-ink)]">{money0(p.value)}</span>}
        </div>
        {p.customerName && p.customerName !== p.name && <p className="mt-0.5 truncate text-xs text-[var(--p-muted)]">{p.customerName}</p>}
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          {p.fromWebsite && <Meta icon={Globe}>From your Crazy Seal page</Meta>}
          <Meta icon={Clock}>{age === 0 ? 'Came in today' : `Came in ${dayCount(age)} ago`}</Meta>
          {specs && <Meta icon={Wrench}>{specs}</Meta>}
          {p.place && <Meta icon={MapPin}>{p.place}</Meta>}
          {waiting >= LEAD_WAIT_DAYS && (
            <Meta icon={CircleAlert} tone="warn">
              Waiting {dayCount(waiting)}
            </Meta>
          )}
          {!quote && p.teammateQuotes > 0 && <Meta icon={FileText}>A teammate has a quote on it</Meta>}
        </div>
        {p.assigneeName && <OwnerPill name={p.assigneeName} className="mt-2.5" />}
      </CardLink>
      <Actions>
        <ContactButtons phone={p.phone} email={p.email} name={p.customerName ?? p.name} />
        {quote ? (
          <Link href={`/portal/quotes/${quote.id}/`} className={ACTION_GHOST}>
            <FileText className="h-3.5 w-3.5" /> Quote {quote.number}
          </Link>
        ) : (
          canQuote &&
          !p.teammateQuotes && (
            <Link href={`/portal/quotes/new/?project=${p.id}`} className={ACTION_MAIN}>
              <Plus className="h-3.5 w-3.5" /> Price it
            </Link>
          )
        )}
      </Actions>
    </Card>
  )
}

function QuoteCard({ q, now, canEdit, canOrder, index }: { q: PipelineQuote; now: number; canEdit: boolean; canOrder: boolean; index: number }) {
  const msLeft = Date.parse(q.expiresAt) - now
  const endingSoon = q.state !== 'expired' && msLeft < ENDING_SOON_HOURS * 3_600_000
  const ranOut = q.state === 'expired' ? (daysSince(q.expiresAt, now) ?? 0) : 0
  return (
    <Card color={q.state === 'expired' ? 'var(--p-muted, #9DA3AB)' : 'var(--p-accent, #F9EA1C)'} index={index}>
      <CardLink href={`/portal/quotes/${q.id}/`} label={`Open quote ${q.number}`}>
        <div className="flex items-start justify-between gap-2">
          <p className="flex min-w-0 flex-wrap items-center gap-2 text-[13.5px] font-semibold text-[var(--p-ink)]">
            {q.number}
            <StatusPill status={q.pill} label={q.pillLabel} />
          </p>
          <span className="shrink-0 text-[15px] font-bold tabular-nums text-[var(--p-ink)]">{money0(q.total)}</span>
        </div>
        {q.project && <p className="mt-1 truncate text-xs font-medium text-[var(--p-ink)] opacity-90">{q.project.name}</p>}
        <p className="mt-0.5 line-clamp-2 text-xs text-[var(--p-muted)]">{q.roof}</p>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          {q.state === 'expired' ? (
            <Meta icon={Clock} tone="warn">
              Price ran out {ranOut === 0 ? 'today' : `${dayCount(ranOut)} ago`}
            </Meta>
          ) : (
            <Meta icon={Clock} tone={endingSoon ? 'warn' : undefined}>
              Price held · {timeLeft(q.expiresAt, now)}
            </Meta>
          )}
          {q.state === 'checkout' && <Meta icon={ShoppingCart}>Checkout opened, not paid yet</Meta>}
          {q.missing.length > 0 && (
            <Meta icon={CircleAlert} tone="warn">
              Still needed: {q.missing.join(' and ')}
            </Meta>
          )}
        </div>
      </CardLink>
      <Actions>
        <QuoteMainAction q={q} canEdit={canEdit} canOrder={canOrder} />
        {canEdit && (
          <Link href={`/portal/quotes/${q.id}/edit/`} className={ACTION_GHOST} aria-label={`Edit quote ${q.number}`}>
            <Pencil className="h-3.5 w-3.5" /> Edit
          </Link>
        )}
        <InfoTip label="Quote buttons" help={quoteButtonsHelp(canEdit, canOrder)} size="xs" />
      </Actions>
    </Card>
  )
}

/** The "?" beside a quote card's buttons: what each one does, for the buttons this person has. */
function quoteButtonsHelp(canEdit: boolean, canOrder: boolean): Help {
  return {
    what: 'Tap the card to open the quote. The buttons do its next step.',
    points: [
      ...(canOrder ? ['Order opens the quote at its order box, where you place the order. Finish order is for a checkout someone started but didn’t pay.'] : []),
      ...(canEdit
        ? [
            'Refresh price shows when the held price ran out: it opens the quote, where you price it again at today’s prices.',
            'Edit changes the roof, ship-to or project, and prices it again.',
          ]
        : []),
      ...(!canOrder ? ['Your owner, an admin or operations places orders.'] : []),
      ...QUOTE_STATUS_HELP_POINTS,
    ],
  }
}

/** A quote's next step: order it, finish paying, or refresh a price that ran out. All open the quote at its order box. */
function QuoteMainAction({ q, canEdit, canOrder }: { q: PipelineQuote; canEdit: boolean; canOrder: boolean }) {
  const href = `/portal/quotes/${q.id}/#order`
  if (q.state === 'expired') {
    return canEdit ? (
      <Link href={href} className={ACTION_MAIN}>
        <RefreshCw className="h-3.5 w-3.5" /> Refresh price
      </Link>
    ) : null
  }
  if (!canOrder) return null
  return (
    <Link href={href} className={ACTION_MAIN}>
      <ShoppingCart className="h-3.5 w-3.5" /> {q.state === 'checkout' ? 'Finish order' : 'Order'}
    </Link>
  )
}

function JobCard({
  p,
  now,
  canQuote,
  canOrder,
  quote,
  index,
}: {
  p: PipelineProject
  now: number
  canQuote: boolean
  canOrder: boolean
  quote?: PipelineQuote
  index: number
}) {
  const quiet = daysSince(p.updatedAt, now) ?? 0
  const showQuiet = p.stage !== 'complete' && quiet >= QUIET_DAYS
  return (
    <Card color={STAGE_COLOR[p.stage]} index={index}>
      <CardLink href={`/portal/projects/${p.id}/`} label={`Open ${p.name}`}>
        <div className="flex items-start justify-between gap-2">
          <p className="min-w-0 text-[13.5px] font-semibold leading-snug text-[var(--p-ink)]">{p.name}</p>
          {p.value > 0 && <span className="shrink-0 text-[13px] font-bold tabular-nums text-[var(--p-ink)]">{money0(p.value)}</span>}
        </div>
        {p.customerName && p.customerName !== p.name && <p className="mt-0.5 truncate text-xs text-[var(--p-muted)]">{p.customerName}</p>}
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          {p.stage === 'in_progress' && p.installStep && (
            <Pill tone="warn">
              <HardHat className="h-3 w-3" /> {INSTALL_STEP_LABEL[p.installStep]}
            </Pill>
          )}
          {p.stage === 'complete' && p.completedOn && <Meta icon={CalendarClock}>Finished {dateShort(`${p.completedOn}T12:00:00Z`)}</Meta>}
          {(p.stage === 'won' || p.stage === 'quoted') && p.expectedClose && <Meta icon={CalendarClock}>Close {dateShort(`${p.expectedClose}T12:00:00Z`)}</Meta>}
          {p.place && <Meta icon={MapPin}>{p.place}</Meta>}
          {showQuiet && (
            <Meta icon={CircleAlert} tone="warn">
              No change in {dayCount(quiet)}
            </Meta>
          )}
          {!quote && p.teammateQuotes > 0 && <Meta icon={FileText}>A teammate has a quote on it</Meta>}
        </div>
        {p.assigneeName && <OwnerPill name={p.assigneeName} className="mt-2.5" />}
      </CardLink>
      {p.stage !== 'complete' && (
        <Actions>
          {p.stage === 'won' && quote && canOrder && quote.state !== 'expired' && (
            <Link href={`/portal/quotes/${quote.id}/#order`} className={ACTION_MAIN}>
              <ShoppingCart className="h-3.5 w-3.5" /> Order materials
            </Link>
          )}
          {quote && !(p.stage === 'won' && canOrder && quote.state !== 'expired') && (
            <Link href={`/portal/quotes/${quote.id}/`} className={ACTION_GHOST}>
              <FileText className="h-3.5 w-3.5" /> Quote {quote.number}
            </Link>
          )}
          {!quote && !p.teammateQuotes && canQuote && (p.stage === 'won' || p.stage === 'quoted') && (
            <Link href={`/portal/quotes/new/?project=${p.id}`} className={p.stage === 'won' ? ACTION_MAIN : ACTION_GHOST}>
              <Plus className="h-3.5 w-3.5" /> Price materials
            </Link>
          )}
          <ContactButtons phone={p.phone} email={p.stage === 'won' || p.stage === 'quoted' ? p.email : null} name={p.customerName ?? p.name} />
        </Actions>
      )}
    </Card>
  )
}
