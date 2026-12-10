// Who can do what in a contractor's portal. Ported from Thermo's partner
// portal (thermo-materials src/lib/platform/roles.ts, the dealer roles) and
// adapted to Crazy Seal: a contractor is the company, and each Pro Hub account
// on its team (contractor_members) has one of these roles.
//
//   owner     Runs the contracting company: team, brand, sales, operations.
//   admin     Office lead. Same access as the owner, but can't make or change
//             owners.
//   member    A team member: someone else at the company. The owner (or an
//             admin) switches on what each one gets (ACCESS_INFO below):
//             quotes, orders, warranties, jobs, customers, prices, and
//             whether they see everyone's work or only their own.
//
// Until December 2026 the tier below admin was three fixed roles: sales
// manager, sales rep and operations. They were collapsed into Team member
// (the owner's decision of 2026-12-08). Nobody is given them any more, but a
// row that still has one keeps exactly the access it had (CAPABILITIES), until
// an owner moves that person to Team member.
//
// The same matrix drives the portal's navigation, its pages and every write
// (src/lib/contractor/guard.ts), so a person can never do more through the
// server than the screen shows. Always check a person with their whole grant,
// can(viewer, …), never can(viewer.role, …): a Team member's role alone grants
// only the basics, so a check by role refuses what their switches allow (the
// safe direction, but a missing feature). tests/security/team-access.test.mjs
// fails on a role-only check in portal code. Crazy Seal staff opening a portal
// with View as see and can do what the account they open can.

export const CONTRACTOR_ROLES = ['owner', 'admin', 'member', 'sales_manager', 'sales_rep', 'operations'] as const
export type ContractorRole = (typeof CONTRACTOR_ROLES)[number]

/** The roles anyone can be given now, in the order pickers list them. */
export const TEAM_ROLES = ['owner', 'admin', 'member'] as const satisfies readonly ContractorRole[]

/** The fixed roles Team member replaced. Still valid on a row; never offered. */
export const LEGACY_ROLES = ['sales_manager', 'sales_rep', 'operations'] as const satisfies readonly ContractorRole[]

export const MEMBER_STATUSES = ['active', 'invited', 'disabled'] as const
export type MemberStatus = (typeof MEMBER_STATUSES)[number]

export const ROLE_INFO: Record<ContractorRole, { label: string; summary: string }> = {
  owner: { label: 'Owner', summary: 'Runs the company: team, brand, sales, operations and ordering.' },
  admin: { label: 'Admin', summary: 'Office lead. Same access as the owner, except making or changing owners.' },
  member: { label: 'Team member', summary: 'Someone at your company. The owner picks what they can see and do.' },
  sales_manager: { label: 'Sales manager', summary: "The whole sales team's projects, customers and quotes." },
  sales_rep: { label: 'Sales rep', summary: 'Their own customers, projects and quotes.' },
  operations: { label: 'Operations', summary: 'Installs, orders and warranties across the company.' },
}

export function isLegacyRole(role: ContractorRole | null | undefined): boolean {
  return (LEGACY_ROLES as readonly string[]).includes(role ?? '')
}

export type Capability =
  | 'dashboard.view'
  | 'projects.view'
  | 'projects.edit'
  | 'customers.view'
  | 'customers.edit'
  | 'quotes.view'
  | 'quotes.create'
  | 'orders.view'
  | 'orders.create'
  | 'warranties.view'
  | 'warranties.edit'
  | 'training.view'
  | 'resources.view'
  /** Thermo's roof-asset platform: facilities, roof records, inspections, estimates, plans, documents. */
  | 'roofs.view'
  | 'roofs.edit'
  /** Products: catalog with this company's prices, roof systems, the customer view. */
  | 'catalog.view'
  /**
   * Dollar amounts anywhere in the portal: what each job, quote, order and
   * roof estimate is worth, and the budgets for a roof. Without it those
   * amounts never leave the server (a Team member without See prices).
   */
  | 'prices.view'
  | 'team.view'
  | 'team.manage'
  | 'brand.manage'
  | 'activity.view'
  /** Sees every record in the company, not just their own assignments. */
  | 'sales.view_all'

const EVERYTHING: Capability[] = [
  'dashboard.view',
  'projects.view',
  'projects.edit',
  'customers.view',
  'customers.edit',
  'quotes.view',
  'quotes.create',
  'orders.view',
  'orders.create',
  'warranties.view',
  'warranties.edit',
  'training.view',
  'resources.view',
  'roofs.view',
  'roofs.edit',
  'catalog.view',
  'prices.view',
  'team.view',
  'team.manage',
  'brand.manage',
  'activity.view',
  'sales.view_all',
]

/** What every Team member gets, whatever is switched on: their home page, training, resources (and Support and Account, which need no capability). */
export const MEMBER_BASE: readonly Capability[] = ['dashboard.view', 'training.view', 'resources.view']

/**
 * What each role gets by its role alone. A Team member gets MEMBER_BASE here;
 * the rest comes from the switches their owner turned on (capabilitiesOf).
 */
export const CAPABILITIES: Record<ContractorRole, readonly Capability[]> = {
  owner: EVERYTHING,
  admin: EVERYTHING,
  member: MEMBER_BASE,
  sales_manager: [
    'dashboard.view',
    'projects.view',
    'projects.edit',
    'customers.view',
    'customers.edit',
    'quotes.view',
    'quotes.create',
    'training.view',
    'resources.view',
    'roofs.view',
    'roofs.edit',
    'catalog.view',
    'prices.view',
    'team.view',
    'activity.view',
    'sales.view_all',
  ],
  sales_rep: [
    'dashboard.view',
    'projects.view',
    'projects.edit',
    'customers.view',
    'customers.edit',
    'quotes.view',
    'quotes.create',
    'training.view',
    'resources.view',
    'roofs.view',
    'roofs.edit',
    'catalog.view',
    'prices.view',
  ],
  operations: [
    'dashboard.view',
    'projects.view',
    'projects.edit',
    'customers.view',
    'orders.view',
    'orders.create',
    'warranties.view',
    'warranties.edit',
    'training.view',
    'resources.view',
    'roofs.view',
    'roofs.edit',
    'catalog.view',
    'prices.view',
    'sales.view_all',
  ],
}

// ---- A Team member's switches -------------------------------------------------------------

export const ACCESS_KEYS = ['quotes', 'orders', 'warranties', 'pipeline', 'customers', 'prices', 'everyone'] as const
export type AccessKey = (typeof ACCESS_KEYS)[number]

/**
 * Each switch an owner can turn on for a Team member: its name and plain
 * description on the Team page, the capabilities it adds, and the switches it
 * can't work without: quotes and orders are prices, so they bring See prices;
 * ordering starts from a saved quote (My quotes, then Place order), so it
 * brings Build and save quotes. No switch ever adds team, activity or brand
 * access: managing the company stays with owners and admins.
 */
export const ACCESS_INFO: Record<AccessKey, { label: string; summary: string; grants: readonly Capability[]; needs?: readonly AccessKey[] }> = {
  quotes: {
    label: 'Build and save quotes',
    summary: 'Build a kit, save it as a quote, change it, and make a proposal for a customer.',
    grants: ['quotes.view', 'quotes.create'],
    needs: ['prices'],
  },
  orders: {
    label: 'Order from Crazy Seal',
    summary: 'Order a saved quote, and see and track the company’s orders. Ordering starts from a saved quote, so this turns on Build and save quotes too. To order other people’s quotes, also turn on See everyone’s work.',
    grants: ['orders.view', 'orders.create'],
    needs: ['quotes', 'prices'],
  },
  warranties: {
    label: 'Warranties',
    summary: 'File warranties for finished roofs, and see where each of the company’s warranties stands.',
    grants: ['warranties.view', 'warranties.edit'],
  },
  pipeline: {
    label: 'Jobs and pipeline',
    summary: 'Jobs from first call to finished, with their photos and each job’s customer.',
    grants: ['projects.view', 'projects.edit'],
  },
  customers: {
    label: 'Customers',
    summary: 'Your customers, and their buildings and roofs.',
    grants: ['customers.view', 'customers.edit', 'roofs.view', 'roofs.edit'],
  },
  prices: {
    label: 'See prices',
    summary: 'Every dollar amount: Crazy Seal’s price list, and what each job, quote, order and roof estimate is worth. Off, they see the work but no amounts. Quotes and ordering show prices, so they need this.',
    grants: ['catalog.view', 'prices.view'],
  },
  everyone: {
    label: 'See everyone’s work',
    summary: 'Work on everyone’s jobs, customers, quotes and roofs, not only their own.',
    grants: ['sales.view_all'],
  },
}

/** What a new Team member starts with on the invite form: quote, file warranties, see prices. */
export const DEFAULT_MEMBER_ACCESS: readonly AccessKey[] = ['quotes', 'warranties', 'prices']

export function isAccessKey(value: unknown): value is AccessKey {
  return typeof value === 'string' && (ACCESS_KEYS as readonly string[]).includes(value)
}

/** These switches, plus every switch they need, and every switch those need. */
function withNeeds(keys: Iterable<AccessKey>): Set<AccessKey> {
  const on = new Set<AccessKey>(keys)
  const todo = [...on]
  while (todo.length) {
    for (const need of ACCESS_INFO[todo.pop()!].needs ?? []) {
      if (!on.has(need)) {
        on.add(need)
        todo.push(need)
      }
    }
  }
  return on
}

/**
 * A Team member's switches as stored (contractor_members.access), cleaned up:
 * only switches this code knows (a newer or older version may have written
 * others), each once, in ACCESS_KEYS order, with the switches they need.
 */
export function normalizeAccess(raw: unknown): AccessKey[] {
  const on = withNeeds(Array.isArray(raw) ? raw.filter(isAccessKey) : [])
  return ACCESS_KEYS.filter((k) => on.has(k))
}

/** The switches that are on only because another one that's on needs them (shown locked on, with why). */
export function neededBy(access: readonly AccessKey[]): Map<AccessKey, AccessKey[]> {
  const out = new Map<AccessKey, AccessKey[]>()
  for (const key of access) for (const need of withNeeds(ACCESS_INFO[key].needs ?? [])) out.set(need, [...(out.get(need) ?? []), key])
  return out
}

/**
 * The switches someone moving to Team member starts with. From one of the
 * old fixed roles: the switches that role fully had, so nobody gains access by
 * the move (an operations person could look at customers but not change them,
 * so Customers starts off). From owner or admin: the new-member defaults.
 */
export function accessFromRole(role: ContractorRole): AccessKey[] {
  if (role === 'member' || role === 'owner' || role === 'admin') return [...DEFAULT_MEMBER_ACCESS]
  const had = new Set(CAPABILITIES[role])
  // A switch only when it, and everything it brings with it, was fully had.
  return ACCESS_KEYS.filter((k) => [...withNeeds([k])].every((n) => ACCESS_INFO[n].grants.every((c) => had.has(c))))
}

// ---- Checking a person ---------------------------------------------------------------------

/** A person's grant: their role, and for a Team member the switches their owner turned on. */
export interface Grant {
  role: ContractorRole
  /** contractor_members.access: only read for a Team member. */
  access?: readonly string[] | null
}

export function isContractorRole(value: unknown): value is ContractorRole {
  return typeof value === 'string' && (CONTRACTOR_ROLES as readonly string[]).includes(value)
}

/** Everything this person may do. A role this code doesn't know (a row written by a newer or older version) can do nothing. */
export function capabilitiesOf(who: ContractorRole | Grant | null | undefined): ReadonlySet<Capability> {
  if (!who) return new Set()
  const grant: Grant = typeof who === 'string' ? { role: who } : who
  const base = isContractorRole(grant.role) ? CAPABILITIES[grant.role] : []
  if (grant.role !== 'member' || typeof who === 'string') return new Set(base)
  const out = new Set<Capability>(base)
  for (const key of normalizeAccess(grant.access)) for (const c of ACCESS_INFO[key].grants) out.add(c)
  return out
}

/**
 * Whether this person may do `capability`. Pass the person (a viewer, or a
 * row with role and access), not just their role: a role alone counts only
 * what the role grants by itself.
 */
export function can(who: ContractorRole | Grant | null | undefined, capability: Capability): boolean {
  return capabilitiesOf(who).has(capability)
}

/** "Build and save quotes, Warranties, See prices", or "Nothing yet". */
export function accessSummary(access: readonly AccessKey[]): string {
  return access.length ? access.map((k) => ACCESS_INFO[k].label).join(', ') : 'Nothing switched on yet'
}

/** Roles this role may give someone on its team (invite, or change to). Never one of the old fixed roles. */
export function assignableRoles(role: ContractorRole | null | undefined): ContractorRole[] {
  if (role === 'owner') return [...TEAM_ROLES]
  if (role === 'admin') return TEAM_ROLES.filter((r) => r !== 'owner')
  return []
}

/**
 * Whether `actor` may change `target`'s role, switches or status. Owners
 * manage anyone but themselves; admins manage everyone except owners. Nobody
 * changes their own role, so a company can't lock itself out by accident.
 */
export function canManageMember(actor: { proUserId: string } & Grant, target: { proUserId: string; role: ContractorRole }): boolean {
  if (actor.proUserId === target.proUserId) return false
  if (!can(actor, 'team.manage')) return false
  if (actor.role === 'admin' && target.role === 'owner') return false
  return true
}

/** Whether a record assigned to / created by `owners` is visible to this member. */
export function seesRecord(member: { proUserId: string } & Grant, owners: Array<string | null | undefined>): boolean {
  if (can(member, 'sales.view_all')) return true
  return owners.some((id) => id && id === member.proUserId)
}
