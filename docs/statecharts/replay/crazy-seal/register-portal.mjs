import { register } from 'node:module'
import path from 'node:path'

// For the contractor portal replays (view-as-portal.test.mjs, pro-access-portal.test.mjs). Unlike
// register-view-as.mjs, the real View as code and the real admin sign-in
// (src/lib/portal/admin/auth.ts) run here: only the Supabase clients (database and auth), live
// Shopify, Gmail, the browser's cookies and headers, and Turnstile's bot check (fakes-turnstile.mjs)
// are fakes.

const src = path.resolve(import.meta.dirname, '../../../../src')
const fakes = path.join(import.meta.dirname, 'fakes.mjs')
const viewAsFakes = path.join(import.meta.dirname, 'fakes-view-as.mjs')
register('./loader-view-as.mjs', import.meta.url, {
  data: {
    src,
    swaps: {
      [path.join(src, 'lib/supabase/admin.ts')]: fakes,
      [path.join(src, 'lib/supabase/server.ts')]: viewAsFakes,
      [path.join(src, 'lib/shopify/admin.ts')]: fakes,
      [path.join(src, 'lib/email/gmail.ts')]: fakes,
      [path.join(src, 'lib/turnstile.ts')]: path.join(import.meta.dirname, 'fakes-turnstile.mjs'),
    },
    bare: { 'next/headers': viewAsFakes },
  },
})
