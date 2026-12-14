import { getViewerState } from '@/lib/contractor/viewer'
import { onboardingHold } from '@/lib/onboarding/hold'
import { getViewAs } from '@/lib/pro/view-as'
import type { AgentDefinition } from '../run'
import type { ContractorActor } from '../types'
import { CURTIS_DEALER_PROMPT, CURTIS_DEALER_PROMPT_VERSION } from './prompt'
import { DEALER_TOOLS } from './tools'

/**
 * Crazy Curtis for contractors (docs/agents/architecture.md, section 7): the
 * round seal button in the contractor portal. The dealer assistant's model
 * settings (AI_DEALER_MODEL), his own prompt and tools, and his own limits'
 * counters ('curtis-dealer'), apart from the staff Curtis's.
 */
export const CURTIS_DEALER: AgentDefinition<ContractorActor> = {
  id: 'curtis-dealer',
  assistant: 'dealer',
  system: CURTIS_DEALER_PROMPT,
  promptVersion: CURTIS_DEALER_PROMPT_VERSION,
  tools: DEALER_TOOLS,
  dealerKnowledge: true,
  ticketsGoTo: 'the Crazy Seal team',
}

/**
 * The signed-in portal account as an actor, read fresh for this request from
 * getViewerState(), the read every portal page makes: their company and role,
 * or the personal portal. Null when signed out. In a View as, the staff member
 * behind it is named.
 */
export async function contractorActor(): Promise<ContractorActor | null> {
  const state = await getViewerState()
  if (state.status === 'signed_out') return null
  const account = state.status === 'ok' ? state.viewer : state.account
  const viewer = state.status === 'ok' ? state.viewer : null
  // A company that turned this account's access off: the personal portal, without the role's pages.
  const role = viewer?.role ?? null
  const viewAs = account.viewAs ? await getViewAs() : null
  // Held at Get started: Curtis points them there rather than at pages that would send them back.
  const held = viewer ? await onboardingHold(viewer).catch(() => false) : false
  return {
    kind: 'contractor',
    email: account.email.toLowerCase(),
    name: account.name,
    role: `contractor:${role ?? 'personal'}`,
    contractorRole: role,
    proUserId: account.proUserId,
    account,
    viewer,
    viewAs: viewAs ? { adminEmail: viewAs.admin.email.toLowerCase(), adminName: viewAs.admin.name || viewAs.admin.email } : null,
    held,
  }
}
