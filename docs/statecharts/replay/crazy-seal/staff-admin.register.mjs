import { register } from 'node:module'
import path from 'node:path'

// Like register.mjs, for the staff-admin replays (lead-claims.test.mjs, prospects.test.mjs): runs
// the repo's own src with its installed packages. The database client, the admin sign-in, Gmail
// and live Shopify are swapped for staff-admin.fakes.mjs, and staff-admin.hooks.mjs swaps the bare
// modules that only work inside a Next.js request (next/headers, next/cache, next/server,
// next/navigation). Each replay brings its migration's SQL functions as JavaScript copies
// (lead-claims.fakes.mjs, prospects.fakes.mjs).

const src = path.resolve(import.meta.dirname, '../../../../src')
const fakes = path.join(import.meta.dirname, 'staff-admin.fakes.mjs')
register('../loader.mjs', import.meta.url, {
  data: {
    src,
    swaps: Object.fromEntries(['lib/supabase/admin.ts', 'lib/portal/admin/auth.ts', 'lib/email/gmail.ts', 'lib/shopify/admin.ts'].map((file) => [path.join(src, file), fakes])),
  },
})
register('./staff-admin.hooks.mjs', import.meta.url, { data: { fakes } })
