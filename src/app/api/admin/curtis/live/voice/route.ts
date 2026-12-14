import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { isConfigured } from '@/lib/ai/config'
import { writeAudit } from '@/lib/agent/audit'
import { curtisStatus } from '@/lib/agent/limits'
import { staffActor } from '@/lib/agent/staff/agent'
import { LIVE_AGENT_ID, LIVE_NAME, liveSettings } from '@/lib/agent/live/config'
import { cleanWork, describeWork, RECORD_SECTIONS } from '@/lib/agent/live/work'
import { cleanRecent, VOICE_MIN_SECONDS, VOICE_SAMPLE_RATE, VOICE_SOCKET_URL } from '@/lib/agent/live/voice'
import { buildVoiceInstructions } from '@/lib/agent/live/voice-prompt'
import { adminCapabilities } from '@/lib/agent/live/admin-tools'
import { gatewayCredential, mintVoicePass, openVoiceTicket, signVoiceTicket, voiceConfig, voiceSecondsToday } from '@/lib/agent/live/voice-session'
import { roleLabel } from '@/lib/portal/admin/sections'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'
import { hit } from '@/lib/security/rate-limit'

/**
 * Starts a voice conversation with Curtis Live (src/lib/agent/live/voice.ts): checks the person and
 * today's minutes, makes a single-use gateway pass for GPT-Live, and answers with what the page
 * sends first (session.start: the model, his voice, his instructions with the board as it is) and
 * the conversation's signed ticket for reporting minutes (./usage). The first minute is counted at
 * once. Two tabs can each hold a conversation; each is held to what was left when it started. Any signed-in staff member,
 * from this site only. The work itself still goes through /api/admin/curtis/live, with its checks.
 */

export const maxDuration = 15

const STARTS_PER_HOUR = 20

const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return json({ error: CROSS_ORIGIN }, 403)
  const actor = await staffActor()
  if (!actor) return json({ error: 'Your session ended. Sign in again.' }, 401)

  const cfg = voiceConfig()
  if (!cfg.on) return json({ error: `Talking out loud with ${LIVE_NAME} is switched off. Talk or type to him instead.`, code: 'off' }, 503)
  const status = await curtisStatus()
  if (!status.available) return json({ error: `${LIVE_NAME} is switched off right now. The pages’ own buttons still work.`, code: status.reason }, 503)
  // His back office does the work: without its model there's nothing for the voice to hand off to.
  if (!isConfigured(liveSettings().model)) return json({ error: `${LIVE_NAME} can’t reach his AI right now. The pages’ own buttons still work.`, code: 'not_configured' }, 503)
  const cred = await gatewayCredential()
  if (!cred) return json({ error: `Talking out loud isn’t set up here yet. Talk or type to ${LIVE_NAME} instead.`, code: 'not_configured' }, 503)

  const who = actor.email
  if ((await hit('curtis-voice-start', who, 3600)) > STARTS_PER_HOUR) {
    return json({ error: 'That’s a lot of conversations in an hour. Give it a few minutes, or type to him.', code: 'rate_limited' }, 429)
  }
  const used = await voiceSecondsToday(who)
  const personLeft = cfg.personSecondsPerDay - used.person
  const siteLeft = cfg.siteSecondsPerDay - used.site
  if (personLeft < VOICE_MIN_SECONDS) {
    return json({ error: `You’ve used today’s ${Math.round(cfg.personSecondsPerDay / 60)} minutes of talking with ${LIVE_NAME}. Talk or type to him instead: the microphone in the box still works.`, code: 'person_day' }, 429)
  }
  if (siteLeft < VOICE_MIN_SECONDS) {
    console.error('[curtis-voice] the site-wide minutes for today are used up')
    return json({ error: `Talking out loud is paused for today. Talk or type to ${LIVE_NAME} instead.`, code: 'site_day' }, 429)
  }
  const maxSeconds = Math.floor(Math.min(cfg.sessionSeconds, personLeft, siteLeft))

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const now = new Date()
  const instructions = buildVoiceInstructions({
    firstName: actor.name.split(/\s+/)[0] ?? '',
    role: roleLabel(actor.role),
    today: now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' }),
    board: describeWork(cleanWork(body?.work, actor.sections)),
    maxMinutes: Math.max(1, Math.round(maxSeconds / 60)),
    lookups: Object.values(RECORD_SECTIONS).filter((s) => actor.sections.includes(s)),
    activity: actor.sections.includes('orders') || actor.sections.includes('applications') || actor.sections.includes('leads'),
    canQuotes: actor.sections.includes('quotes'),
    canLeads: actor.sections.includes('leads'),
    recent: cleanRecent(body?.recent),
    more: adminCapabilities(actor),
  })

  let pass: { token: string; expiresAt: number | null }
  try {
    pass = await mintVoicePass(cfg.model, cred)
  } catch (err) {
    // The gateway's own words stay in the server log; the person gets a plain message.
    console.error('[curtis-voice] the gateway refused a pass', cred.method, err instanceof Error ? err.message : err)
    return json({ error: `${LIVE_NAME} couldn’t pick up just now. Try again in a moment, or type to him.` }, 502)
  }

  // Its first minute is counted now: starting is never free, even if the page never reports.
  const ticket = await openVoiceTicket({ id: randomUUID(), email: who, startedAt: now.getTime(), maxSeconds })
  await writeAudit([{ agent: LIVE_AGENT_ID, conversationId: null, actor, tool: 'voice', risk: null, outcome: 'ok', detail: `started ${ticket.id}: up to ${Math.round(maxSeconds / 60)} min, ${cfg.model}, voice ${cfg.voice}`, model: cfg.model }])
  return json({
    session: signVoiceTicket(ticket),
    token: pass.token,
    expiresAt: pass.expiresAt,
    socketUrl: VOICE_SOCKET_URL,
    maxSeconds,
    start: {
      model: cfg.model,
      store: false,
      delegation: { type: 'client' },
      audio: { format: { type: 'audio/pcm', rate: VOICE_SAMPLE_RATE }, output: { voice: cfg.voice } },
      instructions,
    },
  })
}
