/**
 * Admin roles and the sections they can be given, for the Crazy Seal Admin.
 * Plain module (no server imports) so the sidebar can use it too. The
 * server-side checks live in ./permissions.
 *
 * Roles are the `staff.role` values. The top role (Developer) always has
 * every section, so nobody can lock everyone out of the admin.
 */

export const ADMIN_ROLES = [
  { key: 'developer', label: 'Developer', description: 'Everything, including the Site and Support areas, roles, the permission matrix and View as staff.' },
  { key: 'admin', label: 'Admin', description: 'The sections ticked below, never the Site or Support areas. Can manage Staff and Sales reps.' },
  { key: 'staff', label: 'Staff', description: 'The sections ticked below, never the Site or Support areas. Can’t manage other users.' },
  { key: 'sales_rep', label: 'Sales rep', description: 'Their Dashboard, their own numbers and quotes (and the quote builder), View as of any contractor, plus the sections ticked below: the sales sections of their day (which show every rep’s orders and customers), contractors and applications, and warranties and projects. Can’t manage other users.' },
] as const

export type AdminRole = (typeof ADMIN_ROLES)[number]['key']

export const TOP_ROLE: AdminRole = 'developer'

/**
 * Old `staff.role` values still read as their new role, so rows written
 * before 028_developer_role.sql ran keep their access.
 */
const LEGACY_ROLES: Record<string, AdminRole> = { super_admin: 'developer' }

/** Every `staff.role` value that means the top role, for queries that count it. */
export const TOP_ROLE_VALUES: string[] = [TOP_ROLE, ...Object.keys(LEGACY_ROLES).filter((k) => LEGACY_ROLES[k] === TOP_ROLE)]

/** Roles the matrix can change (the top role is fixed to everything). */
export const EDITABLE_ROLES = ADMIN_ROLES.filter((r) => r.key !== TOP_ROLE).map((r) => r.key)

const RANK: Record<AdminRole, number> = { developer: 3, admin: 2, staff: 1, sales_rep: 1 }

export function roleLabel(role: string | null | undefined): string {
  const key = LEGACY_ROLES[(role ?? '').trim().toLowerCase()] ?? role
  return ADMIN_ROLES.find((r) => r.key === key)?.label ?? 'Staff'
}

/**
 * `staff.role` as one of the known roles. Empty means the old default
 * (every staff row used to be a full admin); anything unrecognised gets the
 * least access.
 */
export function normalizeRole(raw: string | null | undefined): AdminRole {
  const value = (raw ?? '').trim().toLowerCase()
  if (!value) return 'admin'
  if (LEGACY_ROLES[value]) return LEGACY_ROLES[value]
  return ADMIN_ROLES.some((r) => r.key === value) ? (value as AdminRole) : 'staff'
}

/** Who may delete a quote for good (Admin > Quotes > a quote, for test quotes and mistakes): Admins and Developers. */
export function canDeleteQuotes(role: AdminRole): boolean {
  return role === TOP_ROLE || role === 'admin'
}

/** Who may change whom: the top role manages everyone, Admins manage Staff and Sales reps, they manage nobody. */
export function canManageRole(actor: AdminRole, target: AdminRole): boolean {
  if (actor === TOP_ROLE) return true
  return actor === 'admin' && RANK[target] < RANK.admin
}

/** Roles the actor can hand out. */
export function assignableRoles(actor: AdminRole): AdminRole[] {
  return ADMIN_ROLES.map((r) => r.key).filter((r) => canManageRole(actor, r))
}

export function canEditPermissions(actor: AdminRole): boolean {
  return actor === TOP_ROLE
}

export const ADMIN_SECTIONS = [
  // First: everyone who has it starts here (homeFor; sign-in lands on it). The simple start page
  // of cards, with Curtis Live; Overview keeps the numbers (the user's choice, 2026-12-10).
  { key: 'today', label: 'Dashboard', group: 'General', href: '/portal/admin/today/' },
  { key: 'overview', label: 'Overview', group: 'General', href: '/portal/admin/' },
  { key: 'orders', label: 'Orders', group: 'Sales', href: '/portal/admin/orders/' },
  { key: 'customers', label: 'Customers', group: 'Sales', href: '/portal/admin/customers/' },
  { key: 'leads', label: 'Leads', group: 'Sales', href: '/portal/admin/leads/' },
  { key: 'sales_reps', label: 'Sales reps', group: 'Sales', href: '/portal/admin/reps/' },
  { key: 'products', label: 'Products', group: 'Sales', href: '/portal/admin/products/' },
  { key: 'history', label: 'Sales history', group: 'Sales', href: '/portal/admin/history/' },
  { key: 'discounts', label: 'Discounts', group: 'Sales', href: '/portal/admin/discounts/' },
  { key: 'abandoned', label: 'Abandoned carts', group: 'Sales', href: '/portal/admin/abandoned/' },
  { key: 'quotes', label: 'Quotes', group: 'Sales', href: '/portal/admin/quotes/' },
  { key: 'pricing', label: 'Pricing', group: 'Sales', href: '/portal/admin/pricing/' },
  { key: 'marketing', label: 'Performance', group: 'Marketing', href: '/portal/admin/marketing/' },
  // Roofing companies we found and are checking (069_prospects). Not for Sales reps by default (SALES_SECTIONS).
  { key: 'prospects', label: 'Prospects', group: 'Marketing', href: '/portal/admin/prospects/' },
  { key: 'contractors', label: 'Contractors', group: 'Contractors', href: '/portal/admin/dealers/contractors/' },
  { key: 'portal_accounts', label: 'Portal accounts', group: 'Contractors', href: '/portal/admin/dealers/portal/' },
  { key: 'view_as', label: 'View as', group: 'Contractors', href: '/portal/admin/dealers/view-as/' },
  { key: 'applications', label: 'Applications', group: 'Contractors', href: '/portal/admin/dealers/applications/' },
  { key: 'accelerator', label: 'Training', group: 'Contractors', href: '/portal/admin/dealers/accelerator/' },
  { key: 'warranties', label: 'Warranties', group: 'Warranties & projects', href: '/portal/admin/warranties/' },
  { key: 'projects', label: 'Projects', group: 'Warranties & projects', href: '/portal/admin/projects/' },
  { key: 'assets', label: 'Site assets', group: 'Site', href: '/portal/admin/assets/' },
  { key: 'redirects', label: 'Redirects', group: 'Site', href: '/portal/admin/redirects/' },
  { key: 'sitemap', label: 'Sitemap', group: 'Site', href: '/portal/admin/sitemap/' },
  { key: 'archive', label: 'Form archive', group: 'Site', href: '/portal/admin/archive/' },
  { key: 'deliveries', label: 'Deliveries', group: 'Site', href: '/portal/admin/deliveries/' },
  { key: 'support', label: 'Support inbox', group: 'Support', href: '/portal/admin/support/' },
  { key: 'ai_review', label: 'AI review', group: 'Support', href: '/portal/admin/ai/' },
  { key: 'assistant', label: 'Assistant', group: 'Support', href: '/portal/admin/assistant/' },
  { key: 'jobs', label: 'Scheduled jobs', group: 'Support', href: '/portal/admin/jobs/' },
  { key: 'users', label: 'Users & roles', group: 'Access', href: '/portal/admin/users/' },
  // Developers only (DEVELOPER_ONLY): look at the admin as a Sales rep, Staff member or Admin sees it.
  { key: 'staff_view', label: 'View as staff', group: 'Access', href: '/portal/admin/staff-view/' },
  // Last, so it is never where someone lands by default (homeFor picks the first section they have).
  { key: 'help', label: 'Support', group: 'Help', href: '/portal/admin/help/' },
] as const

export type AdminSection = (typeof ADMIN_SECTIONS)[number]['key']

export const SECTION_KEYS: readonly AdminSection[] = ADMIN_SECTIONS.map((s) => s.key)

export function isSection(value: string): value is AdminSection {
  return (SECTION_KEYS as readonly string[]).includes(value)
}

/**
 * What a Sales rep starts with: what a rep's day uses (the 2026-12-08
 * meeting: "this is what you do"). The Dashboard (their start page), Quotes (and
 * the builder), Leads, Orders, Customers and Sales reps (their own numbers);
 * View as, so they can open a contractor's or dealer's portal and work in it
 * to help them (every view is logged); Warranties and Projects, because sales
 * reviews warranties (decided 2026-12-08); and the contractor records and
 * dealer applications they follow up on (all four with full access, the
 * user's choice on 2026-12-10). Products, Sales history, Discounts and
 * Abandoned carts are hidden from them by default, not removed, and Portal
 * accounts and Training stay with Admins: a Developer can tick any of them
 * on Users & roles.
 */
const SALES_SECTIONS: readonly AdminSection[] = [
  'today',
  'orders',
  'customers',
  'leads',
  'sales_reps',
  'quotes',
  'view_as',
  'contractors',
  'applications',
  'warranties',
  'projects',
]

/**
 * Sections Staff don't start with (Sales reps, Admins and Developers do); a Developer can tick them
 * on Users & roles. None since 2026-12-10: the Dashboard is everyone's start page.
 */
const NOT_FOR_STAFF: readonly AdminSection[] = []

/** Groups only Developers can open. */
const DEVELOPER_GROUPS: readonly string[] = ['Site', 'Support']

/** Single sections only Developers can open, in groups others share: View as staff (Access, beside Users & roles). */
const DEVELOPER_SECTIONS: readonly string[] = ['staff_view']

/**
 * Developers only: the Site area (Site assets, Redirects, Sitemap, Form
 * archive), the Support area (Support inbox, AI review, Assistant,
 * Scheduled jobs) and View as staff. Unlike other sections these aren't on
 * the Users & roles matrix, so no saved permission can open them to another
 * role (see ./permissions).
 */
export const DEVELOPER_ONLY: readonly AdminSection[] = ADMIN_SECTIONS.filter((s) => DEVELOPER_GROUPS.includes(s.group) || DEVELOPER_SECTIONS.includes(s.key)).map(
  (s) => s.key,
)

export function isDeveloperOnly(section: AdminSection): boolean {
  return DEVELOPER_ONLY.includes(section)
}

/**
 * Sections every signed-in staff member has, whatever their role: Support
 * (Crazy Curtis, filing a ticket and their own tickets). Like the
 * developer-only sections they aren't on the matrix, so no saved permission
 * can take them away.
 */
export const ALWAYS_ON: readonly AdminSection[] = ['help']

export function isAlwaysOn(section: AdminSection): boolean {
  return ALWAYS_ON.includes(section)
}

/** Sections the Users & roles matrix can turn on or off for a role. */
export const MATRIX_SECTIONS: readonly AdminSection[] = SECTION_KEYS.filter((s) => !isDeveloperOnly(s) && !isAlwaysOn(s))

/**
 * Out of the box: Developers get every section, always. Admins get every
 * section but the Site and Support areas (the Dashboard included), Staff everything
 * but Users & roles, Pricing and the Site and Support areas, and
 * Sales reps the sections of their day (SALES_SECTIONS): the Dashboard, Orders,
 * Customers, Leads, Sales reps and Quotes, plus View as, Contractors,
 * Applications, Warranties and Projects. Everyone has Support (ALWAYS_ON).
 */
export const DEFAULT_PERMISSIONS: Record<AdminRole, readonly AdminSection[]> = {
  developer: SECTION_KEYS,
  admin: [...MATRIX_SECTIONS, ...ALWAYS_ON],
  staff: [...MATRIX_SECTIONS.filter((s) => s !== 'users' && s !== 'pricing' && !NOT_FOR_STAFF.includes(s)), ...ALWAYS_ON],
  sales_rep: [...SALES_SECTIONS, ...ALWAYS_ON],
}
