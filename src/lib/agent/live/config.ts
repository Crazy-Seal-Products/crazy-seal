import type { AssistantSettings, Effort } from '@/lib/ai/config'

/**
 * Curtis Live: the Crazy Curtis who does the work (docs/agents/architecture.md,
 * section 7b). Staff talk (or type) and he builds quotes, sends them when told,
 * logs calls and follow-ups and adds leads, with the work showing live beside
 * the conversation. The support Curtis in the corner stays as he is.
 *
 *   AI_LIVE_MODEL=gpt-6-luna   AI_LIVE_EFFORT=low
 *
 * The name is one constant (LIVE_NAME): change it here to rename him everywhere.
 */

export const LIVE_NAME = 'Curtis Live'
export const LIVE_AGENT_ID = 'curtis-live'

/** Bump when the prompt changes. Curtis Live's chats are told apart from the support Curtis's by it. */
export const LIVE_PROMPT_VERSION = 'curtis-live-2026-12-10.5'

export function isLiveChat(c: { prompt_version?: string | null }): boolean {
  return String(c.prompt_version ?? '').startsWith('curtis-live')
}

/**
 * The model for Curtis Live: quick, right tool calls matter more than long answers. Chosen on
 * 2026-12-10 from the gateway's OpenAI models with his real prompt and tools on six spoken-style
 * tasks (a quote, a messy transcript, a correction, a log with a follow-up day, a new lead, a spoken
 * yes to the send card), three runs each:
 *   gpt-6-luna      87/87 right, 3.9 s a turn (median), $0.0010 a turn
 *   gpt-5.6-luna    87/87, 4.4 s, $0.0019
 *   gpt-5.4-mini    86/87, 3.6 s, $0.0067
 *   gpt-6.1-sol     87/87, 8.0 s, $0.0212
 *   gpt-6.1-terra   45/46 (saved a quote nobody asked to save), 33.5 s, $0.0116 (the support Curtis's)
 *   gpt-6.2-sol     45/46 (the same), 7.1 s, $0.0231
 */
export const DEFAULT_LIVE_MODEL = 'gpt-6-luna'
const DEFAULT_LIVE_EFFORT: Effort = 'low'

const EFFORTS: Effort[] = ['low', 'medium', 'high']

export function liveSettings(): AssistantSettings {
  const effort = process.env.AI_LIVE_EFFORT?.trim().toLowerCase() as Effort | undefined
  return {
    model: process.env.AI_LIVE_MODEL?.trim() || DEFAULT_LIVE_MODEL,
    effort: effort && EFFORTS.includes(effort) ? effort : DEFAULT_LIVE_EFFORT,
    maxTokens: 2500,
  }
}
