import type { AgentDefinition } from './run'
import { CURTIS_STAFF } from './staff/agent'
import { CURTIS_LIVE } from './live/agent'

/** Every agent by its id (a card's agent_actions.agent): the support Curtis unless it's Curtis Live's. */
export function agentById(id: string): AgentDefinition {
  return id === CURTIS_LIVE.id ? CURTIS_LIVE : CURTIS_STAFF
}
