import type { Metadata } from 'next'
import Link from 'next/link'
import { BookOpen, Download, FlaskConical, LayoutDashboard, MessagesSquare } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { ago, dateTime, dayKey, dayStartIso, num, pct } from '@/lib/portal/admin/format'
import { one, pageNum, pick, type SearchParams } from '@/lib/portal/admin/params'
import { parsePeriod, periodLabel, periodParams, shiftDay, windowFor } from '@/lib/portal/admin/ranges'
import { RangeControl } from '@/components/portal/admin/RangeControl'
import { ASSISTANT_SWITCHED_ON, assistantSettings } from '@/lib/ai/config'
import { isAssistantConfigured } from '@/lib/ai/chat'
import { aiMetrics, causeBreakdown, knowledgeOverview, type Span, listEvalCases, listReviewers, openTicketCount, recentConversations } from '@/lib/support/admin'
import { addKnowledgeNote, refreshKnowledge, saveEvalCase, setEvalCaseActive, setKnowledgeNoteActive, updateKnowledgeNote } from '@/lib/support/actions'
import { TICKET_CAUSES } from '@/lib/support/tickets'
import { ActionButton } from '@/components/portal/admin/controls'
import { EvalCaseForm, KnowledgeNoteForm } from '@/components/portal/admin/support/forms'
import { BOX_BUTTON, BoxColumns, BoxSection, PageBox, type BoxTab } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelBreakdown, PanelGrid, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'
import { Badge, CellLink, Empty, hrefWith, InfoTip, PageHeader, Pagination, Segmented, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'

export const metadata: Metadata = { title: 'AI review' }

const BASE = '/portal/admin/ai/'
/** This page's old `days` param (1, 7, 30, 90 or custom), as the range keys old links used, so bookmarks still open. */
const OLD_DAYS: Record<string, string> = { '1': 'day', '7': '7d', '30': '30d', '90': '90d', custom: 'custom' }
const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'knowledge', label: 'Knowledge' },
  { key: 'tests', label: 'Test cases' },
  { key: 'chats', label: 'Chats' },
] as const
const ASSISTANTS = [
  { key: 'all', label: 'All' },
  { key: 'customer', label: 'Customer' },
  { key: 'dealer', label: 'Dealer' },
  { key: 'staff', label: 'Staff' },
] as const
const ASSISTANT_LABEL: Record<string, string> = { customer: 'Customer (site)', dealer: 'Dealer (Pro Hub)', staff: 'Staff (admin)' }

const secs = (ms: number | null) => (ms == null ? '—' : `${(ms / 1000).toFixed(1)}s`)
const usd = (n: number | null) => (n == null ? '—' : n < 0.01 && n > 0 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`)

/** What every part's box shares: the tabs that switch between the parts. */
type BoxTabs = { tabs: BoxTab[]; value: string; tabsLabel: string }

/**
 * How the three AI helpers are doing, one part at a time in one box (Overview, Knowledge, Test
 * cases, Chats: link tabs, ?tab=…). Each part puts its own summary in the right-hand panel.
 */
export default async function AiReviewPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin('ai_review')
  const sp = await searchParams
  const tab = pick(sp.tab, TABS, 'overview')
  const today = dayKey(new Date())
  const oldDays = one(sp.days)
  const period = parsePeriod({ ...sp, range: one(sp.range) ?? (oldDays ? OLD_DAYS[oldDays] : undefined) }, { today })
  const key = period.key
  // Store-time days, both included.
  const w = windowFor(period, { today })
  const assistant = pick(sp.assistant, ASSISTANTS, 'all')
  const page = pageNum(sp.page)
  const params = {
    tab: tab === 'overview' ? undefined : tab,
    ...periodParams(period, w),
    assistant: assistant === 'all' ? undefined : assistant,
  }
  const box: BoxTabs = {
    tabsLabel: 'AI review parts',
    value: tab,
    tabs: TABS.map((t) => ({ key: t.key, label: t.label, href: hrefWith(BASE, params, { tab: t.key === 'overview' ? undefined : t.key, page: undefined }) })),
  }

  return (
    <>
      <PageHeader
        title="AI review"
        help={{
          what: 'How our three AI helpers are doing: the chat on the website, the Pro Hub helper for dealers, and the staff Assistant.',
          points: [
            'Overview: numbers for the dates you pick.',
            'Knowledge: the facts the helpers answer from. You can add your own.',
            'Test cases: saved questions that check old problems stay fixed.',
            'Chats: every recent chat. Click one to read it.',
            'Each tab’s summary numbers are in the panel on the right (the Summary button on smaller screens).',
            'Crazy Curtis usage: today’s use per person, his limits, and the switch that turns him off.',
            'Curtis Live usage: how much the Curtis who works while staff talk is used, his estimated cost (AI and voice minutes), his speed, tools and voice conversations.',
          ],
        }}
        actions={
          <>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Link href="/portal/admin/ai/live/" className="text-[12px] font-medium text-adm-blue-bright hover:underline">
                Curtis Live usage
              </Link>
              <Link href="/portal/admin/ai/curtis/" className="text-[12px] font-medium text-adm-blue-bright hover:underline">
                Crazy Curtis usage
              </Link>
            </span>
            {tab === 'overview' && <RangeControl value={key} window={w} today={today} base={BASE} params={params} />}
          </>
        }
      />
      {tab === 'overview' && (
        <Overview
          box={box}
          span={{ since: dayStartIso(w.from), until: dayStartIso(shiftDay(w.to, 1)) }}
          period={periodLabel(key, w, today)}
          label={key === 'custom' ? periodLabel(key, w, today) : periodLabel(key, w, today).toLowerCase()}
        />
      )}
      {tab === 'knowledge' && <Knowledge box={box} />}
      {tab === 'tests' && <Tests box={box} />}
      {tab === 'chats' && <Chats box={box} assistant={assistant} page={page} params={params} />}
    </>
  )
}

async function Overview({ box, span, period, label }: { box: BoxTabs; span: Span; period: string; label: string }) {
  const [m, open, causes, reviewers] = await Promise.all([aiMetrics(span), openTicketCount(), causeBreakdown(span), listReviewers()])
  const help = {
    what: 'How the AI helpers are doing in the dates picked at the top.',
    points: [
      'By assistant: chats, answers, speed and cost for each helper.',
      'How the loop works: the steps we follow to find wrong answers and keep them fixed.',
    ],
  }
  if (m.missing) {
    return (
      <>
        <PagePanel title="AI review" help="How the AI helpers did in the dates picked. Nothing to count until the AI tables are set up.">
          <PanelNote>The AI tables aren’t set up yet.</PanelNote>
        </PagePanel>
        <PageBox {...box} icon={<LayoutDashboard />} title="Overview" help={help}>
          <Empty>The AI tables aren’t set up yet. Run migration 019_ai_support.sql.</Empty>
        </PageBox>
      </>
    )
  }
  const causeLabel = (k: string) => TICKET_CAUSES.find((c) => c.key === k)?.label ?? k
  return (
    <>
      <PagePanel
        title="AI review"
        help={{
          what: 'How the AI helpers did in the dates picked at the top.',
          points: ['Open tickets counts right now, whatever the dates.', 'Why things went wrong counts tickets by the Cause someone set on them.'],
        }}
      >
        <PanelStat hero label="Customer chats" value={num(m.per.customer.conversations)} sub={label} help="How many chats website visitors started with the AI helper in the dates picked." />
        <PanelStat
          label="Flag rate"
          value={m.flagRate == null ? '—' : pct(m.flagRate, 1)}
          sub={`${num(m.autoFlags)} auto-flagged`}
          help="Out of the customer chats in these dates, the share our AI checker flagged as a problem. Lower is better."
        />
        <PanelStat
          label="Hand-off rate"
          value={m.handoffRate == null ? '—' : pct(m.handoffRate, 1)}
          sub={`${num(m.handoffs)} asked for a person`}
          help="Out of the customer chats in these dates, the share where the customer asked to talk to a person."
        />
        <PanelStat label="Open tickets" value={num(open)} sub="all queues" help="Support inbox tickets not finished yet, of every kind. This counts right now, not the dates picked." />
        <PanelStat
          label="Time to resolve"
          value={m.medianResolveHours == null ? '—' : `${m.medianResolveHours.toFixed(1)}h`}
          sub={`median of ${num(m.resolvedCount)}`}
          help="The usual time from a ticket opening to being resolved, in hours. Half took less, half took more. It counts tickets resolved in these dates."
        />
        <PanelStat
          label="Dealer requests"
          value={num(m.dealerRequests)}
          sub={`${num(m.feedback)} feedback / features`}
          help="Support requests dealers sent in these dates. The small line counts feedback and feature ideas from dealers and staff."
        />
        <PanelBreakdown
          title="Why things went wrong"
          help="Tickets opened in these dates, counted by the Cause someone set on them. Tickets with no cause set are left out."
          rows={causes.map((c) => ({ label: causeLabel(c.cause), value: c.count, display: num(c.count) }))}
          empty="No causes recorded yet. Set the Cause on tickets as you review them."
        />
        <PanelNote>Everything here follows the dates at the top, except Open tickets.</PanelNote>
      </PagePanel>

      <PageBox {...box} icon={<LayoutDashboard />} title="Overview" meta={period} help={help}>
        <BoxSection title="By assistant" flush help="Numbers for each AI helper, for chats and answers in the dates picked.">
          <Table>
            <THead>
              <Th>Assistant</Th>
              <Th
                help={{
                  what: 'The AI it runs on, and how hard it thinks before answering (effort).',
                  points: ['“No API key”: it can’t answer, because a setting is missing.', '“Switched off”: people can’t use it right now.'],
                }}
              >
                Model
              </Th>
              <Th align="right">Chats</Th>
              <Th align="right">Answers</Th>
              <Th align="right" help="Replies that ended with an error.">
                Failed
              </Th>
              <Th align="right" help="How long people waited for the first word of a reply. Half of the replies started faster than this.">
                First word p50
              </Th>
              <Th align="right" help="9 out of 10 replies started faster than this.">
                p90
              </Th>
              <Th align="right" help="About what we pay the AI company for these replies, in US dollars.">
                Cost
              </Th>
              <Th align="right">Per chat</Th>
            </THead>
            <TBody>
              {(['customer', 'dealer', 'staff'] as const).map((a) => {
                const r = m.per[a]
                const s = assistantSettings(a)
                return (
                  <Tr key={a}>
                    <Td>{ASSISTANT_LABEL[a]}</Td>
                    <Td>
                      <span className="text-adm-muted">
                        {s.model} · {s.effort}
                      </span>{' '}
                      {!isAssistantConfigured(a) && <Badge tone="bad">no API key</Badge>}
                      {!ASSISTANT_SWITCHED_ON[a] && <Badge>switched off</Badge>}
                    </Td>
                    <Td align="right">{num(r.conversations)}</Td>
                    <Td align="right">{num(r.answers)}</Td>
                    <Td align="right" className={r.failed ? 'text-adm-red' : undefined}>
                      {num(r.failed)}
                    </Td>
                    <Td align="right">{secs(r.ttftP50)}</Td>
                    <Td align="right">{secs(r.ttftP90)}</Td>
                    <Td align="right">{usd(r.cost)}</Td>
                    <Td align="right">{usd(r.costPerConversation)}</Td>
                  </Tr>
                )
              })}
            </TBody>
          </Table>
        </BoxSection>

        <BoxSection
          title="How the loop works"
          meta={`owners: ${reviewers.map((r) => r.name).join(', ') || 'none'}`}
          help={{
            what: 'The steps we follow to find wrong answers and keep them fixed.',
            points: ['Owners: the staff who own the support queue. New tickets are given to them, and they get the email alerts.'],
          }}
        >
          <ol className="list-decimal space-y-1 pl-5 text-[12.5px] leading-relaxed text-adm-text">
            <li>
              Every customer chat is screened after each answer. Support issues become <CellLink href="/portal/admin/support/?queue=ai">auto-flag tickets</CellLink>; 3% of the rest are sampled at random.
            </li>
            <li>Customers can tap “Talk to a person”; dealers ask the Pro Hub agent or send feedback and feature requests from their Support tab.</li>
            <li>On each ticket, set the cause, then fix it: add knowledge (used from the next question), or note a prompt, code or model change.</li>
            <li>Save the question as a test case so the fix is checked before prompt or model changes ship.</li>
          </ol>
        </BoxSection>
      </PageBox>
    </>
  )
}

async function Knowledge({ box }: { box: BoxTabs }) {
  const k = await knowledgeOverview()
  const on = k.notes.filter((n) => n.active).length
  const off = k.notes.length - on
  const pagesHelp = 'The website pages the AI helpers answer from. Each page is cut into small pieces (chunks), so the helpers can find the right part.'
  return (
    <>
      <PagePanel
        title="Knowledge"
        help={{
          what: 'What the AI helpers answer from, at a glance.',
          points: ['Website pages: the pages on crazyseal.com the helpers read.', 'Staff notes: facts staff wrote. Notes that are switched off aren’t used.'],
        }}
      >
        <PanelStat hero label="Website pages" value={num(k.pageCount)} sub={k.refreshedAt ? `${num(k.pageChunks)} chunks · read ${ago(k.refreshedAt)}` : 'not read yet'} help={pagesHelp} />
        <PanelGrid>
          <PanelStat compact label="Notes on" value={num(on)} help="Staff notes the helpers use now." />
          <PanelStat compact label="Notes off" value={num(off)} help="Staff notes someone switched off. The helpers don’t use them, but they aren’t deleted." />
        </PanelGrid>
        <PanelNote>Re-read the website after changing page content, so the helpers know what changed.</PanelNote>
      </PagePanel>

      <PageBox
        {...box}
        icon={<BookOpen />}
        title="Knowledge"
        meta={`${num(k.pageCount)} website pages · ${num(on)} staff notes on`}
        help={{
          what: 'The facts the AI helpers answer from: pages on our website, and notes staff write.',
          points: ['Re-read the website after you change what a page says.', 'Add a note for anything the website doesn’t say.'],
        }}
      >
        <BoxSection
          title="Website pages"
          meta={k.refreshedAt ? `${num(k.pageCount)} pages · ${num(k.pageChunks)} chunks · read ${ago(k.refreshedAt)}` : 'not read yet'}
          help={pagesHelp}
          actions={
            <>
              <InfoTip label="Re-read the website" help="Reads these pages on crazyseal.com again, so the helpers know what changed. Do it after you change what a page says." />
              <ActionButton action={refreshKnowledge} tone="gold">
                Re-read the website
              </ActionButton>
            </>
          }
        >
          <p className="text-[12.5px] leading-relaxed text-adm-text">
            The assistants answer from the live crazyseal.com pages (FAQ, warranty, products, installation, shipping, returns, the dealer resources and more) plus the staff notes on this page. Re-read the website after
            changing page content. Pages under Resources and Professional tools only go to the dealer and staff assistants.
          </p>
        </BoxSection>

        <BoxColumns>
          <BoxSection
            title="Staff notes"
            meta={`${on} on · ${off} off`}
            flush
            help={{
              what: 'Facts staff wrote for the AI helpers, for things the website doesn’t say.',
              points: ['Click a note to edit it.', '“Switch off” stops the helpers from using it, without deleting it.', '“Dealers & staff” notes are never used in the website chat for customers.'],
            }}
          >
            {k.notes.length === 0 ? (
              <Empty>No notes yet. Add one when a review finds something the website doesn’t say.</Empty>
            ) : (
              <ul className="divide-y divide-adm-line-soft">
                {k.notes.map((n) => (
                  <li key={n.id} className={n.active ? '' : 'opacity-60'}>
                    <details>
                      <summary className="flex cursor-pointer items-center gap-2 px-4 py-2 text-[12.5px] text-adm-ink @lg:px-6">
                        <span className="flex-1 font-medium">{n.title}</span>
                        {n.audience === 'dealer' && <Badge tone="gold">dealers & staff</Badge>}
                        {!n.active && <Badge tone="neutral">off</Badge>}
                        <span className="text-[11px] text-adm-muted">
                          {n.created_by?.split('@')[0]} · {ago(n.updated_at)}
                        </span>
                      </summary>
                      {/* The forms pad themselves; this lines them up with the headings. */}
                      <div className="px-1 @lg:px-3">
                        <KnowledgeNoteForm action={updateKnowledgeNote.bind(null, n.id)} initial={{ title: n.title, body: n.body, audience: n.audience }} submitLabel="Save changes" />
                        <div className="px-3 pb-3">
                          <ActionButton action={setKnowledgeNoteActive.bind(null, n.id, !n.active)} tone={n.active ? 'danger' : 'default'}>
                            {n.active ? 'Switch off' : 'Switch on'}
                          </ActionButton>
                        </div>
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </BoxSection>
          <BoxSection
            title="Add a note"
            flush
            help="Write a fact the AI helpers should know. They use it from the next question. Pick “Dealers & staff only” for facts customers shouldn’t see."
          >
            <div className="px-1 @lg:px-3">
              <KnowledgeNoteForm action={addKnowledgeNote.bind(null, null)} />
            </div>
          </BoxSection>
        </BoxColumns>
      </PageBox>
    </>
  )
}

async function Tests({ box }: { box: BoxTabs }) {
  const cases = await listEvalCases()
  const active = cases.filter((c) => c.active).length
  return (
    <>
      <PagePanel
        title="Test cases"
        help={{
          what: 'How many saved test questions there are.',
          points: ['Active tests are run again before the AI helpers are changed.', 'Retired tests are kept, but not used.'],
        }}
      >
        <PanelStat hero label="Active" value={num(active)} help="Test cases in use. They’re run again before the AI helpers are changed, to check old problems stay fixed." />
        <PanelStat label="Retired" value={num(cases.length - active)} help="Test cases someone retired. They aren’t used. “Restore” brings one back." />
        <PanelNote>Save a test case once its problem is fixed, from its ticket or with the form beside the list.</PanelNote>
      </PagePanel>

      <PageBox
        {...box}
        icon={<FlaskConical />}
        title="Test cases"
        meta={`${active} active`}
        help={{
          what: 'Saved questions, each with what a good answer must do. Before the AI helpers are changed, these tests are run again to check old problems stay fixed.',
          points: ['“Retire” stops a test from being used. “Restore” brings it back.', '“Download JSON” saves the active tests as a file for developers.'],
        }}
        actions={
          <a href="/api/admin/ai/eval-cases/" className={BOX_BUTTON}>
            <Download className="size-4" aria-hidden />
            Download JSON
          </a>
        }
      >
        {/* The list, with the form beside it when the box is wide enough (under it when not). */}
        <div className="grid grid-cols-1 @5xl:grid-cols-[minmax(0,1fr)_400px]">
          <div className="min-w-0">
            {cases.length === 0 ? (
              <Empty>No test cases yet. Save one from a ticket once its problem is fixed.</Empty>
            ) : (
              <Table>
                <THead>
                  <Th>Question</Th>
                  <Th>Assistant</Th>
                  <Th help="What the helper should do: answer, decline (say it doesn’t know), hand off to a person, or look something up.">Should</Th>
                  <Th align="right" help="How many facts a correct answer must include.">
                    Facts
                  </Th>
                  <Th>From</Th>
                  <Th align="right"> </Th>
                </THead>
                <TBody>
                  {cases.map((c) => (
                    <Tr key={c.id} className={c.active ? undefined : 'opacity-50'}>
                      <Td className="max-w-[420px] truncate" title={`${c.question}\n\n${c.expected_facts.join('\n')}`}>
                        {c.question}
                      </Td>
                      <Td muted>{c.assistant}</Td>
                      <Td muted>{c.expected_behavior}</Td>
                      <Td align="right">{c.expected_facts.length}</Td>
                      <Td>{c.origin_ticket_id ? <CellLink href={`/portal/admin/support/${c.origin_ticket_id}/`}>ticket</CellLink> : <span className="text-adm-muted">—</span>}</Td>
                      <Td align="right">
                        <ActionButton action={setEvalCaseActive.bind(null, c.id, !c.active)}>{c.active ? 'Retire' : 'Restore'}</ActionButton>
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            )}
          </div>
          <BoxSection title="Add a test case" flush className="@5xl:border-l @5xl:border-t-0" help="Type a question, what the helper should do, and the facts a good answer must include.">
            <div className="px-1 @lg:px-3">
              <EvalCaseForm action={saveEvalCase.bind(null, null)} defaults={{ assistant: 'customer', question: '' }} />
            </div>
          </BoxSection>
        </div>
      </PageBox>
    </>
  )
}

async function Chats({ box, assistant, page, params }: { box: BoxTabs; assistant: string; page: number; params: Record<string, string | undefined> }) {
  const data = await recentConversations({ assistant, page })
  return (
    <>
      <PagePanel title="Chats" help="How many chats are in the list. It counts every date, for the helper picked under the title bar.">
        <PanelStat
          hero
          label="Chats"
          value={num(data.total)}
          sub={assistant === 'all' ? 'All three helpers' : ASSISTANT_LABEL[assistant]}
          help="Chats with our AI helpers that have at least one message, every date. All / Customer / Dealer / Staff under the title bar changes it."
        />
        <PanelNote>Click a chat in the list to read all of it.</PanelNote>
      </PagePanel>

      <PageBox
        {...box}
        icon={<MessagesSquare />}
        title="Recent chats"
        meta={`${num(data.total)} total`}
        help="Chats with our AI helpers, newest first. Click a chat to read all of it."
        toolbar={
          <span className="flex min-w-0 max-w-full items-center gap-1">
            <Segmented options={ASSISTANTS} value={assistant} param="assistant" base={BASE} params={params} className="min-w-0" />
            <InfoTip
              label="which helper’s chats"
              className="shrink-0"
              help={{
                what: 'Which AI helper’s chats the list shows.',
                points: ['Customer: the chat on our website. Dealer: the Pro Hub helper. Staff: the admin Assistant.'],
              }}
            />
          </span>
        }
      >
        {data.rows.length === 0 ? (
          <Empty>No chats yet.</Empty>
        ) : (
          <Table>
            <THead>
              <Th>Chat</Th>
              <Th>Assistant</Th>
              <Th align="right">Messages</Th>
              <Th
                help={{
                  what: 'What our AI checker decided about a customer chat.',
                  points: ['Support issue: something seems to have gone wrong.', 'Inquiry: a normal question.', 'Sampled: picked at random for a person to check.'],
                }}
              >
                Screen
              </Th>
              <Th align="right">Last message</Th>
            </THead>
            <TBody>
              {data.rows.map((c) => (
                <Tr key={c.id as string}>
                  <Td className="max-w-[420px] truncate">
                    <CellLink href={`${BASE}conversations/${c.id}/`}>{(c.title as string) || 'Untitled'}</CellLink>
                  </Td>
                  <Td muted>{ASSISTANT_LABEL[c.assistant as string]}</Td>
                  <Td align="right">{num(c.message_count as number)}</Td>
                  <Td>
                    {(c.screen as { kind?: string } | null)?.kind === 'support_issue' ? (
                      <Badge tone="warn">support issue</Badge>
                    ) : c.screen ? (
                      <Badge tone="neutral">inquiry</Badge>
                    ) : (
                      <span className="text-adm-muted">—</span>
                    )}
                    {Boolean(c.sampled) && (
                      <span className="ml-1">
                        <Badge tone="info">sampled</Badge>
                      </span>
                    )}
                  </Td>
                  <Td align="right" muted title={dateTime(c.last_message_at as string)}>
                    {ago(c.last_message_at as string)}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
        <Pagination page={page} pages={data.pages} total={data.total} base={BASE} params={{ ...params, tab: 'chats' }} noun="chats" />
      </PageBox>
    </>
  )
}
