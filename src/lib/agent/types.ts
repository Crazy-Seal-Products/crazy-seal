import type { AdminRole, AdminSection } from '@/lib/portal/admin/sections'
import type { DecisionLog, ToolFamily } from '@/lib/ai/decisions/tasks'
import type { AgentLimits } from './limits'
import type { PanelChange, WorkItem } from './live/work'
import type { ProposalView } from './actions'
import type { StaffTicketType, Urgency } from '@/lib/support/staff-types'
import type { ContractorRole } from '@/lib/contractor/roles'
import type { AccountViewer, ContractorViewer } from '@/lib/contractor/viewer'

/**
 * The agent tool contract (docs/agents/architecture.md, section 1). Every
 * tool, for every agent, is one AgentTool. Tools wrap existing server
 * functions; permissions are checked on the server by the registry
 * (./registry.ts), never left to the prompt.
 */

export type { ToolFamily }
export type Risk = 'read' | 'write' | 'destructive'

/** A staff member in the admin. */
export interface StaffActor {
  kind: 'staff'
  email: string
  name: string
  role: AdminRole
  sections: readonly AdminSection[]
  /** Staff working inside a portal with View as (portal agents, later): who is behind it. Never set in the admin. */
  viewAs?: { adminEmail: string } | null
}

/**
 * A Pro Hub account in the contractor portal (Crazy Curtis for contractors,
 * ./dealer). Built fresh for each request from getViewerState(), the same read
 * every portal page makes (./dealer/agent.ts).
 */
export interface ContractorActor {
  kind: 'contractor'
  /** The account's email, lower case: proposals, limits and the audit are keyed by it. */
  email: string
  name: string
  /** For the audit and proposals: "contractor:owner", or "contractor:personal" for an account on no team. */
  role: string
  /** Their role at their company (what the portal's own pages check with can()); null on no team. */
  contractorRole: ContractorRole | null
  proUserId: string
  account: AccountViewer
  /** Held at Get started (src/lib/onboarding/hold.ts): only Get started, See your branding, Account and Crazy Curtis open. */
  held?: boolean
  /** Their company, when they work for one; null for the personal portal. */
  viewer: ContractorViewer | null
  /**
   * Crazy Seal staff using the portal with View as: who is behind it. They can do what the account
   * can (src/lib/contractor/guard.ts); every audit row and proposal records them.
   */
  viewAs: { adminEmail: string; adminName: string } | null
}

/** Who is chatting in the admin: the staff agents' tools take this. */
export type Actor = StaffActor

/** Anyone an agent can talk to: the registry, the turn and the audit work for both. */
export type AnyActor = StaffActor | ContractorActor

export interface Turn {
  role: 'user' | 'assistant'
  content: string
}

/** What a tool knows about the turn it runs in. */
export interface ToolContext {
  agent: string
  conversationId: string | null
  /** The page the person is on (in the admin, or the contractor portal). */
  page: { path: string; label: string }
  /** Signed handles of the screenshots and videos in the person's tray right now. */
  attachments: string[]
  /** The conversation's own turns (for the policy check). Never page or tool text. */
  turns: Turn[]
  /** Browser details, for tickets. */
  browser: { userAgent: string; viewport: string; timeZone: string }
  limits: AgentLimits
  logDecision: (entry: DecisionLog) => void
  /** The contractor portal: what only the browser knows (training progress). Absent in the admin. */
  portal?: PortalTurn
  /**
   * Curtis Live's work board (./live/work.ts): the items the browser sent, which tools read and
   * update in place, and emit() to show a changed item at once. Absent for the support Curtis.
   */
  live?: LiveContext
}

/**
 * What the contractor portal's browser sends with a message that the server can't read itself.
 * It's the person's own browser telling about the person: it only shapes their own answers.
 */
export interface PortalTurn {
  /** The training lessons this browser has marked done (lessonKey(module, lesson)), from the Training page. */
  training: string[]
}

export interface LiveContext {
  work: WorkItem[]
  emit: (item: WorkItem) => void
  panel: (change: PanelChange) => void
  /** Pictures and PDFs sent with this message: links the tools can keep (a quote's notes, a log). */
  files: { kind: 'image' | 'pdf'; url: string; name: string }[]
  /** A card that changed during the turn (confirmed by a spoken yes, or replaced): shown again with its new status. */
  card: (card: ProposalView) => void
  /** Cards proposed in this very message: a spoken yes can't press one (the person hasn't seen it yet). */
  proposedThisTurn: Set<string>
  /** Current choices on the displayed ticket card, for a hands-free confirmation. */
  ticketReview?: { id: string; kind: StaffTicketType; urgency: Urgency; attachments: string[] }
  /**
   * By voice (./live/voice.ts): the cards that were on the person's screen before they started saying
   * this message's words. A spoken yes may press only one of those (the yes must come after the card).
   */
  voice?: { cardsSeen: string[] }
}

/** A choice the person can change on a confirm card (a ticket's type and urgency). */
export interface ProposalField {
  name: string
  label: string
  options: { key: string; label: string }[]
  value: string
  /** How sure the decisions layer was, 0 to 1 (null: it didn't decide). Below the threshold the card asks the person to check. */
  confidence?: number | null
  help?: string
}

/** The card a write tool shows before it runs. */
export interface Proposal {
  /** Set by the registry for a direct write (it never showed as a card). */
  direct?: boolean
  /** "File this ticket?" */
  title: string
  /** What will happen, line by line, in plain words. */
  lines: { label: string; value: string }[]
  /** The button: "File ticket", "Send email". */
  confirmLabel: string
  fields?: ProposalField[]
  /** Anything to know first ("The customer gets an email."). */
  note?: string
  /** One sentence for the policy check and the audit: what will happen, to which record. */
  action: string
  /** The exact arguments that run on Confirm (with anything the server added, like attachments). */
  input: Record<string, unknown>
}

export type ExecuteResult =
  | { ok: true; message: string; link?: { href: string; label: string }; data?: Record<string, unknown>; work?: WorkItem }
  | { ok: false; error: string }

export interface AgentTool<I extends Record<string, unknown> = Record<string, unknown>, A extends AnyActor = Actor> {
  name: string
  description: string
  family: ToolFamily
  risk: Risk
  /** JSON schema of what the model sends. */
  parameters: { type: 'object'; properties: Record<string, unknown>; required?: string[] }
  /** Checks and cleans the model's (or the card's) input. A string is the error the model sees. */
  parse(raw: Record<string, unknown>): I | string
  /** Who can see and use it: role, sections (a contractor's capabilities), View as. */
  allowed(actor: A): boolean
  /** Row-level checks once the input is known ("only your own tickets"). A string is why not. */
  scope?(actor: A, input: I): Promise<true | string>
  /** Reads: the answer for the model (data, not instructions). */
  run?(actor: A, input: I, ctx: ToolContext): Promise<string>
  /** Writes: the card the person confirms. A string is why it can't be offered. */
  propose?(actor: A, input: I, ctx: ToolContext): Promise<Proposal | string>
  /** Writes: what Confirm does, with the card's final input. (Direct writes get the turn's live context too.) */
  execute?(actor: A, input: I, ctx: Pick<ToolContext, 'agent' | 'conversationId'> & { live?: LiveContext }): Promise<ExecuteResult>
  /**
   * A write that happens at once, without a card: one that changes only the back office (saving a
   * quote nobody has been sent, logging a call). It still needs the person to have asked for it in
   * their own words (the policy check), is recorded as an action and audited. Anything that reaches
   * a customer, or can't be taken back, keeps its card. A function decides per proposal (a quote for
   * a customer is direct; one for a contractor shows in their portal at once, so it keeps its card).
   */
  direct?: boolean | ((proposalInput: Record<string, unknown>) => boolean)
  /** Acts on an existing card. Require approval in the latest message and fall back to its button. */
  confirmsCard?: boolean
  /**
   * How sure the policy check must be that the person asked for it (default: the check's own bar,
   * 0.5). Higher for a write that stands in for the person's own press of a button.
   */
  minPolicy?: number
  /** Card fields the person may change before confirming (parsed again with parse()). */
  editable?: string[]
  /**
   * How the card's changes combine with what was saved when it was proposed.
   * Default: a change replaces the saved value. (A ticket adds newly attached
   * pictures to the ones saved with the card, so a page that lost its tray
   * can't drop them.)
   */
  mergeEdits?(saved: Record<string, unknown>, changes: Record<string, unknown>): Record<string, unknown>
  /** What the chat shows while it runs: "Looking up orders…". */
  label?: string
}

/** A tool open to anyone who can open one of these sections. */
export function inSections(...sections: AdminSection[]): (actor: Actor) => boolean {
  return (actor) => sections.some((s) => actor.sections.includes(s))
}

export const everyone = (): boolean => true
