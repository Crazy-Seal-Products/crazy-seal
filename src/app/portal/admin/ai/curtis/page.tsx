import type { Metadata } from 'next'
import Link from 'next/link'
import { Bot, HardHat, Power, Users, Wrench } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { dateTime, num } from '@/lib/portal/admin/format'
import { assistantSettings } from '@/lib/ai/config'
import { decisionRoute, decisionsModel } from '@/lib/ai/decisions'
import { agentSettings, curtisStatus, DEFAULT_LIMITS, LIMIT_LABELS, LIMIT_MAX, usageToday, type AgentLimits } from '@/lib/agent/limits'
import { curtisUsage } from '@/lib/agent/usage'
import { BackLink, Badge, Empty, KV, PageHeader, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'
import { BoxSection, PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelBreakdown, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'
import { CurtisSwitch, LimitsForm } from '@/components/curtis/UsageControls'

export const metadata: Metadata = { title: 'Crazy Curtis usage' }

const usd = (n: number) => `$${n.toFixed(n < 1 ? 4 : 2)}`
const pctOf = (n: number, cap: number) => (cap > 0 ? `${Math.min(999, Math.round((n / cap) * 100))}%` : '—')

const LIMIT_HELP: Record<keyof AgentLimits, string> = {
  userMessagesPer5Min: 'How many messages one person can send in five minutes. Over it, Curtis asks them to wait a minute.',
  userMessagesPerDay: 'How many messages one person can send in a day (UTC). Over it, they get the ticket form for the rest of the day.',
  globalMessagesPerHour: 'How many messages everyone together can send in an hour. Over it, everyone gets the ticket form.',
  turnsPerChat: 'How many messages one chat can hold before Curtis asks for a new chat.',
  userTokensPerDay: 'How much AI reading and writing one person can use in a day. Over it, they get the ticket form.',
  userCostPerDayUsd: 'How many dollars of AI one person can use in a day. Over it, they get the ticket form.',
  globalTokensPerDay: 'AI reading and writing for everyone together in a day. Over it, everyone gets the ticket form.',
  globalCostPerDayUsd: 'Dollars of AI for everyone together in a day. Over it, everyone gets the ticket form.',
  toolCallsPerTurn: 'How many lookups and actions Curtis can run to answer one message.',
  turnTimeoutMs: 'The longest one answer can take, in milliseconds (60000 is a minute).',
  toolTimeoutMs: 'The longest one lookup can take, in milliseconds.',
  decisionTimeoutMs: 'The longest one quick decision (sorting a message or a ticket) can take, in milliseconds.',
  proposalMinutes: 'How long a card waits for its button to be pressed before it expires.',
}

const OUTCOMES = ['ok', 'proposed', 'confirmed', 'cancelled', 'denied', 'blocked', 'invalid', 'error', 'timeout', 'capped', 'failed', 'expired'] as const

/**
 * Developers only (inside AI review): how much Crazy Curtis is used and what
 * it costs, today per person and over the week, what his tools and decisions
 * did, which limits were hit, and the controls: the switch that turns him off
 * for everyone and every limit. Today's numbers are in the right-hand panel; the rest is one box
 * with three views (Usage, Tools & cards, Switch & limits), every view loaded so the forms keep
 * what's typed in them.
 */
export default async function CurtisUsagePage() {
  await requirePortalAdmin('ai_review')
  const [usage, settings, status, everyone, portal, portalStatus, portalEveryone] = await Promise.all([
    curtisUsage(),
    agentSettings(),
    curtisStatus(),
    usageToday('curtis-staff', 'all'),
    curtisUsage('contractor'),
    curtisStatus('contractor'),
    usageToday('curtis-dealer', 'all'),
  ])
  const portalEnvOff = (process.env.CURTIS_PORTAL ?? '').trim().toLowerCase() === 'off'
  const { limits } = settings
  const chat = assistantSettings('staff')
  const dModel = decisionsModel()
  const route = decisionRoute(dModel)
  const envOff = (process.env.CURTIS ?? '').trim().toLowerCase() === 'off'
  const envName = (key: string) => `CURTIS_${key.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}`
  const hits = usage.limitHits.reduce((s, l) => s + l.count, 0)

  return (
    <>
      <BackLink href="/portal/admin/ai/">AI review</BackLink>
      <PageHeader
        actions={
          <Link href="/portal/admin/ai/live/" className="text-[12px] font-medium text-adm-blue-bright hover:underline">
            Curtis Live usage
          </Link>
        }
        title="Crazy Curtis usage"
        help={{
          what: 'Crazy Curtis is the AI support helper on every admin page, and in the contractor portal. This page shows how much he is used, what he costs and what his tools did, and lets you turn him off or change his limits.',
          points: [
            'Usage and Tools & cards are the admin’s Curtis (staff). Contractors is the portal’s Curtis: contractors and their teams, with their own counts against the same limits.',
            'A day here is a UTC day (it starts at 7 or 8 p.m. Eastern), the same day his daily limits count.',
            'Tokens are how much the AI reads and writes. Cost is our estimate from the price list.',
            'When a limit is hit, that person (or everyone) gets the plain “Just file a ticket” form instead. Nothing is lost.',
            'The switch turns Curtis off for everyone at once. Changes apply within 15 seconds. It’s under Switch & limits.',
            'Today’s numbers are in the panel on the right (the Summary button on smaller screens).',
          ],
        }}
      />

      <PagePanel
        title="Crazy Curtis"
        help={{
          what: 'How much Curtis is used and costs today, and how often his limits stopped someone.',
          points: ['Today is a UTC day.', 'Limits hit counts the last 7 days.'],
        }}
      >
        <PanelStat
          hero
          label="Cost today"
          value={usd(everyone.costUsd)}
          sub={`${pctOf(everyone.costUsd, limits.globalCostPerDayUsd)} of ${usd(limits.globalCostPerDayUsd)}`}
          help="What Curtis has cost today, for everyone, against the daily limit for everyone."
        />
        <PanelStat
          label="Right now"
          value={status.available ? 'On' : 'Off'}
          sub={status.available ? 'Staff can chat with him' : status.message}
          help="Whether staff can chat with Curtis now. When he’s off, they get the plain ticket form. The switch is under Switch & limits."
        />
        <PanelStat label="Tokens today" value={num(everyone.tokens)} sub={`${pctOf(everyone.tokens, limits.globalTokensPerDay)} of the limit`} help="How much AI reading and writing everyone used today, against the daily limit." />
        <PanelStat label="People today" value={num(usage.today.length)} help="How many staff members chatted with Curtis today." />
        <PanelStat
          label="Contractors today"
          value={usd(portalEveryone.costUsd)}
          sub={`${num(portal.today.length)} ${portal.today.length === 1 ? 'account' : 'accounts'} · ${portalStatus.available ? 'portal chat on' : 'portal chat off'}`}
          help="What the contractor portal’s Curtis has cost today, for every contractor together, and how many portal accounts chatted with him. Details are under Contractors."
        />
        <PanelStat
          label="Limits hit"
          value={num(hits)}
          sub="last 7 days"
          help="How many times someone was stopped by a limit in the last 7 days. Each one got the ticket form or was asked to wait."
        />
        <PanelBreakdown
          title="Which limits"
          help="Which limits stopped someone, and how often."
          rows={usage.limitHits.map((l) => ({ label: l.limit.replace(/_/g, ' '), value: l.count, display: num(l.count) }))}
          empty="No limits were hit."
        />
        <PanelNote>Cost is our estimate from the price list.</PanelNote>
      </PagePanel>

      <PageBox
        icon={<Bot />}
        tabsLabel="Crazy Curtis usage parts"
        views={[
          {
            id: 'usage',
            label: 'Usage',
            icon: <Users />,
            title: 'Usage',
            meta: `${num(usage.today.length)} ${usage.today.length === 1 ? 'person' : 'people'} today`,
            help: { what: 'How much Curtis is used and what it costs: today for each person, and each of the last 7 days.', points: ['A day is a UTC day.'] },
            content: (
              <>
                <BoxSection title="Today, per person" meta="UTC day" flush help="Each staff member’s messages, AI use and cost today, against their own daily limits.">
                  {usage.today.length ? (
                    <Table>
                      <THead>
                        <Th>Person</Th>
                        <Th align="right">Messages</Th>
                        <Th align="right">Tokens</Th>
                        <Th align="right" help="The chat’s cost plus the quick decisions (sorting messages and tickets).">
                          Cost
                        </Th>
                        <Th align="right" help="The larger of their share of the daily token limit and of the daily cost limit.">
                          Of their limit
                        </Th>
                      </THead>
                      <TBody>
                        {usage.today.map((p) => (
                          <Tr key={p.email}>
                            <Td>{p.email}</Td>
                            <Td align="right">{num(p.messages)}</Td>
                            <Td align="right">{num(p.tokens)}</Td>
                            <Td align="right">{usd(p.costUsd + p.decisionsCostUsd)}</Td>
                            <Td align="right">{pctOf(Math.max(p.tokens / limits.userTokensPerDay, (p.costUsd + p.decisionsCostUsd) / limits.userCostPerDayUsd), 1)}</Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  ) : (
                    <Empty>Nobody has chatted with Curtis today.</Empty>
                  )}
                </BoxSection>

                <BoxSection title="The last 7 days" flush help="Messages, AI use and cost per day.">
                  {usage.days.length ? (
                    <Table>
                      <THead>
                        <Th>Day</Th>
                        <Th align="right">People</Th>
                        <Th align="right">Messages</Th>
                        <Th align="right">Tokens</Th>
                        <Th align="right">Chat cost</Th>
                      </THead>
                      <TBody>
                        {usage.days.map((d) => (
                          <Tr key={d.day}>
                            <Td>{d.day}</Td>
                            <Td align="right">{num(d.people)}</Td>
                            <Td align="right">{num(d.messages)}</Td>
                            <Td align="right">{num(d.tokens)}</Td>
                            <Td align="right">{usd(d.costUsd)}</Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  ) : (
                    <Empty>No chats in the last 7 days.</Empty>
                  )}
                </BoxSection>
              </>
            ),
          },
          {
            id: 'tools',
            label: 'Tools & cards',
            icon: <Wrench />,
            title: 'Tools & cards',
            meta: 'last 7 days',
            help: {
              what: 'What Curtis’s lookups, actions and quick decisions did in the last 7 days, and the last cards he asked someone to confirm.',
              points: ['Lookups, actions and decisions: what each tool did, from the audit log.', 'Latest cards: what Curtis asked someone to confirm, and what they pressed.'],
            },
            content: (
              <>
                <BoxSection
                  title="Lookups, actions and decisions"
                  meta="last 7 days"
                  flush
                  help={{
                    what: 'Everything Curtis’s tools and quick decisions did, from the audit log.',
                    points: [
                      'ok: a lookup ran. proposed: he showed a card. confirmed / cancelled: what the person pressed.',
                      'denied: the person’s role can’t do it. blocked: the check before an action found they didn’t ask for it.',
                      'invalid: the AI sent something unusable. capped: too many lookups for one message. timeout / error: it failed.',
                      'decisions:… rows are the quick decisions (sorting a message, a ticket, the check before an action).',
                    ],
                  }}
                >
                  {usage.auditMissing ? (
                    <Empty>The audit table isn’t set up yet (migration 059). Tool calls are logged to the server log until it is.</Empty>
                  ) : usage.tools.length ? (
                    <Table>
                      <THead>
                        <Th>Tool</Th>
                        <Th>Outcomes</Th>
                        <Th align="right">Average time</Th>
                      </THead>
                      <TBody>
                        {usage.tools.map((t) => (
                          <Tr key={t.tool}>
                            <Td className="font-medium text-adm-ink">{t.tool}</Td>
                            <Td className="whitespace-normal">
                              <span className="flex flex-wrap gap-1">
                                {OUTCOMES.filter((o) => t.outcomes[o]).map((o) => (
                                  <Badge
                                    key={o}
                                    tone={o === 'ok' || o === 'confirmed' ? 'good' : o === 'proposed' || o === 'cancelled' ? 'neutral' : o === 'denied' || o === 'blocked' || o === 'capped' ? 'warn' : 'bad'}
                                  >
                                    {o} {t.outcomes[o]}
                                  </Badge>
                                ))}
                              </span>
                            </Td>
                            <Td align="right">{t.avgMs == null ? '—' : `${(t.avgMs / 1000).toFixed(1)}s`}</Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  ) : (
                    <Empty>No tool calls in the last 7 days.</Empty>
                  )}
                </BoxSection>

                <BoxSection title="Latest cards" flush help="The last things Curtis asked someone to confirm, and what they pressed.">
                  {usage.actions.length ? (
                    <Table>
                      <THead>
                        <Th>When</Th>
                        <Th>Who</Th>
                        <Th>Card</Th>
                        <Th>Status</Th>
                      </THead>
                      <TBody>
                        {usage.actions.map((a) => (
                          <Tr key={a.id}>
                            <Td muted>{dateTime(a.at)}</Td>
                            <Td>{a.who}</Td>
                            <Td>{a.title}</Td>
                            <Td>
                              <Badge tone={a.status === 'done' ? 'good' : a.status === 'blocked' || a.status === 'failed' ? 'bad' : 'neutral'}>{a.status}</Badge>
                            </Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  ) : (
                    <Empty>No cards yet.</Empty>
                  )}
                </BoxSection>
              </>
            ),
          },
          {
            id: 'contractors',
            label: 'Contractors',
            icon: <HardHat />,
            title: 'Contractors',
            meta: `${num(portal.today.length)} ${portal.today.length === 1 ? 'account' : 'accounts'} today · ${portalStatus.available ? 'on' : 'off'}`,
            help: {
              what: 'Crazy Curtis in the contractor portal: how much contractors and their teams use him, what it costs, what his lookups did, and the requests he offered to send.',
              points: [
                'A day is a UTC day. Each person is shown by their portal account’s email.',
                'He uses the same limits as the admin’s Curtis, counted apart: contractors can’t use up the staff’s share, or the other way round.',
                'CURTIS_PORTAL=off in Vercel turns off only the portal’s chat (contractors still get the plain request form). The switch under Switch & limits turns off both.',
                'Crazy Seal staff using a portal with View as are counted under the account they opened.',
              ],
            },
            content: (
              <>
                <KV
                  className="[&>div]:px-4 @lg:[&>div]:px-6"
                  rows={[
                    ['Right now', portalStatus.available ? <Badge key="s" tone="good">On</Badge> : <span key="s" className="text-adm-gold-text">{portalStatus.message}</span>],
                    ['Chat model', `${assistantSettings('dealer').model} · ${assistantSettings('dealer').effort} effort (AI_DEALER_MODEL)`],
                    ['Portal switch', portalEnvOff ? 'CURTIS_PORTAL=off is set in Vercel' : 'On (set CURTIS_PORTAL=off in Vercel to turn off only the portal’s chat)'],
                    ['Cost today', `${usd(portalEveryone.costUsd)} · ${num(portalEveryone.tokens)} tokens`],
                  ]}
                />
                <BoxSection title="Today, per account" meta="UTC day" flush help="Each portal account’s messages, AI use and cost today, against their own daily limits.">
                  {portal.today.length ? (
                    <Table>
                      <THead>
                        <Th>Account</Th>
                        <Th align="right">Messages</Th>
                        <Th align="right">Tokens</Th>
                        <Th align="right" help="The chat’s cost plus the quick decisions (sorting messages, the check before a request).">
                          Cost
                        </Th>
                        <Th align="right" help="The larger of their share of the daily token limit and of the daily cost limit.">
                          Of their limit
                        </Th>
                      </THead>
                      <TBody>
                        {portal.today.map((p) => (
                          <Tr key={p.email}>
                            <Td>{p.email}</Td>
                            <Td align="right">{num(p.messages)}</Td>
                            <Td align="right">{num(p.tokens)}</Td>
                            <Td align="right">{usd(p.costUsd + p.decisionsCostUsd)}</Td>
                            <Td align="right">{pctOf(Math.max(p.tokens / limits.userTokensPerDay, (p.costUsd + p.decisionsCostUsd) / limits.userCostPerDayUsd), 1)}</Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  ) : (
                    <Empty>No contractor has chatted with Curtis today.</Empty>
                  )}
                </BoxSection>

                <BoxSection title="The last 7 days" flush help="Messages, AI use and cost per day, in the contractor portal.">
                  {portal.days.length ? (
                    <Table>
                      <THead>
                        <Th>Day</Th>
                        <Th align="right">Accounts</Th>
                        <Th align="right">Messages</Th>
                        <Th align="right">Tokens</Th>
                        <Th align="right">Chat cost</Th>
                      </THead>
                      <TBody>
                        {portal.days.map((d) => (
                          <Tr key={d.day}>
                            <Td>{d.day}</Td>
                            <Td align="right">{num(d.people)}</Td>
                            <Td align="right">{num(d.messages)}</Td>
                            <Td align="right">{num(d.tokens)}</Td>
                            <Td align="right">{usd(d.costUsd)}</Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  ) : (
                    <Empty>No contractor chats in the last 7 days.</Empty>
                  )}
                </BoxSection>

                <BoxSection
                  title="Lookups, requests and decisions"
                  meta="last 7 days"
                  flush
                  help="What the portal Curtis’s lookups (orders, warranties, quotes, roofs, training…), requests and quick decisions did, from the audit log. The outcome words are the same as under Tools & cards."
                >
                  {portal.auditMissing ? (
                    <Empty>The audit table isn’t set up yet (migration 059).</Empty>
                  ) : portal.tools.length ? (
                    <Table>
                      <THead>
                        <Th>Tool</Th>
                        <Th>Outcomes</Th>
                        <Th align="right">Average time</Th>
                      </THead>
                      <TBody>
                        {portal.tools.map((t) => (
                          <Tr key={t.tool}>
                            <Td className="font-medium text-adm-ink">{t.tool}</Td>
                            <Td className="whitespace-normal">
                              <span className="flex flex-wrap gap-1">
                                {OUTCOMES.filter((o) => t.outcomes[o]).map((o) => (
                                  <Badge
                                    key={o}
                                    tone={o === 'ok' || o === 'confirmed' ? 'good' : o === 'proposed' || o === 'cancelled' ? 'neutral' : o === 'denied' || o === 'blocked' || o === 'capped' ? 'warn' : 'bad'}
                                  >
                                    {o} {t.outcomes[o]}
                                  </Badge>
                                ))}
                              </span>
                            </Td>
                            <Td align="right">{t.avgMs == null ? '—' : `${(t.avgMs / 1000).toFixed(1)}s`}</Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  ) : (
                    <Empty>No lookups or requests in the last 7 days.</Empty>
                  )}
                </BoxSection>

                <BoxSection title="Latest request cards" flush help="The last requests (and replies) Curtis offered to send to the Crazy Seal team for a contractor, and what they pressed.">
                  {portal.actions.length ? (
                    <Table>
                      <THead>
                        <Th>When</Th>
                        <Th>Account</Th>
                        <Th>Card</Th>
                        <Th>Status</Th>
                      </THead>
                      <TBody>
                        {portal.actions.map((a) => (
                          <Tr key={a.id}>
                            <Td muted>{dateTime(a.at)}</Td>
                            <Td>{a.who}</Td>
                            <Td>{a.title}</Td>
                            <Td>
                              <Badge tone={a.status === 'done' ? 'good' : a.status === 'blocked' || a.status === 'failed' ? 'bad' : 'neutral'}>{a.status}</Badge>
                            </Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  ) : (
                    <Empty>No request cards yet.</Empty>
                  )}
                </BoxSection>
              </>
            ),
          },
          {
            id: 'controls',
            label: 'Switch & limits',
            icon: <Power />,
            title: 'Switch & limits',
            meta: status.available ? 'Curtis is on' : 'Curtis is off',
            help: {
              what: 'The switch that turns Curtis off for everyone, and every limit he has.',
              points: ['The switch saves as soon as you press it.', 'Change any limits, then press Save limits.'],
            },
            content: (
              <>
                <BoxSection
                  title="Switch"
                  flush
                  help="Turns Crazy Curtis off for everyone: staff get the plain ticket form instead, which needs no AI. Use it if he misbehaves or costs too much."
                >
                  <div className="px-1 @lg:px-3">
                    <CurtisSwitch
                      on={settings.switchOn}
                      locked={envOff ? 'CURTIS=off is set in Vercel, so he stays off until it’s removed.' : settings.saved ? null : 'Apply migration 059 to use this switch.'}
                    />
                  </div>
                  <KV
                    className="border-t border-adm-line [&>div]:px-4 @lg:[&>div]:px-6"
                    rows={[
                      ['Right now', status.available ? <Badge key="s" tone="good">On</Badge> : <span key="s" className="text-adm-gold-text">{status.message}</span>],
                      ['Chat model', `${chat.model} · ${chat.effort} effort (AI_STAFF_MODEL)`],
                      [
                        'Decisions',
                        `${dModel} via ${route.provider === 'gemini' ? 'Google (GEMINI_API_KEY): text, pictures and video' : route.provider === 'gateway' ? 'the Vercel AI Gateway: text and pictures' : 'OpenAI'}${route.configured ? '' : ' (not set up)'}`,
                      ],
                      ...(settings.updatedBy ? ([['Last changed', `${settings.updatedBy}, ${dateTime(settings.updatedAt)}`]] as [string, string][]) : []),
                    ]}
                  />
                </BoxSection>

                <BoxSection title="Limits" flush help="Every cut-off Curtis has. A number you type here wins over the default and over the CURTIS_… settings in Vercel.">
                  <LimitsForm
                    rows={(Object.keys(DEFAULT_LIMITS) as (keyof AgentLimits)[]).map((key) => ({
                      key,
                      label: LIMIT_LABELS[key],
                      effective: limits[key],
                      fallback: DEFAULT_LIMITS[key],
                      stored: typeof settings.stored[key] === 'number' ? (settings.stored[key] as number) : null,
                      env: process.env[envName(key)] ? envName(key) : null,
                      max: LIMIT_MAX[key] ?? null,
                      help: LIMIT_MAX[key] ? `${LIMIT_HELP[key]} Up to ${LIMIT_MAX[key].toLocaleString('en-US')}.` : LIMIT_HELP[key],
                    }))}
                  />
                </BoxSection>
              </>
            ),
          },
        ]}
      />
    </>
  )
}
