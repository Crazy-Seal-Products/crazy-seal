import { after, NextRequest, NextResponse } from 'next/server'
import { getProUser } from '@/lib/pro/auth'
import { NO_ACCOUNT_ID } from '@/lib/pro/view-as'
import { assistantOpen, assistantSettings, MAX_USER_CHARS } from '@/lib/ai/config'
import { SUPPORT_PHONE } from '@/lib/pro/config'
import { chatResponse, titleFrom } from '@/lib/ai/chat'
import { overLimit } from '@/lib/security/rate-limit'
import { createConversation, getConversation, pruneDealerChats } from '@/lib/ai/store'
import { dealerTools } from '@/lib/ai/tools'

/** A message to the Pro Hub support agent. Starts a chat when no conversationId is given. */

export const maxDuration = 120

export async function POST(request: NextRequest) {
  const user = await getProUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  // A base view (View as of someone with no account) has no account to keep the chat under.
  if (user.id === NO_ACCOUNT_ID) {
    return NextResponse.json({ error: `This portal has no account yet, so chats can’t be saved. Use “Ask the team”, or call ${SUPPORT_PHONE}.` }, { status: 400 })
  }
  if (!assistantOpen('dealer')) {
    return NextResponse.json({ error: `The support agent isn’t switched on. Use “Ask the team”, or call ${SUPPORT_PHONE}.` }, { status: 403 })
  }
  if (await overLimit('pro-chat', `user:${user.id}`, { max: 30, windowSeconds: 5 * 60 })) {
    return NextResponse.json({ error: 'You’re sending messages too quickly. Please wait a minute.' }, { status: 429 })
  }

  const body = (await request.json().catch(() => null)) as { conversationId?: string; message?: string } | null
  const message = body?.message?.trim() ?? ''
  if (!message) return NextResponse.json({ error: 'Type a message first.' }, { status: 400 })
  if (message.length > MAX_USER_CHARS) return NextResponse.json({ error: `Please keep messages under ${MAX_USER_CHARS} characters.` }, { status: 400 })

  let conversation
  if (body?.conversationId) {
    conversation = await getConversation(body.conversationId)
    if (!conversation || conversation.assistant !== 'dealer' || conversation.pro_user_id !== user.id) {
      return NextResponse.json({ error: 'Chat not found' }, { status: 404 })
    }
  } else {
    conversation = await createConversation({
      assistant: 'dealer',
      title: titleFrom(message),
      model: assistantSettings('dealer').model,
      proUserId: user.id,
    })
    const proId = user.id
    after(() => pruneDealerChats(proId).catch((err) => console.error('[pro-chat] prune failed', err)))
  }

  const id = conversation.id
  const who = [user.business_name, user.display_name].filter(Boolean).join(' / ') || user.email
  return chatResponse('dealer', conversation, message, {
    tools: dealerTools(user, () => id),
    extraContext: `<dealer>Signed in as ${who}</dealer>`,
  })
}
