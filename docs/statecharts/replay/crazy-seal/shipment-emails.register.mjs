import { register } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

// For the shipment-emails replay: runs the repo's own src with its installed packages and the same
// fakes as tests/register.mjs (tests/fakes): the database (the fake Supabase, with 062's
// order_shipment_notice and the outbox's functions from tests/helpers.mjs), Gmail's SMTP transport,
// and the parts of Next.js that only work inside a request (after(), cookies(), headers()). The
// replay reads the order fixtures in tests/orders/fixtures.mjs, so the two never drift apart.

const root = path.resolve(import.meta.dirname, '../../../..')
const src = path.join(root, 'src')
const fake = (name) => path.join(root, 'tests/fakes', name)

register('../loader.mjs', import.meta.url, {
  data: { src, swaps: { [path.join(src, 'lib/supabase/admin.ts')]: fake('supabase.mjs'), [path.join(src, 'lib/supabase/server.ts')]: fake('supabase-server.mjs') } },
})
// Registered second, so it runs first: bare package names that get a fake.
register(pathToFileURL(path.join(root, 'tests/hooks.mjs')).href, import.meta.url, {
  data: {
    packages: {
      nodemailer: fake('nodemailer.mjs'),
      'next/server': fake('next-server.mjs'),
      'next/headers': fake('next-headers.mjs'),
      'next/cache': fake('next-cache.mjs'),
      'next/navigation': fake('next-navigation.mjs'),
      'server-only': fake('empty.mjs'),
    },
  },
})
register(pathToFileURL(path.join(root, 'tests/tsx-hooks.mjs')).href, import.meta.url)
