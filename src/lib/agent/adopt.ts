import type { ChatTool } from '@/lib/ai/providers'
import type { Actor, AgentTool, ToolFamily } from './types'

/**
 * Brings an existing assistant lookup (a ChatTool from src/lib/ai/tools.ts)
 * into the registry unchanged: its own run() does the work, the registry
 * adds the permission check, the time limit, the cap and the audit. This is
 * how the staff lookups are reused today, and how the dealer tools and the
 * customer site's tools (brief 6's order lookup included) join later.
 *
 * Only read tools are adopted as they are. A tool that changes something
 * (the dealer's open_support_request) needs a propose() and an execute()
 * before it can be an agent tool.
 */
export function fromChatTool(tool: ChatTool, opts: { family: ToolFamily; allowed: (actor: Actor) => boolean; label?: string }): AgentTool {
  return {
    name: tool.name,
    description: tool.description,
    family: opts.family,
    risk: 'read',
    parameters: tool.parameters,
    // The tool checks its own input, as it always has.
    parse: (raw) => (raw && typeof raw === 'object' ? raw : {}),
    allowed: opts.allowed,
    run: (_actor, input) => tool.run(input),
    label: opts.label,
  }
}
