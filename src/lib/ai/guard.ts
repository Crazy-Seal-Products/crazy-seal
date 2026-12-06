import { createHmac, timingSafeEqual } from 'node:crypto'
import type { NextRequest } from 'next/server'
import { passesTurnstile } from '@/lib/turnstile'

/** Turnstile for starting a site chat (skipped in local development only, see passesTurnstile). */
export async function passesHumanCheck(token: string | null | undefined, request: NextRequest): Promise<boolean> {
  return passesTurnstile(token, request)
}

/**
 * Protection for the public site chat. A visitor passes Turnstile once to
 * start a chat; the server then hands back a token signed for that chat id,
 * which the widget sends with every later message. The chat routes also cap
 * how fast one IP can send (src/lib/security/rate-limit.ts).
 */

function key(): Buffer {
  return createHmac('sha256', process.env.SUPABASE_SECRET_KEY ?? 'dev-only').update('cs-site-chat:v1').digest()
}

export function chatToken(conversationId: string): string {
  return createHmac('sha256', key()).update(conversationId).digest('base64url')
}

export function verifyChatToken(conversationId: string, token: string | undefined | null): boolean {
  if (!token) return false
  const expected = Buffer.from(chatToken(conversationId))
  const given = Buffer.from(token)
  return expected.length === given.length && timingSafeEqual(expected, given)
}
