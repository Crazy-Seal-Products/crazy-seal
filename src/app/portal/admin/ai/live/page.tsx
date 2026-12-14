import type { Metadata } from 'next'
import Link from 'next/link'
import { AudioLines, CalendarDays, Gauge, Mic, Wrench } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { ago, dateTime, dayKey, num } from '@/lib/portal/admin/format'
import { type SearchParams } from '@/lib/portal/admin/params'
import { parsePeriod, periodLabel, windowFor } from '@/lib/portal/admin/ranges'
import { RangeControl } from '@/components/portal/admin/RangeControl'
import { LIMIT_LABELS, type AgentLimits } from '@/lib/agent/limits'
import { LIVE_NAME, liveSettings } from '@/lib/agent/live/config'
import { liveUsage } from '@/lib/agent/live/usage'
import { clock, VOICE_CENTS_PER_MINUTE, VOICE_IDLE_WORDS } from '@/lib/agent/live/voice'
import { BackLink, Badge, Empty, KV, PageHeader, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'
import { BoxColumns, BoxSection, PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelBreakdown, PanelGrid, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'

export const metadata: Metadata = { title: `${LIVE_NAME} usage` }

const BASE = '/portal/admin/ai/live/'

const usd = (n: number) => (n > 0 && n < 1 ? `$${n.toFixed(n < 0.01 ? 4 : 3)}` : `$${n.toFixed(2)}`)
const secs = (ms: number | null) => (ms == null ? '—' : `${(ms / 1000).toFixed(1)} s`)
const share = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—')
const minutes = (seconds: number) => (seconds < 60 ? `${Math.round(seconds)} s` : `${(seconds / 60).toFixed(seconds < 600 ? 1 : 0)} min`)

/** What each of his tools is, in plain words (the code's name shows beside it). */
const TOOL_LABEL: Record<string, string> = {
  find_buyer: 'Find a customer',
  quote: 'Build or change a quote',
  save_quote: 'Save a quote',
  send_quote: 'Send a quote',
  log: 'Log a call or note',
  add_lead: 'Add a lead',
  follow_ups: 'My follow-ups',
  finish_follow_up: 'Finish a follow-up',
  open_page: 'Open a page',
  set_panel: 'Show or close panels',
  lookup: 'Look up a record',
  browse: 'Browse records',
  file_ticket: 'File a support ticket',
}
const toolName = (tool: string) => TOOL_LABEL[tool] ?? tool.replace(/_/g, ' ')

/** How a voice conversation ended. */
const ENDING: Record<string, { label: string; tone: 'good' | 'neutral' | 'warn' | 'bad' }> = {
  ended: { label: 'Hung up', tone: 'good' },
  new_conversation: { label: 'New conversation', tone: 'good' },
  idle: { label: 'Went quiet', tone: 'neutral' },
  left_page: { label: 'Left the page', tone: 'neutral' },
  time_limit: { label: 'Hit the time limit', tone: 'warn' },
  connection_lost: { label: 'Connection lost', tone: 'warn' },
  start_failed: { label: 'Couldn’t start', tone: 'bad' },
  error: { label: 'Error', tone: 'bad' },
  not_reported: { label: 'Still on, or never reported', tone: 'neutral' },
}

/** Lines up a KV list's rows with a BoxSection's heading. */
const KV_ROWS = '[&>div]:px-4 @lg:[&>div]:px-6'

/**
 * Developers only (inside AI review): how much Curtis Live is used and what he costs. His typed and
 * spoken turns (the AI's tokens, cost and speed), his voice conversations (minutes, cost, how they
 * ended), his tools and cards, per day and per person, and the voice limits. Read from what's
 * already saved (src/lib/agent/live/usage.ts); nothing here changes anything. The headline numbers
 * are in the right-hand panel; the rest is one box with four views (Usage, Voice, Tools & cards,
 * Cost & speed). Everything follows the date bar.
 */
export default async function CurtisLiveUsagePage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin('ai_review')
  const sp = await searchParams
  // The admin's date bar (Today · Month to date · Year to date · Custom), Month to date first.
  const today = dayKey(new Date())
  const range = parsePeriod(sp, { today })
  const w = windowFor(range, { today })
  const u = await liveUsage(w)
  const t = u.totals
  const text = liveSettings()
  const v = u.voiceSettings
  const period = periodLabel(range.key, w, today)

  return (
    <>
      <BackLink href="/portal/admin/ai/">AI review</BackLink>
      <PageHeader
        title={`${LIVE_NAME} usage`}
        help={{
          what: `${LIVE_NAME} is the Curtis on the Dashboard who does the work while staff talk. This page shows how much he is used, what he costs (an estimate), how fast he answers, and how his voice conversations go. Only developers see it.`,
          points: [
            'Estimated cost: his AI answers (from the price list when each was saved), his quick decisions, and voice at $0.05 a minute (GPT-Live bills by the second, quiet time included).',
            'Pick the dates with the bar at the top (Month to date first). “A month at this rate” spreads the dates picked over 30 days; one busy or quiet day skews Today.',
            'Answer time is from the message arriving to his full answer. First words is when his answer started.',
            'Voice minutes are how long each conversation really ran, which is what GPT-Live bills. Each conversation also counts at least one minute against the voice limits (so starting one is never free); that minute isn’t a cost.',
            'Conversations that ended before Dec 13, 2026 only logged the counted minute, so their length is worked out from when they started and ended (marked “about”).',
            'A conversation still going, or a tab closed before it could report, shows as “Still on, or never reported”.',
            'Cards are what he asked someone to confirm (sending a quote, filing a ticket) and what they did.',
            'The headline numbers are in the panel on the right (the Summary button on smaller screens). The tabs in the box switch between the rest.',
            'Nothing here changes anything. The support Curtis’s use, limits and switch are on Crazy Curtis usage.',
          ],
        }}
        actions={
          <>
            <Link href="/portal/admin/ai/curtis/" className="text-[12px] font-medium text-adm-blue-bright hover:underline">
              Crazy Curtis usage
            </Link>
            <RangeControl value={range.key} window={w} today={today} base={BASE} params={{}} />
          </>
        }
      />

      <PagePanel
        title={LIVE_NAME}
        help={{
          what: `How much ${LIVE_NAME} was used in the dates picked at the top, and what he cost.`,
          points: ['The cost is an estimate: his AI answers, his quick decisions and voice minutes.', 'Cost & speed in the box splits it up.'],
        }}
      >
        <PanelStat
          hero
          label="Estimated cost"
          value={usd(t.costUsd)}
          sub={`≈ ${usd(t.monthUsd)} a month at this rate`}
          help={`AI answers ${usd(t.aiCostUsd)}, quick decisions ${usd(t.decisionsCostUsd)}, voice ${usd(t.voiceCostUsd)}, in these dates.`}
        />
        <PanelStat
          label="Voice"
          value={minutes(t.voiceSeconds)}
          sub={`${num(t.voiceCalls)} conversation${t.voiceCalls === 1 ? '' : 's'}${t.voiceCalls ? ` · avg ${clock(Math.round(t.voiceSeconds / t.voiceCalls))}` : ''}`}
          help="Minutes of talking out loud with him (GPT-Live), and how many conversations."
        />
        <PanelStat
          label="Conversations"
          value={num(t.conversations)}
          sub={`${num(t.people)} ${t.people === 1 ? 'person' : 'people'}`}
          help="Conversations with a message in these dates (typed or spoken), and how many staff had them."
        />
        <PanelGrid>
          <PanelStat compact label="Messages" value={num(t.messages)} sub={`median answer ${secs(t.medianAnswerMs)}`} help="What staff said or typed to him. Each spoken hand-off from his voice counts as one." />
          <PanelStat
            compact
            label="Tool calls"
            value={num(t.toolCalls)}
            sub={`${share(t.toolsWorked, t.toolCalls)} worked`}
            help="Lookups and actions he ran (finding a customer, pricing a quote, logging a call…), and how many worked."
          />
        </PanelGrid>
        <PanelStat
          label="Cards confirmed"
          value={`${num(t.cardsConfirmed)} of ${num(t.cardsProposed)}`}
          sub={`${num(t.quotesSent)} quote${t.quotesSent === 1 ? '' : 's'} sent · ${num(t.ticketsFiled)} ticket${t.ticketsFiled === 1 ? '' : 's'}`}
          help="Cards he showed to confirm (send a quote, file a ticket), and how many were said yes to."
        />
        <PanelBreakdown
          title="Limits hit"
          help="Which limits stopped someone, and how often."
          rows={u.limits.map((l) => ({ label: LIMIT_LABELS[l.limit as keyof AgentLimits] ?? l.limit.replace(/_/g, ' '), value: l.count, display: num(l.count) }))}
          empty="No limits were hit."
        />
        <PanelNote>Everything here follows the dates picked at the top.</PanelNote>
      </PagePanel>

      {u.auditMissing && (
        <p role="alert" className="mb-2 rounded-md border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-[12.5px] text-adm-warn">
          The audit table isn’t set up (migration 059), so tool calls, voice conversations and quick decisions can’t be counted. Answers and their cost still are.
        </p>
      )}

      <PageBox
        icon={<AudioLines />}
        tabsLabel={`${LIVE_NAME} usage parts`}
        views={[
          {
            id: 'usage',
            label: 'Usage',
            icon: <CalendarDays />,
            title: 'Usage',
            meta: period,
            help: { what: `Who used ${LIVE_NAME} and when, with the estimated cost of each day and each person.`, points: ['By day: one row for each day with use. By person: each staff member, most expensive first.'] },
            content: (
              <>
                <BoxSection title="By day" meta={`${period} · store time`} flush help="Each day’s use and estimated cost. AI includes his quick decisions.">
                  {u.byDay.length ? (
                    <Table>
                      <THead>
                        <Th>Day</Th>
                        <Th align="right">People</Th>
                        <Th align="right" help="Conversations with a message that day.">
                          Chats
                        </Th>
                        <Th align="right">Messages</Th>
                        <Th align="right">Voice</Th>
                        <Th align="right" help="AI (answers and quick decisions) plus voice.">
                          Cost
                        </Th>
                      </THead>
                      <TBody>
                        {u.byDay.map((d) => (
                          <Tr key={d.day}>
                            <Td className="font-medium text-adm-ink">{d.day}</Td>
                            <Td align="right">{num(d.people)}</Td>
                            <Td align="right">{num(d.conversations)}</Td>
                            <Td align="right">{num(d.messages)}</Td>
                            <Td align="right">{minutes(d.voiceSeconds)}</Td>
                            <Td align="right">
                              <span className="block font-semibold text-adm-ink">{usd(d.aiCostUsd + d.voiceCostUsd)}</span>
                              <span className="block text-[11px] text-adm-faint">
                                AI {usd(d.aiCostUsd)} · voice {usd(d.voiceCostUsd)}
                              </span>
                            </Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  ) : (
                    <Empty>Nobody used {LIVE_NAME} in these dates.</Empty>
                  )}
                </BoxSection>

                <BoxSection title="By person" meta={period} flush help="Each staff member’s use and estimated cost, most expensive first.">
                  {u.byPerson.length ? (
                    <Table>
                      <THead>
                        <Th>Person</Th>
                        <Th align="right">Chats</Th>
                        <Th align="right">Messages</Th>
                        <Th align="right" help="Minutes talking out loud, and how many voice conversations.">
                          Voice
                        </Th>
                        <Th align="right">Cost</Th>
                      </THead>
                      <TBody>
                        {u.byPerson.map((p) => (
                          <Tr key={p.email}>
                            <Td>
                              <span className="block font-medium text-adm-ink">{p.email}</span>
                              <span className="block text-[11px] text-adm-faint">last used {ago(p.lastAt)}</span>
                            </Td>
                            <Td align="right">{num(p.conversations)}</Td>
                            <Td align="right">{num(p.messages)}</Td>
                            <Td align="right">
                              {minutes(p.voiceSeconds)}
                              {p.voiceCalls > 0 && <span className="text-adm-faint"> · {num(p.voiceCalls)}</span>}
                            </Td>
                            <Td align="right" className="font-semibold text-adm-ink">
                              {usd(p.aiCostUsd + p.voiceCostUsd)}
                            </Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  ) : (
                    <Empty>Nobody yet.</Empty>
                  )}
                </BoxSection>
              </>
            ),
          },
          {
            id: 'voice',
            label: 'Voice',
            icon: <Mic />,
            count: u.voice.calls.length,
            title: 'Voice',
            meta: `${num(u.voice.calls.length)} conversation${u.voice.calls.length === 1 ? '' : 's'} · ${minutes(t.voiceSeconds)} · ${period}`,
            help: {
              what: 'His conversations out loud (GPT-Live), and the limits that keep talking affordable.',
              points: ['The list shows the newest 25.', 'The limits are set in Vercel. Nothing here changes them.'],
            },
            content: (
              <>
                <BoxSection
                  title="Voice conversations"
                  meta={`${num(u.voice.calls.length)} · newest first`}
                  flush
                  help={{
                    what: 'Each time someone talked with him out loud: who, when, how long, how it ended and what it cost.',
                    points: [
                      'Length is how long it really ran. “Counted” is what it used of the voice limits when that was more: every conversation counts at least a minute.',
                      `Hung up and New conversation are normal endings. Went quiet means nobody spoke for ${VOICE_IDLE_WORDS}, so he hung up to save money.`,
                      'Couldn’t start and Error are worth a look (the microphone, the gateway, or the network).',
                      'Still on, or never reported: the conversation hasn’t ended yet, or its tab closed before it could report. The minutes it already reported are counted.',
                    ],
                  }}
                >
                  {u.voice.calls.length ? (
                    <Table>
                      <THead>
                        <Th>Started</Th>
                        <Th align="right">Length</Th>
                        <Th>How it ended</Th>
                        <Th align="right">Cost</Th>
                      </THead>
                      <TBody>
                        {u.voice.calls.slice(0, 25).map((c) => {
                          const end = ENDING[c.reason ?? 'not_reported'] ?? { label: c.reason ?? '—', tone: 'neutral' as const }
                          const short = c.counted > c.seconds
                          return (
                            <Tr key={c.id}>
                              <Td>
                                <span className="block text-adm-ink">{dateTime(c.startedAt ?? c.endedAt)}</span>
                                <span className="block text-[11px] text-adm-faint">{c.who}</span>
                              </Td>
                              <Td align="right" className="tabular-nums">
                                <span className="block">
                                  {c.estimated && <span className="text-adm-faint">about </span>}
                                  {clock(c.seconds)}
                                </span>
                                {short && <span className="block text-[11px] text-adm-faint">counted {clock(c.counted)}</span>}
                              </Td>
                              <Td>
                                <Badge tone={end.tone}>{end.label}</Badge>
                              </Td>
                              <Td align="right">{usd(c.costUsd)}</Td>
                            </Tr>
                          )
                        })}
                      </TBody>
                    </Table>
                  ) : (
                    <Empty>No voice conversations in these dates.</Empty>
                  )}
                </BoxSection>

                <BoxSection
                  title="Voice limits"
                  flush
                  help="The cut-offs that keep talking affordable, set in Vercel (CURTIS_VOICE_…). The limits count each conversation as at least a minute, so “counted” is more than the minutes really talked; the cost uses the real minutes."
                >
                  <KV
                    className={KV_ROWS}
                    rows={[
                      ['Voice', v.on ? <Badge key="v" tone="good">On</Badge> : <Badge key="v" tone="warn">Off (AI_LIVE_VOICE=off)</Badge>],
                      ['Model and voice', `${v.model} · ${v.voice}`],
                      ['One conversation', `up to ${num(v.sessionMinutes)} min`],
                      ['One person, per day', `${num(v.personMinutesPerDay)} min`],
                      ['Everyone, today', `${minutes(u.siteVoiceSecondsToday)} of ${num(v.siteMinutesPerDay)} min counted (${share(u.siteVoiceSecondsToday, v.siteMinutesPerDay * 60)})`],
                      [`Counted, ${period}`, `${minutes(t.voiceCountedSeconds)} for ${minutes(t.voiceSeconds)} of talking (each conversation counts at least a minute)`],
                      ['Hangs up when quiet', `after ${VOICE_IDLE_WORDS} with nobody talking`],
                      ['Starts', 'up to 20 an hour per person'],
                      ['Typed and spoken answers', `${text.model} (AI_LIVE_MODEL)`],
                    ]}
                  />
                </BoxSection>
              </>
            ),
          },
          {
            id: 'tools',
            label: 'Tools & cards',
            icon: <Wrench />,
            title: 'Tools & cards',
            meta: period,
            help: {
              what: 'The lookups and actions he ran, and the cards he asked someone to confirm.',
              points: ['Tools: every lookup and action, from the audit log.', 'Cards: what he asked someone to confirm, and what happened.'],
            },
            content: (
              <>
                <BoxSection
                  title="Tools"
                  meta={period}
                  flush
                  help={{
                    what: 'Every lookup and action he ran, from the audit log.',
                    points: ['Worked: it ran, or showed its card. Failed: the role couldn’t, the AI sent something unusable, or it timed out or broke.', 'Average time is how long the tool itself took.'],
                  }}
                >
                  {u.tools.length ? (
                    <Table>
                      <THead>
                        <Th>Tool</Th>
                        <Th align="right">Calls</Th>
                        <Th align="right">Worked</Th>
                        <Th align="right">Failed</Th>
                        <Th align="right">Average time</Th>
                      </THead>
                      <TBody>
                        {u.tools.map((x) => (
                          <Tr key={x.tool}>
                            <Td>
                              <span className="font-medium text-adm-ink">{toolName(x.tool)}</span>
                              <span className="ml-1.5 font-mono text-[11px] text-adm-faint">{x.tool}</span>
                            </Td>
                            <Td align="right">{num(x.calls)}</Td>
                            <Td align="right">{share(x.worked, x.calls)}</Td>
                            <Td align="right" className={x.failed ? 'font-semibold text-adm-red' : undefined}>
                              {num(x.failed)}
                            </Td>
                            <Td align="right">{secs(x.avgMs)}</Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  ) : (
                    <Empty>No tool calls in these dates.</Empty>
                  )}
                </BoxSection>

                <BoxSection title="Cards" meta={period} flush help="What he asked someone to confirm, and what happened. Expired: nobody answered in time.">
                  {u.cards.length ? (
                    <Table>
                      <THead>
                        <Th>Card</Th>
                        <Th align="right">Shown</Th>
                        <Th align="right">Yes</Th>
                        <Th align="right">No</Th>
                        <Th align="right">Expired</Th>
                      </THead>
                      <TBody>
                        {u.cards.map((c) => (
                          <Tr key={c.tool}>
                            <Td className="font-medium text-adm-ink">{toolName(c.tool)}</Td>
                            <Td align="right">{num(c.proposed)}</Td>
                            <Td align="right">{num(c.done)}</Td>
                            <Td align="right">{num(c.cancelled)}</Td>
                            <Td align="right">{num(c.expired)}</Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  ) : (
                    <Empty>No cards in these dates.</Empty>
                  )}
                </BoxSection>
              </>
            ),
          },
          {
            id: 'cost',
            label: 'Cost & speed',
            icon: <Gauge />,
            title: 'Cost & speed',
            meta: period,
            help: {
              what: 'Where the estimated cost goes, how fast he answers, how often something goes wrong, and which AI models answered.',
              points: ['Where the money goes: the cost split up. Speed and health: answer times and what went wrong.', 'Models: which AI models answered, and what each cost.'],
            },
            content: (
              <>
                <BoxColumns>
                  <BoxSection title="Where the money goes" meta={period} flush help="The estimated cost, split up, and what one conversation or one minute of talking costs on average.">
                    <KV
                      className={KV_ROWS}
                      rows={[
                        ['AI answers', `${usd(t.aiCostUsd)} · ${num(t.answers)} answer${t.answers === 1 ? '' : 's'}`],
                        ['Quick decisions', usd(t.decisionsCostUsd)],
                        ['Voice (GPT-Live)', `${usd(t.voiceCostUsd)} · ${minutes(t.voiceSeconds)} at $${(VOICE_CENTS_PER_MINUTE / 100).toFixed(2)}/min`],
                        ['Total', <strong key="t">{usd(t.costUsd)}</strong>],
                        ['Per conversation', t.conversations ? usd(t.costUsd / t.conversations) : '—'],
                        ['Per answer (AI)', t.answers - t.failedAnswers > 0 ? usd(t.aiCostUsd / (t.answers - t.failedAnswers)) : '—'],
                        ['A month at this rate', usd(t.monthUsd)],
                      ]}
                    />
                  </BoxSection>

                  <BoxSection title="Speed and health" meta={period} flush help="How fast he answers, and how often something goes wrong.">
                    <KV
                      className={KV_ROWS}
                      rows={[
                        ['Answer time', `median ${secs(t.medianAnswerMs)} · slowest 10% ${secs(t.p90AnswerMs)}`],
                        ['First words', `median ${secs(t.medianFirstWordMs)}`],
                        ['Failed answers', `${num(t.failedAnswers)} (${share(t.failedAnswers, t.answers)})${t.timeouts ? ` · ${num(t.timeouts)} timed out` : ''}`],
                        ['Pages fetched directly', `${num(t.directLookups)} (no AI cost)`],
                        ['Tokens', `${num(t.inputTokens)} in (${share(t.cachedTokens, t.inputTokens)} cached) · ${num(t.outputTokens)} out`],
                        ['Limits hit', num(t.limitHits)],
                        ['Longest voice conversation', u.voice.longestSeconds ? clock(u.voice.longestSeconds) : '—'],
                      ]}
                    />
                  </BoxSection>
                </BoxColumns>

                <BoxSection title="Models" meta={period} flush help="Which AI models answered, how much they read and wrote, what they cost and how fast they were.">
                  {u.models.length ? (
                    <Table>
                      <THead>
                        <Th>Model</Th>
                        <Th align="right">Answers</Th>
                        <Th align="right">Cost</Th>
                        <Th align="right">Median</Th>
                      </THead>
                      <TBody>
                        {u.models.map((m) => (
                          <Tr key={m.model}>
                            <Td className="font-mono text-[12px]">{m.model}</Td>
                            <Td align="right">
                              {num(m.answers)}
                              {m.failed > 0 && <span className="text-adm-red"> · {num(m.failed)} failed</span>}
                            </Td>
                            <Td align="right">{usd(m.costUsd)}</Td>
                            <Td align="right">{secs(m.medianMs)}</Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  ) : (
                    <Empty>No answers in these dates.</Empty>
                  )}
                </BoxSection>
              </>
            ),
          },
        ]}
      />
    </>
  )
}
