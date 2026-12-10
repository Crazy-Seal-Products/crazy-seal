import type { AgentDefinition } from '../run'
import { LIVE_AGENT_ID, LIVE_PROMPT_VERSION, liveSettings } from './config'
import { LIVE_PROMPT } from './prompt'
import { LIVE_TOOLS } from './tools'

/** Curtis Live's floors for the shared limits (limitsWithFloors). */
export const LIVE_LIMIT_FLOORS = {
  userMessagesPer5Min: 60,
  userMessagesPerDay: 800,
  globalMessagesPerHour: 3000,
  turnsPerChat: 250,
  // Turns with lookups run ~10–20k tokens: enough for the message floor (the $2 a day cost cap still holds).
  userTokensPerDay: 16_000_000,
  globalTokensPerDay: 160_000_000,
}

/**
 * Curtis Live (./config.ts): his own model settings (AI_LIVE_MODEL), prompt
 * and tools, and a work board. He gets every tool the person's role allows
 * on each message (no routing: building a quote needs lookups and actions
 * together), a few more tool rounds than the support Curtis, at least 10
 * tool calls a message, and higher message and token floors.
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
  // Hands-free, everything said is a message, and one quote takes several: higher floors than the
  // support chat's (the usage page's own values still win). gpt-6-luna turns are ~10k tokens, $0.001.
  limitFloors: LIVE_LIMIT_FLOORS,
}
