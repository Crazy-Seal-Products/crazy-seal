import type { Metadata } from 'next'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { dateTime, num } from '@/lib/portal/admin/format'
import { assistantSettings } from '@/lib/ai/config'
import { decisionRoute, decisionsModel } from '@/lib/ai/decisions'
import { agentSettings, curtisStatus, DEFAULT_LIMITS, LIMIT_LABELS, LIMIT_MAX, usageToday, type AgentLimits } from '@/lib/agent/limits'
import { curtisUsage } from '@/lib/agent/usage'
import { BackLink, Badge, Empty, KV, PageHeader, Panel, Stat, StatGrid, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'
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
 * for everyone and every limit.
 */
export default async function CurtisUsagePage() {
  await requirePortalAdmin('ai_review')
  const [usage, settings, status, everyone] = await Promise.all([curtisUsage(), agentSettings(), curtisStatus(), usageToday('curtis-staff', 'all')])
  const { limits } = settings
  const chat = assistantSettings('staff')
  const dModel = decisionsModel()
  const route = decisionRoute(dModel)
  const envOff = (process.env.CURTIS ?? '').trim().toLowerCase() === 'off'
  const envName = (key: string) => `CURTIS_${key.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}`

  return (
    <>
      <BackLink href="/portal/admin/ai/">AI review</BackLink>
      <PageHeader
        title="Crazy Curtis usage"
        description="How much the staff support helper is used, what it costs, what his tools did, and his limits and switch."
        help={{
          what: 'Crazy Curtis is the AI support helper on every admin page. This page shows his use and cost, and lets you turn him off or change his limits.',
          points: [
            'A day here is a UTC day (it starts at 7 or 8 p.m. Eastern), the same day his daily limits count.',
            'Tokens are how much the AI reads and writes. Cost is our estimate from the price list.',
            'When a limit is hit, that person (or everyone) gets the plain “Just file a ticket” form instead. Nothing is lost.',
            'The switch turns Curtis off for everyone at once. Changes apply within 15 seconds.',
          ],
        }}
      >
        <StatGrid>
          <Stat hero label="Cost today" value={usd(everyone.costUsd)} sub={`${pctOf(everyone.costUsd, limits.globalCostPerDayUsd)} of ${usd(limits.globalCostPerDayUsd)}`} help="What Curtis has cost today, for everyone, against the daily limit for everyone." />
          <Stat label="Tokens today" value={num(everyone.tokens)} tone="info" sub={`${pctOf(everyone.tokens, limits.globalTokensPerDay)} of the limit`} help="How much AI reading and writing everyone used today, against the daily limit." />
          <Stat label="People today" value={num(usage.today.length)} tone="info" help="How many staff members chatted with Curtis today." />
          <Stat label="Limits hit" value={num(usage.limitHits.reduce((s, l) => s + l.count, 0))} tone="info" sub="last 7 days" help="How many times someone was stopped by a limit in the last 7 days. Each one got the ticket form or was asked to wait." />
        </StatGrid>
      </PageHeader>

      <div className="grid gap-2 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="grid min-w-0 content-start gap-2">
          <Panel title="Today, per person" tone="sales" meta="UTC day" help="Each staff member’s messages, AI use and cost today, against their own daily limits.">
            {usage.today.length ? (
              <Table>
                <THead>
                  <Th>Person</Th>
                  <Th align="right">Messages</Th>
                  <Th align="right">Tokens</Th>
                  <Th align="right" help="The chat’s cost plus the quick decisions (sorting messages and tickets).">Cost</Th>
                  <Th align="right" help="The larger of their share of the daily token limit and of the daily cost limit.">Of their limit</Th>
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
          </Panel>

          <Panel title="The last 7 days" help="Messages, AI use and cost per day.">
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
          </Panel>

          <Panel
            title="Lookups, actions and decisions"
            meta="last 7 days"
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
                            <Badge key={o} tone={o === 'ok' || o === 'confirmed' ? 'good' : o === 'proposed' || o === 'cancelled' ? 'neutral' : o === 'denied' || o === 'blocked' || o === 'capped' ? 'warn' : 'bad'}>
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
          </Panel>

          <Panel title="Latest cards" help="The last things Curtis asked someone to confirm, and what they pressed.">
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
          </Panel>
        </div>

        <div className="grid content-start gap-2">
          <Panel title="Switch" tone="dealers" help="Turns Crazy Curtis off for everyone: staff get the plain ticket form instead, which needs no AI. Use it if he misbehaves or costs too much.">
            <CurtisSwitch
              on={settings.switchOn}
              locked={envOff ? 'CURTIS=off is set in Vercel, so he stays off until it’s removed.' : settings.saved ? null : 'Apply migration 059 to use this switch.'}
            />
            <div className="border-t border-adm-line">
              <KV
                rows={[
                  ['Right now', status.available ? <Badge key="s" tone="good">On</Badge> : <span key="s" className="text-adm-gold-text">{status.message}</span>],
                  ['Chat model', `${chat.model} · ${chat.effort} effort (AI_STAFF_MODEL)`],
                  ['Decisions', `${dModel} via ${route.provider === 'gemini' ? 'Google (GEMINI_API_KEY): text, pictures and video' : route.provider === 'gateway' ? 'the Vercel AI Gateway: text and pictures' : 'OpenAI'}${route.configured ? '' : ' (not set up)'}`],
                  ...(settings.updatedBy ? ([['Last changed', `${settings.updatedBy}, ${dateTime(settings.updatedAt)}`]] as [string, string][]) : []),
                ]}
              />
            </div>
          </Panel>

          <Panel title="Limits hit" meta="last 7 days" help="Which limits stopped someone, and how often.">
            {usage.limitHits.length ? (
              <KV rows={usage.limitHits.map((l) => [l.limit.replace(/_/g, ' '), num(l.count)] as [string, string])} />
            ) : (
              <Empty>No limits were hit.</Empty>
            )}
          </Panel>

          <Panel title="Limits" help="Every cut-off Curtis has. A number you type here wins over the default and over the CURTIS_… settings in Vercel.">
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
          </Panel>
        </div>
      </div>
    </>
  )
}
