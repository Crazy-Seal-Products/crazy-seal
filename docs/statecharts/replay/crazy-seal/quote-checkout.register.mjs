import { register } from 'node:module'
import path from 'node:path'

// Like register.mjs, for the quote-checkout replay: runs the repo's own src with its installed
// packages, with the database, Shopify's Admin API, Gmail, the admin and portal sign-ins, the price
// list loader and a contractor's order count swapped for quote-checkout.fakes.mjs, and
// quote-checkout.hooks.mjs swapping next/cache.

const src = path.resolve(import.meta.dirname, '../../../../src')
const fakes = path.join(import.meta.dirname, 'quote-checkout.fakes.mjs')
register('../loader.mjs', import.meta.url, {
  data: {
    src,
    swaps: Object.fromEntries(
      [
        'lib/supabase/admin.ts',
        'lib/shopify/admin.ts',
        'lib/email/gmail.ts',
        'lib/portal/admin/auth.ts',
        'lib/portal/admin/reps.ts',
        'lib/contractor/guard.ts',
        'lib/pricing/load.ts',
        'lib/pricing/order-count.ts',
      ].map((file) => [path.join(src, file), fakes]),
    ),
  },
})
register('./quote-checkout.hooks.mjs', import.meta.url, { data: { fakes, server: path.join(import.meta.dirname, 'fakes-quote-next.mjs') } })
