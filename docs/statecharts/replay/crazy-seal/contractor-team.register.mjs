import { register } from 'node:module'
import path from 'node:path'

// Like register.mjs, for the contractor-team replay: runs the repo's own src with its installed
// packages. The database client, the staff sign-in check, Gmail and live Shopify are swapped for
// contractor-team.fakes.mjs, and contractor-team.hooks.mjs swaps the bare modules that only work
// inside a Next.js request (next/headers, next/cache, next/navigation). The real
// src/lib/pro/view-as.ts and src/lib/pro/auth.ts run, reading the fake browser's cookies.

const src = path.resolve(import.meta.dirname, '../../../../src')
const fakes = path.join(import.meta.dirname, 'contractor-team.fakes.mjs')
register('../loader.mjs', import.meta.url, {
  data: {
    src,
    swaps: {
      [path.join(src, 'lib/supabase/admin.ts')]: fakes,
      [path.join(src, 'lib/portal/admin/auth.ts')]: fakes,
      [path.join(src, 'lib/email/gmail.ts')]: fakes,
      [path.join(src, 'lib/shopify/admin.ts')]: fakes,
    },
  },
})
register('./contractor-team.hooks.mjs', import.meta.url, { data: { fakes } })
