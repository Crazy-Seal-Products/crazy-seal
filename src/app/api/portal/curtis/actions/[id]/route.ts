import { NextRequest, NextResponse } from 'next/server'
import { decideAction } from '@/lib/agent/registry'
import { recordCardOutcome } from '@/lib/agent/run'
import { writeAudit, type AuditEntry } from '@/lib/agent/audit'
import { getAction } from '@/lib/agent/actions'
import { CURTIS_DEALER, contractorActor } from '@/lib/agent/dealer/agent'
import { isDealerCurtisChat } from '@/lib/agent/dealer/prompt'
import { getConversation } from '@/lib/ai/store'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'

/**
 * Confirm or Cancel on one of the contractors' Crazy Curtis cards (sending a
 * request to the Crazy Seal team, a reply on one). The only way such a write
 * runs: the account that was asked, from this site, read fresh, on a card in
 * its own Curtis chat that is still waiting (see decideAction). Never one of
 * the admin's cards: those go through /api/admin/curtis/actions.
 */

export const maxDuration = 60

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: CROSS_ORIGIN }, { status: 403 })
  const actor = await contractorActor()
  if (!actor) return NextResponse.json({ error: 'Your session ended. Sign in again.' }, { status: 401 })
  const { id } = await params
  const body = (await request.json().catch(() => null)) as { decision?: unknown; edits?: unknown } | null
  const decision = body?.decision === 'confirm' || body?.decision === 'cancel' ? body.decision : null
  if (!decision) return NextResponse.json({ error: 'Confirm or cancel?' }, { status: 400 })
  const edits = body?.edits && typeof body.edits === 'object' && !Array.isArray(body.edits) ? (body.edits as Record<string, unknown>) : {}

  // Only this agent's cards, from this account's own Curtis chat (decideAction checks the email too).
  const row = await getAction(id)
  const chat = row?.conversation_id ? await getConversation(row.conversation_id) : null
  if (!row || row.agent !== CURTIS_DEALER.id || !chat || chat.pro_user_id !== actor.proUserId || !isDealerCurtisChat(chat)) {
    return NextResponse.json({ ok: false, error: 'That action wasn’t found.' }, { status: 404 })
  }

  const audits: AuditEntry[] = []
  const result = await decideAction({ tools: CURTIS_DEALER.tools, actor, actionId: id, decision, edits, onAudit: (e) => audits.push(e) })
  await writeAudit(audits)
  if (result.ok && result.row.conversation_id) {
    await recordCardOutcome(
      result.row.conversation_id,
      decision === 'cancel' ? `(The person pressed Cancel on “${result.card.title}”. Nothing was done.)` : `(The person confirmed “${result.card.title}”. Done: ${result.message})`,
    )
  }
  return result.ok
    ? NextResponse.json({ ok: true, card: result.card, message: result.message })
    : NextResponse.json({ ok: false, error: result.error, card: result.card ?? null }, { status: result.status })
}
