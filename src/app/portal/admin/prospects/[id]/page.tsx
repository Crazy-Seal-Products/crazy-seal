import type React from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Building2, ExternalLink, History, NotebookPen, Star, Users } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { ago, dateTime, num, timeOfDay } from '@/lib/portal/admin/format'
import type { SearchParams } from '@/lib/portal/admin/params'
import { getProspect, type LogEntry, type ProspectContact } from '@/lib/prospects/data'
import { readFlow } from '@/lib/prospects/flow'
import { fitLabel, notFitLabel, prospectId, stageLabel, verdictLabel } from '@/lib/prospects/stages'
import { BackLink, Empty, InfoTip, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'
import { BOX_BUTTON, BoxSection, PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelGrid, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'
import { LeadToaster } from '@/components/portal/admin/leads/LeadToaster'
import { DoNotContact } from '@/components/portal/admin/prospects/DoNotContact'
import { FindingLine, LastChecked, ReasonChips, StagePill, placeText, staffText } from '@/components/portal/admin/prospects/bits'
import { ResearchForm } from '@/components/portal/admin/prospects/ResearchForm'
import { ResearchNext } from '@/components/portal/admin/prospects/ResearchNext'
import { StageMenu } from '@/components/portal/admin/prospects/StageMenu'

export const metadata: Metadata = { title: 'Prospect' }

const LEVEL: Record<number, string> = { 1: 'Owner', 2: 'Exec', 3: 'VP', 4: 'Director', 5: 'Head', 6: 'Manager', 7: 'Staff' }
const EMAIL_KIND = {
  work: { label: 'Work email', help: 'Their own address at the company.' },
  shared: { label: 'Shared inbox', help: 'An address like info@ or office@ that several people read.' },
  personal: { label: 'Personal', help: 'A Gmail-type address. Fine to use, but it may not reach them at work.' },
} as const

export default async function ProspectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const admin = await requirePortalAdmin('prospects')
  const pid = prospectId((await params).id)
  if (!pid) notFound()
  const data = await getProspect(pid)
  if (!data) notFound()
  const flow = readFlow(await searchParams)
  const { prospect: p, contacts, log, siblings, contractor } = data
  const now = new Date().getTime()
  const heldByOther =
    p.claimed_until && new Date(p.claimed_until).getTime() > now && p.claimed_by_email && p.claimed_by_email !== admin.email.toLowerCase() ? p.claimed_by_name || p.claimed_by_email : null
  const heldByMe = Boolean(p.claimed_until && new Date(p.claimed_until).getTime() > now && p.claimed_by_email === admin.email.toLowerCase())
  const latest = log.find((e) => e.kind === 'research')
  const research = log.filter((e) => e.kind === 'research').length
  const place = placeText(p.city, p.state, p.state_guessed)

  return (
    <>
      <LeadToaster />
      <BackLink href="/portal/admin/prospects/">Prospects</BackLink>
      {/* The company's name is the box's title; the page has no second heading row above it. */}
      <h1 className="sr-only">{p.name}</h1>

      <PagePanel
        title="This company"
        help={{
          what: 'Where this company stands: the fit guess, its stage, and the latest research.',
          points: ['The fit guess comes from the list; research always counts more.', '“Last checked” turns amber after 90 days and red after a year: time to look again.'],
        }}
      >
        <PanelStat
          hero
          label="Fit guess"
          value={`${fitLabel(p.fit)} · ${p.fit_score}`}
          sub={<ReasonChips reasons={p.fit_reasons} max={6} className="mt-1" />}
          help="A guess out of 100 from what the list says: words in its name, its size, its people’s job titles, its other services. Strong is 45 and up, Possible 20 to 44. Only a guess to decide what to check first."
        />
        <PanelStat
          label="Stage"
          value={<StagePill stage={p.stage} className="text-[18px] font-bold" />}
          sub={
            p.stage === 'not_fit' && p.not_fit_reason
              ? `${notFitLabel(p.not_fit_reason)}${p.stage_at ? ` · ${ago(p.stage_at, now)}` : ''}`
              : p.stage_at
                ? `since ${dateTime(p.stage_at)}`
                : 'on the list since it was loaded'
          }
          help="Where the company is in the flow: Not checked → Researching → Good fit → Reached out → Talking → Won, or Not a fit."
        />
        <PanelGrid>
          <PanelStat
            compact
            label="Last checked"
            value={<LastChecked at={p.last_checked_at} by={p.last_checked_by} count={p.checks_count} now={now} />}
            sub={`${num(p.checks_count)} ${p.checks_count === 1 ? 'check' : 'checks'}`}
            help="When someone last saved research on this company, and who. Hover it for the exact time."
          />
          <PanelStat
            compact
            label="Latest verdict"
            value={verdictLabel(p.verdict) ?? '—'}
            sub={p.check_again_on ? `check again ${p.check_again_on}` : latest ? `by ${latest.author_name || latest.author_email}` : 'not checked yet'}
            help="The verdict of the most recent research saved on it."
          />
        </PanelGrid>
        <PanelStat
          label="People on the list"
          value={num(p.people_count)}
          sub={`${num(p.emails_count)} emails · ${num(p.linkedin_count)} on LinkedIn · ${num(p.decision_makers)} owner/exec`}
          href="#contacts"
          help="How many people the list names at this company, how many have an email or a LinkedIn profile, and how many are owners, presidents or VPs."
        />
        <PanelNote>
          On the list “{p.import_batch || 'Prospect list'}”, loaded {dateTime(p.imported_at)}.
        </PanelNote>
        {heldByOther && <PanelNote>{heldByOther} has this open from Research next (held for them until {timeOfDay(p.claimed_until)}). Check with them before you save, so you don’t both do it.</PanelNote>}
      </PagePanel>

      <PageBox
        icon={<Building2 />}
        meta={[place, p.category ? p.category.replace(/^./, (c) => c.toUpperCase()) : null, staffText(p.employees, p.employees_source === 'research')].filter(Boolean).join(' · ')}
        tabsLabel="This company"
        actions={
          <>
            <StageMenu key={p.id} id={p.id} name={p.name} stage={p.stage} tone="light" />
            {!flow.on && (
              <span className="inline-flex items-center gap-0.5">
                <ResearchNext quiet label="Research next" filters={{}} className={BOX_BUTTON} />
                <InfoTip
                  label="Research next"
                  tone="light"
                  help="Opens the best company nobody has checked yet (any state, any fit), and holds it for you so nobody else checks it at the same time."
                />
              </span>
            )}
          </>
        }
        initial="rundown"
        views={[
          {
            id: 'rundown',
            label: 'Rundown',
            icon: <NotebookPen />,
            title: p.name,
            help: {
              what: 'One company from the prospect list: what the list says about it, the people who work there, and every check anyone has saved.',
              points: [
                'Rundown: the company’s facts on top, and under them the form to save your research. Open its website, Google Maps and LinkedIn from the form; each one you open is ticked for you.',
                'Contacts: the people the list names, best first (owners and presidents, then VPs, directors and managers).',
                'Research log: every check saved on it, with the date, time and who, plus every stage move.',
                'The stage menu (top right) moves it on by hand: Reached out when you contact them, Talking when they answer, Won when they join.',
                flow.on ? 'You are in the research flow: Save & next saves and opens the next best company; Skip leaves this one for someone else.' : 'Research next opens the best company nobody has checked yet.',
              ],
            },
            content: (
              <>
                {(heldByOther || contractor || p.do_not_contact) && (
                  <div className="space-y-1.5 px-4 pt-4 @lg:px-6">
                    {heldByOther && (
                      <p className="rounded-md bg-sky-400/10 px-3 py-2 text-[12.5px] text-sky-200 ring-1 ring-inset ring-sky-400/30">
                        {heldByOther} has this open from Research next. Check with them before you save, so you don’t both do it.
                      </p>
                    )}
                    {contractor && (
                      <p className="rounded-md bg-adm-blue-bright/10 px-3 py-2 text-[12.5px] text-adm-text ring-1 ring-inset ring-adm-blue-bright/30">
                        Already a Crazy Seal contractor:{' '}
                        <Link href={`/portal/admin/dealers/contractors/${contractor.id}/`} className="font-semibold text-adm-blue-bright hover:underline">
                          {contractor.name}
                        </Link>{' '}
                        (same website or email domain). It’s left out of Research next.
                      </p>
                    )}
                    {p.do_not_contact && (
                      <p className="rounded-md bg-red-500/10 px-3 py-2 text-[12.5px] text-adm-red ring-1 ring-inset ring-red-400/30">Do not contact: they asked us not to. It’s left out of Research next.</p>
                    )}
                  </div>
                )}
                {/* The company on top, the research form full width under it. */}
                <BoxSection
                  title={<span className="text-[19px]">The company</span>}
                  helpLabel="The company"
                  help="What the list says about the company, plus what research corrected (marked “checked”)."
                  actions={<DoNotContact id={p.id} on={p.do_not_contact} />}
                  flush
                >
                  <FactGrid
                    facts={[
                      {
                        label: 'Where',
                        wide: true,
                        value: p.address
                          ? `${p.address}${p.state_guessed ? ` (state guessed: ${p.state})` : ''}`
                          : p.state
                            ? `${place}${p.state_guessed ? ' (guessed from the map pin or phone)' : ''}`
                            : '—',
                      },
                      {
                        label: 'Phone',
                        value: p.phone ? (
                          <a href={`tel:${p.phone.replace(/[^\d+]/g, '')}`} className="text-adm-blue-bright hover:underline">
                            {p.phone}
                          </a>
                        ) : (
                          '—'
                        ),
                      },
                      {
                        label: 'Website',
                        value: p.website ? (
                          <a href={p.website} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-adm-blue-bright hover:underline">
                            {p.domain ?? p.website} <ExternalLink aria-hidden className="h-3 w-3" />
                          </a>
                        ) : (
                          '—'
                        ),
                      },
                      { label: 'Staff', value: staffText(p.employees, p.employees_source === 'research') },
                      { label: 'Category', value: p.category ? p.category.replace(/^./, (c) => c.toUpperCase()) : '—' },
                      {
                        label: 'Google rating',
                        value:
                          p.rating != null ? (
                            <span className="inline-flex items-center gap-1">
                              <Star aria-hidden className="h-3.5 w-3.5 fill-adm-gold text-adm-gold" /> {p.rating} · {num(p.reviews ?? 0)} reviews
                            </span>
                          ) : (
                            `No rating · ${num(p.reviews ?? 0)} reviews`
                          ),
                      },
                      {
                        label: 'LinkedIn page',
                        value: p.linkedin_url ? (
                          <a href={p.linkedin_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-adm-blue-bright hover:underline">
                            Open <ExternalLink aria-hidden className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-adm-muted">Not found yet</span>
                        ),
                      },
                      {
                        label: 'Services',
                        wide: true,
                        value: p.services.length ? (
                          <span className="flex flex-wrap gap-1">
                            {p.services.map((s) => (
                              <span key={s} className="rounded bg-adm-ink/[0.06] px-1.5 py-0.5 text-[11px] capitalize text-adm-soft ring-1 ring-inset ring-adm-ink/10">
                                {s.replace(/_/g, ' ')}
                              </span>
                            ))}
                          </span>
                        ) : (
                          '—'
                        ),
                      },
                      {
                        label: 'What we found',
                        wide: true,
                        value: p.checks_count ? <FindingLine checked={[]} findings={p.findings} empty="Nothing recorded yet" /> : <span className="text-adm-muted">Not checked yet</span>,
                      },
                      ...(siblings.length
                        ? [
                            {
                              label: 'Other offices (same website)',
                              full: true,
                              value: (
                                <span className="flex flex-col gap-1">
                                  {siblings.map((s) => (
                                    <span key={s.id} className="flex flex-wrap items-center gap-2">
                                      <Link href={`/portal/admin/prospects/${s.id}/`} className="font-medium text-adm-ink hover:text-adm-blue-bright hover:underline">
                                        {s.name}
                                      </Link>
                                      <span className="text-adm-muted">{placeText(s.city, s.state)}</span>
                                      <StagePill stage={s.stage} className="text-[11.5px]" />
                                    </span>
                                  ))}
                                </span>
                              ),
                            },
                          ]
                        : []),
                    ]}
                  />
                </BoxSection>
                <BoxSection
                  title={<span className="text-[19px]">{flow.on ? 'Research it' : 'Log research'}</span>}
                  helpLabel="Log research"
                  help="Save what you checked and found. It adds a line to the research log with today’s date and time and your name, and moves the company to the stage your verdict says."
                  className="border-t-[3px] border-t-adm-blue-bright"
                  flush
                >
                  {/* Keyed by company: the next one in the flow starts with a clean form, never the last one's answers. */}
                  <ResearchForm
                    key={p.id}
                    target={{
                      id: p.id,
                      name: p.name,
                      stage: p.stage,
                      placeId: p.place_id,
                      website: p.website,
                      city: p.city,
                      state: p.state,
                      linkedinUrl: p.linkedin_url,
                      employees: p.employees,
                      findings: p.findings ?? {},
                      lastCheckedAt: p.last_checked_at,
                      heldByMe,
                    }}
                    flow={flow}
                  />
                </BoxSection>
              </>
            ),
          },
          {
            id: 'contacts',
            label: 'Contacts',
            icon: <Users />,
            count: contacts.length,
            title: `People at ${p.name}`,
            help: 'The people and inboxes the list names here, best first: owners and presidents, then VPs, directors and managers; a person’s own email before a shared inbox.',
            content: (
              <>
                {p.do_not_contact && (
                  <p className="mx-4 mt-4 rounded-md bg-red-500/10 px-3 py-2 text-[12.5px] font-medium text-adm-red ring-1 ring-inset ring-red-400/30 @lg:mx-6">
                    Do not contact: this company asked us not to contact them. Don’t email, call or message anyone here.
                  </p>
                )}
                {contacts.length ? <ContactTable contacts={contacts} /> : <Empty>The list names nobody at this company.</Empty>}
              </>
            ),
          },
          {
            id: 'history',
            label: 'Research log',
            icon: <History />,
            count: log.length,
            title: `Research log · ${p.name}`,
            meta: `${num(research)} ${research === 1 ? 'check' : 'checks'} · ${num(log.length - research)} other changes`,
            help: 'Every check saved on this company (when, who, where they looked, what they found and the verdict) and every stage move, newest first. Nothing here can be edited: a correction is a new check.',
            content: log.length ? <Timeline log={log} /> : <Empty>Nobody has checked this company yet. Save research on the Rundown tab.</Empty>,
          },
        ]}
      />
    </>
  )
}

function ContactTable({ contacts }: { contacts: ProspectContact[] }) {
  return (
    <Table>
      <THead>
        <Th>Person</Th>
        <Th help="Owner, Exec (president or C-level), VP, Director, Manager or Staff, from their job title.">Level</Th>
        <Th help="Work email: their own address at the company. Shared inbox: info@ and the like. Personal: a Gmail-type address.">Email</Th>
        <Th help="Their LinkedIn profile, and how the list tied it to this company: by the company’s website (most sure) or by its name.">LinkedIn</Th>
        <Th help="Where the list found them: LinkedIn, the company’s website, or its team page.">Found on</Th>
      </THead>
      <TBody>
        {contacts.map((c) => (
          <Tr key={c.id}>
            <Td className="max-w-[18rem] whitespace-normal py-2">
              <div className="font-semibold text-adm-ink">{c.full_name ?? <span className="font-normal text-adm-muted">No name</span>}</div>
              {c.position && <div className="text-[11.5px] text-adm-muted">{c.position}</div>}
            </Td>
            <Td className="py-2">
              {c.level ? (
                <span className={twMerge('rounded px-1.5 py-0.5 text-[10.5px] font-semibold', c.level <= 3 ? 'bg-adm-gold/12 text-adm-gold-text' : 'bg-adm-ink/[0.06] text-adm-soft')}>{LEVEL[c.level] ?? '—'}</span>
              ) : (
                <span className="text-adm-faint">—</span>
              )}
            </Td>
            <Td className="py-2">
              {c.email ? (
                <>
                  <a href={`mailto:${c.email}`} className="text-adm-blue-bright hover:underline">
                    {c.email}
                  </a>
                  {c.email_kind && (
                    <div className="text-[11px] text-adm-muted" title={EMAIL_KIND[c.email_kind].help}>
                      {EMAIL_KIND[c.email_kind].label}
                    </div>
                  )}
                </>
              ) : (
                <span className="text-adm-faint">—</span>
              )}
            </Td>
            <Td className="py-2">
              {c.linkedin_url ? (
                <>
                  <a href={c.linkedin_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-adm-blue-bright hover:underline">
                    Profile <ExternalLink aria-hidden className="h-3 w-3" />
                  </a>
                  {c.linkedin_match && <div className="text-[11px] text-adm-muted">{c.linkedin_match === 'domain' ? 'matched by website' : 'matched by name'}</div>}
                </>
              ) : (
                <span className="text-adm-faint">—</span>
              )}
            </Td>
            <Td className="py-2" muted>
              {c.source ?? '—'}
            </Td>
          </Tr>
        ))}
      </TBody>
    </Table>
  )
}

function Timeline({ log }: { log: LogEntry[] }) {
  return (
    <ol className="relative space-y-0 px-4 py-3 @lg:px-6">
      {log.map((e) => (
        <li key={e.id} className="relative border-l border-adm-line pb-4 pl-4 last:pb-1">
          <span
            aria-hidden
            className={twMerge(
              'absolute -left-[5px] top-1 h-2.5 w-2.5 rounded-full ring-2 ring-adm-bg',
              e.kind === 'research' ? (e.verdict === 'good_fit' ? 'bg-adm-green' : e.verdict === 'not_fit' ? 'bg-adm-red' : 'bg-sky-400') : 'bg-adm-muted',
            )}
          />
          <div className="flex flex-wrap items-baseline gap-x-2 text-[12px] text-adm-muted">
            <span className="font-semibold text-adm-text">{dateTime(e.at)}</span>
            <span>{e.author_name || e.author_email}</span>
          </div>
          {e.kind === 'research' ? (
            <div className="mt-1 space-y-1">
              <p className="text-[13px] text-adm-ink">
                <strong className="font-semibold">Research: {verdictLabel(e.verdict)}</strong>
                {e.verdict === 'not_fit' && e.not_fit_reason ? ` (${notFitLabel(e.not_fit_reason)})` : ''}
                {e.stage_to ? <span className="text-adm-muted"> · moved {stageLabel(e.stage_from)} → {stageLabel(e.stage_to)}</span> : null}
              </p>
              <FindingLine checked={e.checked} findings={e.findings} />
              {e.notes && <p className="whitespace-pre-line text-[12.5px] leading-snug text-adm-text [overflow-wrap:anywhere]">{e.notes}</p>}
              <p className="flex flex-wrap gap-x-3 text-[11.5px] text-adm-muted">
                {e.employees != null && <span>Staff: {num(e.employees)}</span>}
                {e.check_again_on && <span>Check again {e.check_again_on}</span>}
                {e.linkedin_url && (
                  <a href={e.linkedin_url} target="_blank" rel="noopener noreferrer" className="text-adm-blue-bright hover:underline">
                    LinkedIn page
                  </a>
                )}
                {e.proof_url && (
                  <a href={e.proof_url} target="_blank" rel="noopener noreferrer" className="text-adm-blue-bright hover:underline">
                    What they saw
                  </a>
                )}
              </p>
            </div>
          ) : e.kind === 'stage' ? (
            <p className="mt-1 text-[12.5px] text-adm-text">
              Moved {stageLabel(e.stage_from)} → <strong className="font-semibold">{stageLabel(e.stage_to)}</strong>
              {e.not_fit_reason ? ` (${notFitLabel(e.not_fit_reason)})` : ''}
            </p>
          ) : (
            <p className="mt-1 text-[12.5px] text-adm-text">{e.notes}</p>
          )}
        </li>
      ))}
    </ol>
  )
}

/**
 * The company's facts in columns (four on a wide screen, two on a tablet or phone), each a small
 * label over its value, with lines between them. A `wide` fact takes two columns, a `full` one the row.
 */
function FactGrid({ facts }: { facts: { label: string; value: React.ReactNode; wide?: boolean; full?: boolean }[] }) {
  return (
    // The cells draw their own right and bottom lines; the wrapper hides the outer ones.
    <div className="overflow-hidden border-t-2 border-adm-blue-bright/55">
      <dl className="-mb-px -mr-px grid grid-cols-2 @4xl:grid-cols-4">
        {facts.map((f) => (
          <div key={f.label} className={twMerge('min-w-0 border-b border-r border-adm-ink/15 px-4 py-3.5 @lg:px-6', (f.wide || f.full) && 'col-span-2', f.full && '@4xl:col-span-4')}>
            <dt className="text-[11.5px] font-bold uppercase tracking-[0.1em] text-adm-muted">{f.label}</dt>
            <dd className="mt-1.5 text-[15px] leading-snug text-adm-ink [overflow-wrap:anywhere]">{f.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
