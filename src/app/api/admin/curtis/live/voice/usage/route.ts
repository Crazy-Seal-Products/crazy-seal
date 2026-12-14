import { NextRequest, NextResponse } from 'next/server'
import { writeAudit } from '@/lib/agent/audit'
import { staffActor } from '@/lib/agent/staff/agent'
import { LIVE_AGENT_ID } from '@/lib/agent/live/config'
import { chargeVoice, readVoiceTicket, signVoiceTicket, voiceConfig } from '@/lib/agent/live/voice-session'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'

/**
 * A voice conversation's minutes (src/lib/agent/live/voice-session.ts): the page reports the
 * seconds so far every 20 seconds and once at the end (sent so it lands even when the tab closes).
 * Only the conversation's owner, with its signed ticket; the seconds are held to the time that
 * really passed. Each answer carries the ticket re-signed with the new total, for the next report.
 * The last report is written to the audit log: the seconds counted against the limits (at least the
 * first minute), the seconds it really ran ("used"), and what those cost.
 */

export const maxDuration = 10

const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
const REASONS = new Set(['ended', 'time_limit', 'idle', 'connection_lost', 'left_page', 'start_failed', 'error', 'new_conversation'])

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return json({ error: CROSS_ORIGIN }, 403)
  const actor = await staffActor()
  if (!actor) return json({ error: 'Your session ended. Sign in again.' }, 401)
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const ticket = readVoiceTicket(body?.session, actor.email)
  if (!ticket) return json({ error: 'That conversation isn’t yours, or it ended long ago.' }, 403)

  const { ticket: next, total, used, costUsd } = await chargeVoice(ticket, body?.seconds)
  if (body?.final === true) {
    const reason = typeof body.reason === 'string' && REASONS.has(body.reason) ? body.reason : 'ended'
    const error = typeof body.error === 'string' ? ` (${body.error.slice(0, 160)})` : ''
    await writeAudit([{ agent: LIVE_AGENT_ID, conversationId: null, actor, tool: 'voice', risk: null, outcome: reason === 'start_failed' || reason === 'error' ? 'failed' : 'ok', detail: `ended ${ticket.id}: ${reason}, ${total} s, used ${used} s${error}`, model: voiceConfig().model, costUsd }])
  }
  return json({ ok: true, seconds: total, session: signVoiceTicket(next) })
}
