import { NAV_GROUPS, type NavItem } from '@/lib/contractor/nav'
import { can, type ContractorRole, type Grant } from '@/lib/contractor/roles'
import { HELP_NOTES, type HelpNote } from './help-notes.generated'

/**
 * The contractor portal's guide for Crazy Curtis (portal_help): every page in
 * the portal's menu with what it's for (src/lib/contractor/nav.ts, the same
 * lines its "?" notes show), a few everyday jobs in plain steps, and every
 * "?" note in the portal (HELP_NOTES, collected from the pages by
 * scripts/build-help-notes.mjs). Curtis answers how-to and what-is questions
 * about the portal from these and nothing else. A page the person's role
 * can't open is marked, so he says so instead of sending them there.
 */

export interface PortalTask {
  /** The page the job is done on. */
  href: string
  /** Words people use for it ("rebate", "certificate", "invite"). */
  keywords: string[]
  what: string
  how: string[]
}

/**
 * Everyday jobs, written from the pages' own "?" notes. When a page changes, change its entry here
 * too (the notes follow the pages by themselves, once collected).
 */
export const PORTAL_TASKS: PortalTask[] = [
  {
    href: '/portal/warranties/',
    keywords: ['warranty', 'register', 'registration', 'certificate', 'claim', 'transfer', 'finished roof'],
    what: 'Register a finished roof’s warranty, file a claim, and see the ones filed before.',
    how: [
      'Open Operate › Warranties. Register a warranty for a finished job with its order number and before and after photos.',
      'A claim is for a roof that has a problem after the job. File it from the same page.',
      'Each registration shows where it is: Pending review (Crazy Seal is checking it), Needs more info (tap Add photos to send what was asked for), Approved, or Doesn’t qualify (ask your Crazy Seal rep why).',
      'The warranty certificate link shows once Crazy Seal approves the registration, and the customer gets it by email then. Ones registered before the review began already have theirs.',
    ],
  },
  {
    href: '/portal/quotes/',
    keywords: ['quote', 'price', 'estimate materials', 'proposal', 'how much', 'materials'],
    what: 'Get Crazy Seal’s price for a roof’s materials, and make your customer’s proposal.',
    how: [
      'Open Sell › Quote builder and start a new quote. Answer the roof questions (type, size, seams), and the materials and price fill in.',
      'Save it to keep the price. A quote’s price holds for a limited time (the quote shows when it ends).',
      'From a saved quote you can make the customer’s proposal, or order the materials.',
    ],
  },
  {
    href: '/portal/orders/',
    keywords: ['order', 'shipping', 'shipped', 'tracking', 'delivery', 'paid', 'invoice', 'reorder'],
    what: 'What your company bought from Crazy Seal, and whether it’s paid and shipped.',
    how: ['Open Operate › Orders to see every order, newest first, with payment and shipping.', 'Ask me about an order number and I can look up its items and tracking.'],
  },
  {
    href: '/portal/team/',
    keywords: ['team', 'invite', 'add user', 'employee', 'role', 'permission', 'access', 'remove user'],
    what: 'The people in your company who use this portal, and what each can do.',
    how: [
      'Owners and admins invite people from Company › Team, and pick each person’s role: Owner, Admin or Team member. For a Team member, the owner switches on what they can do (quotes, ordering, warranties, jobs, customers, prices, everyone’s work).',
      'A role decides what the person can see and change. Nobody can change their own role.',
    ],
  },
  {
    href: '/portal/rewards/',
    keywords: ['reward', 'rebate', 'status', 'pro status', 'discount level', 'tier', 'points'],
    what: 'Your status, how close you are to a rebate, and where to ask a question.',
    how: ['Open Grow › Rewards to see your status and how many more orders until your next rebate.'],
  },
  {
    href: '/portal/brand/',
    keywords: ['brand', 'logo', 'flyer', 'social post', 'marketing', 'my page', 'colors', 'custom', 'customize', 'customization', 'design', 'designer', 'design team', 'redesign', 'custom page', 'new logo'],
    what: 'Posts and flyers with your logo, colors and phone on them, and how your own page for your customers looks.',
    how: [
      'Open Grow › Brand studio. Set your logo and colors once; the posts, flyers and your page use them.',
      'Want more than the studio does (a new or cleaned-up logo, colors to match your trucks or shop, a page or piece made just for you)? Crazy Seal’s design team can build it with you. Ask Crazy Curtis and he sends your idea to the team as a request, or press Talk to our design team at the bottom of Your brand. The team gets in touch, and their reply shows under Crazy Curtis.',
    ],
  },
  {
    href: '/portal/projects/',
    keywords: ['pipeline', 'project', 'lead', 'job', 'stage', 'won', 'lost', 'website request'],
    what: 'Every job from first call to finished, step by step.',
    how: [
      'Open Sell › Pipeline. Each project moves through the stages: Lead, Quoted, Won, Materials ordered, Installing, Complete (or Lost).',
      'Quote requests from your page on the Crazy Seal website arrive here as new leads.',
    ],
  },
  {
    href: '/portal/support/',
    keywords: ['support', 'help', 'ticket', 'request', 'question', 'contact', 'call', 'person', 'human'],
    what: 'Ask Crazy Seal for help, and see your past questions.',
    how: [
      'Tell me what you need, in your own words, and I can send it to the Crazy Seal team as a request, with your photos.',
      'The team answers by email, and Curtis can show you their answer any time: just ask him about your request.',
      'To talk to someone, contact your Crazy Seal rep directly.',
    ],
  },
  {
    href: '/portal/account/',
    keywords: ['password', 'email', 'account', 'login', 'sign in', 'theme', 'dark mode', 'home screen', 'app'],
    what: 'Your details, your password, and how this portal looks.',
    how: ['Open Help › Account to change your details or password.', 'Forgot your password? Use “Forgot password?” on the sign-in page.'],
  },
]

export interface PortalPage extends NavItem {
  group: string
}

/** Every page in the portal's menu, with its menu group. */
export const PORTAL_PAGES: PortalPage[] = NAV_GROUPS.flatMap((g) => g.items.map((i) => ({ ...i, group: g.label ?? 'Home' })))

/** Whether this person's menu has the page (a role's capability; the personal portal's own pages). */
export function opensPage(page: Pick<NavItem, 'needs' | 'personal'>, who: { who?: Grant | null; role?: ContractorRole | null }): boolean {
  // The whole person (a Team member's switches count); a bare role when that's all there is (tests, old callers).
  const grant = who.who ?? (who.role ? { role: who.role } : null)
  return grant ? can(grant, page.needs) : Boolean(page.personal)
}

/** The menu page a portal address belongs to (the longest match: /portal/roofs/inspections/ before /portal/roofs/). */
export function pageFor(where: string): PortalPage | null {
  if (!where.startsWith('/portal/')) return null
  const path = where.replace(/:[^/]+/g, 'x')
  return [...PORTAL_PAGES].sort((a, b) => b.href.length - a.href.length).find((p) => (p.href === '/portal/' ? path === '/portal/' : path.startsWith(p.href))) ?? null
}

function words(text: string): string[] {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 2 && !FILLER.has(w))
}

const FILLER = new Set(['what', 'does', 'the', 'this', 'that', 'mean', 'means', 'how', 'why', 'and', 'for', 'are', 'was', 'with', 'about', 'page', 'here', 'there', 'can', 'you', 'tell', 'explain', 'show', 'button', 'see', 'get', 'its', 'from', 'when', 'where', 'which', 'who', 'did', 'has', 'have', 'into', 'out', 'our', 'your', 'some', 'any', 'all', 'portal', 'crazy', 'seal'])

/** The page a note is on matches the page they're looking at (a record's page matches its pattern). */
function onPage(where: string, path: string): boolean {
  if (where.startsWith('shared:')) return false
  const pattern = new RegExp(`^${where.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:[^/]+/g, '[^/]+')}$`)
  return pattern.test(path) || (where !== '/portal/' && path.startsWith(where))
}

/** The portal's "?" notes that match, the page they're on first. */
export function searchPortalNotes(query: string, opts: { currentPath?: string; max?: number } = {}): HelpNote[] {
  const q = words(query)
  const path = opts.currentPath?.split(/[?#]/)[0]
  const scored = HELP_NOTES.map((n) => {
    const hay = `${n.on} ${n.note}`.toLowerCase()
    let score = 0
    for (const w of q) if (hay.includes(w)) score += n.on.toLowerCase().includes(w) ? 3 : 1
    const here = Boolean(path && onPage(n.where, path))
    if (here) score += q.length ? 2 : 1
    return { n, score, here }
  })
    .filter((x) => x.score > 0 && (q.length ? x.score > (x.here ? 2 : 0) : x.here))
    .sort((a, b) => b.score - a.score)
  return scored.slice(0, opts.max ?? 8).map((x) => x.n)
}

/**
 * What Curtis is given for a portal how-to or what-is question: the matching everyday jobs and
 * menu pages (marked when the person can't open them), then the matching "?" notes.
 */
export function searchPortalGuide(query: string, opts: { who?: Grant | null; role?: ContractorRole | null; currentPath?: string; max?: number }): string {
  const q = words(query)
  const lower = query.toLowerCase()
  const path = opts.currentPath?.split(/[?#]/)[0]
  const page = (href: string) => PORTAL_PAGES.find((p) => p.href === href) ?? null
  const locked = (href: string) => {
    const p = page(href)
    return p ? !opensPage(p, opts) : false
  }

  const tasks = PORTAL_TASKS.map((t) => {
    const hay = `${t.keywords.join(' ')} ${t.what} ${t.how.join(' ')}`.toLowerCase()
    let score = 0
    for (const w of q) if (hay.includes(w)) score += 1
    for (const k of t.keywords) if (lower.includes(k)) score += 3
    if (path && path.startsWith(t.href) && t.href !== '/portal/') score += 1
    return { t, score }
  })
    .filter((x) => x.score > 1)
    .sort((a, b) => b.score - a.score)
    .slice(0, opts.max ?? 2)

  const pages = PORTAL_PAGES.map((p) => {
    const hay = `${p.label} ${p.group} ${p.help}`.toLowerCase()
    let score = 0
    for (const w of q) if (hay.includes(w)) score += 1
    if (lower.includes(p.label.toLowerCase())) score += 4
    return { p, score }
  })
    .filter((x) => x.score > 1)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)

  const notes = searchPortalNotes(query, { currentPath: path })
  if (!tasks.length && !pages.length && !notes.length) {
    return 'The portal guide has nothing on that. Say you don’t know, and offer to send the question to the Crazy Seal team as a support request.'
  }
  const cant = ' · THIS PERSON’S ROLE CAN’T OPEN THIS PAGE: say so, and suggest asking their company’s owner or admin'
  return [
    ...tasks.map(({ t }) => [`## ${page(t.href)?.label ?? t.href} · ${t.href}${locked(t.href) ? cant : ''}`, t.what, ...t.how.map((h) => `- ${h}`)].join('\n')),
    pages.length
      ? ['## Pages in the portal’s menu that match', ...pages.map(({ p }) => `- ${p.group} › ${p.label} (${p.href})${opensPage(p, opts) ? '' : cant}: ${p.help}`)].join('\n')
      : '',
    notes.length
      ? [
          '## The pages’ own “?” notes that match (as the person sees them)',
          ...notes.map((n) => {
            const p = pageFor(n.where)
            const where = p ? `${p.label} (${n.where})` : n.where.replace(/^shared: /, 'on several pages: ')
            return `- ${n.on}, ${where}${p && !opensPage(p, opts) ? ' · this person’s role can’t open this page' : ''}: ${n.note}`
          }),
        ].join('\n')
      : '',
  ]
    .filter(Boolean)
    .join('\n\n')
}
