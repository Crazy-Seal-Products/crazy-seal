import { ADMIN_SECTIONS, type AdminSection } from '@/lib/portal/admin/sections'

/**
 * Crazy Curtis's back-office guide: what each admin page is for and how to do
 * the everyday jobs there, written from the pages' own "?" notes. Curtis
 * answers how-to questions from this and nothing else, so when a page
 * changes, change its entry here too.
 */

export interface GuideEntry {
  section: AdminSection
  /** Extra words people use for this page ("ship", "tracking", "refund"). */
  keywords: string[]
  what: string
  how: string[]
}

/**
 * The date buttons every admin page with dates has (RangeControl and DateRangePicker,
 * src/lib/portal/admin/ranges.ts): Today, Month to date, Year to date and Custom.
 * Each page opens on Month to date.
 */
const DATES =
  'The dates are the four buttons at the top: Today, Month to date (from the 1st of this month; the page opens on it), Year to date (from January 1), or Custom.'
const CUSTOM =
  'Custom opens a calendar: click the first day, then the last day (or type them in the Start and End boxes), then press Apply. For one day, click it and press Apply.'

export const GUIDE: GuideEntry[] = [
  {
    section: 'today',
    keywords: ['dashboard', 'start page', 'your day', 'curtis live', 'talk', 'voice', 'follow-ups', 'follow up', 'reminder', 'my quotes', 'home'],
    what: 'Everyone’s start page: what you want to do first, then your follow-ups, quotes and leads.',
    how: [
      '“Talk to Curtis Live” (or one of the tasks under it: Build a quote, Log a call, Add a lead, My follow-ups) opens Curtis Live: tap Talk and say what you need, and he builds the quote, logs the call or adds the lead while you talk, with the work showing on the right.',
      'Curtis Live saves a quote when you tell him to, and sends it to the customer only when you say “send it” and then yes (or press Send quote on the card).',
      'Follow-ups are the days you asked to come back to something (“follow up Friday”). Press Done when it’s handled.',
      '“Use the quote form” builds a quote step by step yourself (or press N).',
      'Expiring soon, Waiting on the customer and Ordered list your own quotes; My leads lists yours.',
    ],
  },
  {
    section: 'overview',
    keywords: ['dashboard', 'home', 'sales today', 'numbers', 'stats', 'chart', 'dates', 'month to date', 'year to date', 'custom', 'calendar'],
    what: 'A quick look at how sales are going, for the dates you pick.',
    how: [
      DATES,
      CUSTOM,
      '“Today” shows today so far, hour by hour.',
      'The small % numbers compare with the same days before (yesterday for Today, the same days last month for Month to date) and with the same days last year. The dates compared are named under the title. Red means it got worse.',
      '“Orders to ship” counts orders from every date, not just the dates picked.',
      'Cancelled and test orders are left out of every number.',
    ],
  },
  {
    section: 'orders',
    keywords: ['order', 'ship', 'shipping', 'shipped', 'tracking', 'fulfilled', 'unfulfilled', 'paid', 'refund', 'cancel', 'invoice', 'fedex'],
    what: 'Every order from Shopify, website orders and orders staff made for customers, newest first.',
    how: [
      'The list opens on Month to date: the orders since the 1st of this month. Pick Today, Year to date or Custom at the top for other dates.',
      CUSTOM,
      'Use the tabs for one kind of order; the numbers on the tabs count the dates picked. Searching looks in the dates picked, and “Search every date” next to the count looks through every order.',
      'Click an order number to see what was bought, the payment, shipping and the address.',
      'On an order, the first badge is payment (Paid, Pending) and the second is shipping (Fulfilled means shipped).',
      'You can only look in the admin. To refund, ship, cancel or edit an order, press “Open in Shopify” on the order.',
      'The number beside Orders in the menu counts orders still to ship.',
    ],
  },
  {
    section: 'customers',
    keywords: ['customer', 'buyer', 'account', 'email', 'phone', 'spent', 'lifetime'],
    what: 'Everyone on the Shopify customer list: buyers, store accounts and email sign-ups.',
    how: [
      'Search by name, email or phone; use the tabs for one group and the sort buttons to reorder.',
      'Click a name to see their orders and details. Orders and spending count all time.',
      'The “New” tab lists who joined on the dates picked: it opens on Month to date, and its date buttons (Today, Year to date, Custom) show when you open it. The other tabs always list every customer.',
      'To change a customer’s details, change them in Shopify.',
    ],
  },
  {
    section: 'leads',
    keywords: ['lead', 'form', 'inquiry', 'contact', 'zoho', 'prospect', 'follow up', 'status', 'claim', 'owner', 'board', 'pipeline', 'hot', 'called them'],
    what: 'People who filled in a form on the website: a price, working with us as a business, or a question.',
    how: [
      'The list and numbers open on Month to date: the leads that came in since the 1st of this month. Pick Today, Year to date or Custom at the top for other dates.',
      'When leads from other dates match the same tabs and search, “Showing” says how many and “Show all” lists them. “Never followed up” counts every lead still New, whatever the dates.',
      'Each lead has an owner: the sales rep working it. Sales reps press Claim to take an unclaimed lead, so nobody else calls; admins give or move a lead with the Owner menu.',
      'The status is the pipeline stage: New, Contacted, Qualified, Quoted, then Won or Lost. On the Board, drag a card to change it.',
      'Gold cards are hot: they asked for a call, the quote is big, or its price lock is ending. After calling someone back, press “Called them”.',
      '“Open” shows the leads still in play (New, Contacted, Qualified and Quoted). Won, Lost, Closed and Spam are hidden.',
      'Click a name to see the whole form. Change the Status at the top right as you follow up: it saves at once and emails nobody.',
      'Website leads also go to Zoho CRM; changing the status here doesn’t change Zoho.',
      'If a Shopify customer has the same email, you see what they bought under “Shopify customer”.',
    ],
  },
  {
    section: 'sales_reps',
    keywords: ['rep', 'sales rep', 'commission', 'my sales', 'leaderboard', 'month to date'],
    what: 'Our sales people and how much each one has sold.',
    how: [
      DATES,
      'A % arrow compares with the same days before (yesterday for Today, the same days last month for Month to date) and with the same days last year.',
      'Dealer, Commercial, Residential and Warranty count only orders with that tag in Shopify.',
      'A sales rep sees their own numbers.',
    ],
  },
  {
    section: 'products',
    keywords: ['product', 'item', 'sku', 'gallon', 'kit', 'stock', 'catalog'],
    what: 'Everything we sell, and how much of each has sold.',
    how: [
      'The list comes from Shopify; change a product in Shopify.',
      'Active (blue) is for sale. Draft and Archived (grey) are hidden from customers.',
      'Units and Sales count the dates picked at the top (the page opens on Month to date; pick Today, Year to date or Custom for others).',
    ],
  },
  {
    section: 'history',
    keywords: ['history', 'trend', 'compare', 'weekly', 'monthly', 'last year', 'year to date'],
    what: 'Sales over time by day, week or month, to compare one time with another.',
    how: [
      'The page opens on Month to date. Pick Today, Year to date, or Custom for any dates back to the start of our order history.',
      CUSTOM,
      'Daily, Weekly or Monthly at the top right splits the dates into days, weeks or months. Until you pick one, it follows the dates.',
      'Sales are order totals after refunds, with tax and shipping. The customer numbers stay all-time.',
    ],
  },
  {
    section: 'discounts',
    keywords: ['discount', 'code', 'coupon', 'promo'],
    what: 'Discount codes and automatic discounts, from Shopify.',
    how: ['To make or change a discount, use Shopify.', 'Orders and Sales count orders that used the code; automatic discounts show 0 because they have no code.'],
  },
  {
    section: 'abandoned',
    keywords: ['abandoned', 'cart', 'checkout', 'did not finish', 'recover'],
    what: 'Shoppers who started paying in the online store but didn’t finish.',
    how: [
      'The list opens on Month to date. Pick Today, Year to date or Custom at the top for other dates. Shopify only keeps recent checkouts, so older dates may be empty.',
      'Click a name to open the customer; “Guest” means there’s no customer record.',
      '“Open cart” opens their checkout with their items still in it.',
    ],
  },
  {
    section: 'quotes',
    keywords: ['quote', 'estimate', 'price', 'proposal', 'reprice', 'checkout link', 'send quote', 'new quote', 'live offer', 'expired', 'call in', 'phone'],
    what: 'Every price quote for roof materials, from the website builder, contractors and staff, from first price to paid order.',
    how: [
      '“New quote” (top right of Quotes, or the quote form on the Dashboard) builds a quote for a caller: find or add the customer, answer the roof questions, see the price, then Save or Save and send.',
      'Or tell Curtis Live on the Dashboard who it’s for and about the roof: he builds it while you talk, saves it when you say, and sends it when you say “send it” and then yes.',
      'A price is a “live offer” that holds for a set time. After that, open the quote and press Reprice for today’s prices.',
      'The buyer pays through a checkout link (a Shopify draft order). When it’s paid, the quote turns Ordered by itself.',
      '“Buyer’s page” opens what the buyer sees. Resend the link from the quote if they lost the email.',
      'A sales rep sees their own quotes and website quotes no rep has yet.',
    ],
  },
  {
    section: 'pricing',
    keywords: ['pricing', 'markup', 'cost', 'tier', 'discount rules', 'price list'],
    what: 'Where quote prices come from: prices, discounts and rules.',
    how: ['A quote gets the single best discount it can; discounts never add together.', 'Changes count for new and repriced quotes. Every change is in the Change log with who made it.'],
  },
  {
    section: 'marketing',
    keywords: ['marketing', 'visits', 'traffic', 'ads', 'google', 'facebook', 'conversion'],
    what: 'How people find the website, and how many become leads and sales.',
    how: [
      'Change the dates at the top right: Today, Month to date (the page opens on it), Year to date, or Custom.',
      CUSTOM,
      'The % arrows compare with the same days before (yesterday for Today, the same days last month for Month to date, the same number of days just before for Custom) and with the same days last year.',
      'A visit ends after 30 minutes with no activity.',
    ],
  },
  {
    section: 'contractors',
    keywords: ['contractor', 'dealer', 'installer', 'map', 'listed', 'contractor page'],
    what: 'Every contractor who sells or installs Crazy Seal, with a map.',
    how: [
      'Click a name to open a contractor and edit their details.',
      '“Listed” contractors get their own page on the website with a quote form, and a pin on the public map.',
      'Spending comes from their Shopify orders. A Pro Hub login is linked here when they have one.',
    ],
  },
  {
    section: 'portal_accounts',
    keywords: ['portal', 'pro hub', 'login', 'invite', 'password', 'sign in'],
    what: 'Every login for the contractor side of the website (the Pro Hub).',
    how: ['“Invite dealer” emails someone a sign-in link.', '“View as” opens the website as that person, to see what they see and help them.', 'Staff can never see or set a contractor’s password.'],
  },
  {
    section: 'view_as',
    keywords: ['view as', 'impersonate', 'see what they see', 'contractor portal', 'help a contractor'],
    what: 'Open the contractor portal as a contractor, to see what they see and help them.',
    how: [
      'It opens in a new tab. Anything you change there is saved as if they did it.',
      'Every view is logged with your name, and ends after 1 hour or when you click “Back to admin”.',
      '“Base view” means they have no login yet.',
    ],
  },
  {
    section: 'applications',
    keywords: ['application', 'become a dealer', 'apply', 'new dealer'],
    what: '“Become a dealer” forms from the website.',
    how: ['Click a name to read the whole form.', 'Set the Status as you work on each one; it saves right away. The menu number counts ones still New.'],
  },
  {
    section: 'accelerator',
    keywords: ['training', 'course', 'lesson', 'module', 'accelerator'],
    what: 'The training course contractors take in their portal.',
    how: ['A module is a group of lessons. Drafts are hidden; publish a module to show it.', 'Changes show in the portal as soon as you save.'],
  },
  {
    section: 'warranties',
    keywords: ['warranty', 'certificate', 'registration', 'claim', 'transfer', 'review', 'photos', 'approve', 'flag'],
    what: 'Warranty sign-ups to check and sort, plus claims and transfers.',
    how: [
      'Registrations are sign-ups with photos, a rating and a review. Claims say the product failed. Transfers are for new owners.',
      'The Registrations list opens on Month to date. Pick Today, Year to date or Custom for other dates. Claims and Transfers always list every date, and the tiles at the top count every registration except “Came in”.',
      'Open one to see the photos and details. Saving changes there doesn’t email anyone.',
      '“Certificate” opens the customer’s warranty certificate. “Resend confirmation emails” sends the confirmation and certificate again.',
    ],
  },
  {
    section: 'projects',
    keywords: ['project', 'case study', 'story', 'gallery', 'website projects'],
    what: 'Stories of finished jobs, with photos, for the website’s Projects page.',
    how: ['“Published” shows on the website; “Hidden” doesn’t.', '“New project” starts a new story. Changes show a few seconds after saving.'],
  },
  {
    section: 'users',
    keywords: ['user', 'staff', 'role', 'permission', 'add staff', 'access', 'password reset'],
    what: 'Everyone who can sign in, and what each staff role can open.',
    how: [
      '“Add staff” gives a new person a login. Developers can add any role; Admins can add Staff and Sales reps.',
      '“Roles & permissions” shows what each role can open. Only Developers change it.',
      'Forgot password: use “Forgot password” on the sign-in page.',
    ],
  },
  {
    section: 'help',
    keywords: ['support', 'ticket', 'bug', 'feature', 'help', 'my tickets', 'report', 'problem'],
    what: 'Support: ask Crazy Curtis, file a ticket, and follow the tickets you filed.',
    how: [
      'File a ticket with Curtis in the chat, or with “Just file a ticket”: pick Bug, Something isn’t working for me, or Feature request, then Urgent or Wishlist.',
      '“Snap this page” adds a picture of the page; “Record a video” records your screen (computer) or camera (phone).',
      'My tickets shows only your tickets. A blue dot means a reply or a status change you haven’t seen.',
      'Statuses: New → In progress → Resolved. Waiting on you means the developers asked you something; add a comment to answer.',
    ],
  },
  {
    section: 'support',
    keywords: ['support inbox', 'tickets', 'assign', 'reply', 'resolve'],
    what: 'Developers only: every ticket from customers, dealers and staff.',
    how: ['Open a ticket to read it, reply, set its status, owner and priority.', 'A reply to a staff ticket shows in their My tickets with a dot.'],
  },
  {
    section: 'ai_review',
    keywords: ['ai review', 'knowledge', 'test cases', 'curtis usage', 'limits'],
    what: 'Developers only: how the AI helpers are doing, their knowledge, and Crazy Curtis’s usage and limits.',
    how: ['Crazy Curtis usage shows today’s use per person, the limits, and the switch that turns him off.'],
  },
]

const label = (s: AdminSection) => ADMIN_SECTIONS.find((x) => x.key === s)!

function words(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2)
}

/** The guide entries that best match a question, the current page's first. */
export function searchGuide(query: string, opts: { sections: readonly AdminSection[]; currentPath?: string; max?: number }): string {
  const q = words(query)
  const scored = GUIDE.map((e) => {
    const l = label(e.section)
    const hay = `${l.label} ${l.group} ${e.keywords.join(' ')} ${e.what} ${e.how.join(' ')}`.toLowerCase()
    let score = 0
    for (const w of q) if (hay.includes(w)) score += 1
    for (const k of e.keywords) if (query.toLowerCase().includes(k)) score += 3
    if (query.toLowerCase().includes(l.label.toLowerCase())) score += 4
    if (opts.currentPath && opts.currentPath.startsWith(l.href.replace(/\/$/, ''))) score += 2
    return { e, score }
  })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, opts.max ?? 3)
  if (!scored.length) return 'The back-office guide has nothing on that. Say you don’t know, and offer to file a ticket so a developer can answer.'
  return scored
    .map(({ e }) => {
      const l = label(e.section)
      const can = opts.sections.includes(e.section)
      return [
        `## ${l.label} (${l.group}) · ${l.href}${can ? '' : ' · THIS PERSON’S ROLE CAN’T OPEN THIS PAGE: say so, and suggest asking an admin'}`,
        e.what,
        ...e.how.map((h) => `- ${h}`),
      ].join('\n')
    })
    .join('\n\n')
}
