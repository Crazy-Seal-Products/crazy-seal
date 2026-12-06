import { register } from 'node:module'
import path from 'node:path'

// For the contractor-records replays that need the contractor portal (contractor-records-portal and
// contractor-records-sync): the real portal sign-in (a Pro Hub session cookie), the real admin
// sign-in and the real import script. Fakes: the Supabase clients (database and auth), Gmail, live
// Shopify, the browser's cookies, Next's cache and after(), and the import script's Excel reader
// (contractor-records.hooks.mjs, registered last so it runs first).

const src = path.resolve(import.meta.dirname, '../../../../src')
const fakes = path.join(import.meta.dirname, 'fakes.mjs')
const viewAsFakes = path.join(import.meta.dirname, 'fakes-view-as.mjs')
const recordsFakes = path.join(import.meta.dirname, 'contractor-records.fakes.mjs')
register('./loader-view-as.mjs', import.meta.url, {
  data: {
    src,
    swaps: {
      [path.join(src, 'lib/supabase/admin.ts')]: fakes,
      [path.join(src, 'lib/supabase/server.ts')]: viewAsFakes,
      [path.join(src, 'lib/shopify/admin.ts')]: fakes,
      [path.join(src, 'lib/email/gmail.ts')]: fakes,
    },
    bare: { 'next/headers': viewAsFakes, 'next/server': path.join(import.meta.dirname, 'fakes-next-server.mjs') },
  },
})
register('./contractor-records.hooks.mjs', import.meta.url, { data: { fakes: recordsFakes } })
