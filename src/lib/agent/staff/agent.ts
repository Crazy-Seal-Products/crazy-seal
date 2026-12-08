import { getAdminSections, getPortalAdmin } from '@/lib/portal/admin/auth'
import type { AgentDefinition } from '../run'
import type { StaffActor } from '../types'
import { CURTIS_PROMPT_VERSION, CURTIS_STAFF_PROMPT } from './prompt'
import { STAFF_TOOLS } from './tools'

/** Crazy Curtis for staff: the staff assistant's model settings (AI_STAFF_MODEL), his own prompt and tools. */
export const CURTIS_STAFF: AgentDefinition = {
  id: 'curtis-staff',
  assistant: 'staff',
  system: CURTIS_STAFF_PROMPT,
  promptVersion: CURTIS_PROMPT_VERSION,
  tools: STAFF_TOOLS,
  dealerKnowledge: true,
}

/** The signed-in staff member as an actor, read fresh (role and sections) for this request. Null when signed out. */
export async function staffActor(): Promise<StaffActor | null> {
  const admin = await getPortalAdmin().catch(() => null)
  if (!admin) return null
  return { kind: 'staff', email: admin.email.toLowerCase(), name: admin.name, role: admin.role, sections: await getAdminSections(), viewAs: null }
}
