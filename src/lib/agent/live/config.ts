import type { AssistantSettings, Effort } from '@/lib/ai/config'

/**
 * Curtis Live: the Crazy Curtis who does the work (docs/agents/architecture.md,
 * section 8). Staff talk (or type) and he builds quotes, sends them when told,
 * logs calls and follow-ups and adds leads, with the work showing live beside
 * the conversation. The support Curtis in the corner stays as he is.
 *
 *   AI_LIVE_MODEL=gpt-6.1-terra   AI_LIVE_EFFORT=low
 *
 * The name is one constant (LIVE_NAME): change it here to rename him everywhere.
 */

export const LIVE_NAME = 'Curtis Live'
export const LIVE_AGENT_ID = 'curtis-live'

/** Bump when the prompt changes. Curtis Live's chats are told apart from the support Curtis's by it. */
export const LIVE_PROMPT_VERSION = 'curtis-live-2026-12-10.1'

export function isLiveChat(c: { prompt_version?: string | null }): boolean {
  return String(c.prompt_version ?? '').startsWith('curtis-live')
}

/** The model for Curtis Live: quick tool calls matter more than long answers. */
export const DEFAULT_LIVE_MODEL = 'gpt-6.1-terra'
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
