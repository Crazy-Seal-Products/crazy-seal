// A read-only report of the Shopify customers linked to contractors, by what each link rests on.
// The sync used to link on a matching phone, company or name as well as on email; this lists the
// links that don't rest on an email so staff can review them before a contractor is invited to the
// portal (a link shows that customer's orders there and counts them toward the discount tiers).
//
// It only reads. It changes no link and writes nothing; to unlink a customer, use the contractor's
// page in the admin.
//
// Run:
//   node --env-file=.env.local scripts/report-contractor-links.mjs            the links to review
//   node --env-file=.env.local scripts/report-contractor-links.mjs --all      every link
//   node --env-file=.env.local scripts/report-contractor-links.mjs --csv      as CSV (to open in a spreadsheet)
//
// Needs Node 22.18+ (it loads the app's TypeScript directly).
import { register } from 'node:module'
import { createClient } from '@supabase/supabase-js'

// The app's imports leave off ".ts"; add it for files under src.
register(
  'data:text/javascript,' +
    encodeURIComponent(`
      import { existsSync } from 'node:fs'
      import { fileURLToPath } from 'node:url'
      export async function resolve(specifier, context, next) {
        if (specifier.startsWith('.') && context.parentURL?.endsWith('.ts')) {
          const url = new URL(specifier + '.ts', context.parentURL)
          if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true }
        }
        return next(specifier, context)
      }
    `),
)

const all = process.argv.includes('--all')
const csv = process.argv.includes('--csv')
const { auditContractorLinks } = await import('../src/lib/contractors/link-audit.ts')
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } })
const links = await auditContractorLinks(db)

const WHY = {
  email: 'same email',
  email_unverified: 'same email, but Shopify has not verified it',
  phone: 'same phone only',
  company: 'same company name only',
  name: 'same name only',
  none: 'nothing matches now (linked by hand, or details changed since)',
  customer_missing: 'the customer is not in the Shopify copy',
  customer_deleted: 'the customer was deleted in Shopify',
}
const review = links.filter((l) => l.basis !== 'email')
const shown = all ? links : review

if (csv) {
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
  console.log(['contractor', 'contractor_slug', 'contractor_email', 'listed', 'portal_members', 'customer', 'customer_email', 'orders', 'lifetime_spend', 'link_rests_on', 'also_matches', 'admin_page'].join(','))
  for (const l of shown) {
    console.log(
      [l.contractor.name, l.contractor.slug, l.contractor.email, l.contractor.listed ? 'yes' : 'no', l.portalMembers, l.customer.name, l.customer.email, l.customer.orders, l.customer.spent, WHY[l.basis], l.matches.join(' + '), `/portal/admin/dealers/contractors/${l.contractor.id}/`]
        .map(cell)
        .join(','),
    )
  }
} else {
  const count = (basis) => links.filter((l) => l.basis === basis).length
  console.log(`${links.length} links on ${new Set(links.map((l) => l.contractor.id)).size} contractors.`)
  for (const basis of Object.keys(WHY)) if (count(basis)) console.log(`  ${String(count(basis)).padStart(4)}  ${WHY[basis]}`)
  console.log(`\n${review.length} to review${all ? ' (showing every link)' : ''}:\n`)
  for (const l of shown) {
    const exposure = l.portalMembers ? `${l.portalMembers} portal member${l.portalMembers === 1 ? '' : 's'} can see these orders` : 'nobody on its portal yet'
    console.log(`${l.contractor.name}  (/contractor/${l.contractor.slug}, ${l.contractor.email ?? 'no email'}; ${exposure})`)
    console.log(`    ← ${l.customer.name}  ${l.customer.email ?? 'no email'}  ${l.customer.orders} orders${l.customer.spent == null ? '' : `, $${l.customer.spent.toFixed(2)} lifetime`}`)
    console.log(`      ${WHY[l.basis]}${l.matches.length > 1 ? ` (also: ${l.matches.slice(1).join(', ')})` : ''}`)
  }
  console.log('\nNothing was changed. To unlink one, open the contractor in the admin (Contractors → the contractor → Shopify customers).')
}
