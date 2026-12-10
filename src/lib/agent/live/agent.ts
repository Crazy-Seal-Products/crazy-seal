import type { AgentDefinition } from '../run'
import { LIVE_AGENT_ID, LIVE_PROMPT_VERSION, liveSettings } from './config'
import { LIVE_PROMPT } from './prompt'
import { LIVE_TOOLS } from './tools'

/**
 * Curtis Live (./config.ts): his own model settings (AI_LIVE_MODEL), prompt
 * and tools, and a work board. He gets every tool the person's role allows
 * on each message (no routing: building a quote needs lookups and actions
 * together), a few more tool rounds than the support Curtis, and at least 10
 * tool calls a message.
 */
export const CURTIS_LIVE: AgentDefinition = {
  id: LIVE_AGENT_ID,
  assistant: 'staff',
  settings: liveSettings,
  system: LIVE_PROMPT,
  promptVersion: LIVE_PROMPT_VERSION,
  tools: LIVE_TOOLS,
  dealerKnowledge: true,
  route: false,
  maxToolRounds: 6,
  minToolCallsPerTurn: 10,
  live: true,
}
