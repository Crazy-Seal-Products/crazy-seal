import { NextResponse } from 'next/server'
import { getProUser } from '@/lib/pro/auth'

/**
 * The portal's older support agent. Retired (2026-12-14): the Support page and the seal button in
 * the corner are one helper now, Crazy Curtis (/api/portal/curtis/chat, src/lib/agent/dealer), so
 * nobody can start or carry on a chat with the old agent. Its past chats stay readable under
 * Support › Recent chats (/api/pro/support/chats/<id>).
 */
export async function POST() {
  if (!(await getProUser())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json({ error: 'This chat has moved. Ask Crazy Curtis: tap the seal in the bottom-right corner.', moved: true }, { status: 410 })
}
