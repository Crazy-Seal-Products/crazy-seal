import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { decideAction } from '@/lib/agent/registry'
import { recordCardOutcome } from '@/lib/agent/run'
import { writeAudit, type AuditEntry } from '@/lib/agent/audit'
import { staffActor } from '@/lib/agent/staff/agent'
import { agentById } from '@/lib/agent/agents'
import { getAction } from '@/lib/agent/actions'
import { clearAdminCache } from '@/lib/portal/admin/cache'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'

/** The contractors' Curtis (src/lib/agent/dealer/agent.ts), named here without importing the portal's agent into the admin route. */
const CURTIS_DEALER_ID = 'curtis-dealer'

/**
 * Confirm or Cancel on one of Crazy Curtis's (or Curtis Live's) cards. The
 * only way a carded write runs: the person who was asked, from this site, with
 * their role read fresh, on a card that is still waiting (see decideAction).
 * A Curtis Live card that changed his work board (a quote sent) returns the
 * changed item as `work`.
 */

export const maxDuration = 60

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: CROSS_ORIGIN }, { status: 403 })
  const actor = await staffActor()
  if (!actor) return NextResponse.json({ error: 'Your session ended. Sign in again.' }, { status: 401 })
  const { id } = await params
  const body = (await request.json().catch(() => null)) as { decision?: unknown; edits?: unknown; attachments?: unknown; removedAttachments?: unknown } | null
  const decision = body?.decision === 'confirm' || body?.decision === 'cancel' ? body.decision : null
  if (!decision) return NextResponse.json({ error: 'Confirm or cancel?' }, { status: 400 })
  const edits = body?.edits && typeof body.edits === 'object' && !Array.isArray(body.edits) ? (body.edits as Record<string, unknown>) : {}
  // Pictures and videos added after the card appeared, and ones taken out of the tray since (only
  // tools that take them use these; see file_ticket's mergeEdits).
  if (Array.isArray(body?.attachments)) edits.attachments = body.attachments
  if (Array.isArray(body?.removedAttachments)) edits.removedAttachments = body.removedAttachments

  const audits: AuditEntry[] = []
  // The card's own agent's tools (the support Curtis's or Curtis Live's). A contractor's card is
  // confirmed only in the portal (/api/portal/curtis/actions).
  const row = await getAction(id)
  if (row?.agent === CURTIS_DEALER_ID) return NextResponse.json({ ok: false, error: 'That action wasn’t found.' }, { status: 404 })
  const agent = agentById(row?.agent ?? '')
  const result = await decideAction({ tools: agent.tools, actor, actionId: id, decision, edits, onAudit: (e) => audits.push(e) })
  await writeAudit(audits)
  if (result.ok && result.row.conversation_id) {
    await recordCardOutcome(
      result.row.conversation_id,
      decision === 'cancel' ? `(The person pressed Cancel on “${result.card.title}”. Nothing was done.)` : `(The person confirmed “${result.card.title}”. Done: ${result.message})`,
    )
  }
  if (result.ok && decision === 'confirm') {
    clearAdminCache()
    revalidatePath('/portal/admin', 'layout')
  }
  return result.ok
    ? NextResponse.json({ ok: true, card: result.card, message: result.message, work: result.work ?? null })
    : NextResponse.json({ ok: false, error: result.error, card: result.card ?? null }, { status: result.status })
}
