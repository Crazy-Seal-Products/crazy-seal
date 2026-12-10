import { register } from 'node:module'
import path from 'node:path'

// Runs the repo's own src (TypeScript, straight from disk) with its installed packages, and swaps
// everything that would reach a live system for a fake in tests/fakes: the database, Gmail's SMTP
// transport, and the parts of Next.js that only work inside a real request (after(), cookies(),
// headers(), revalidatePath, redirect). Network calls go through globalThis.fetch, which each test
// replaces. See tests/README.md.

const src = path.resolve(import.meta.dirname, '../src')
const fake = (name) => path.join(import.meta.dirname, 'fakes', name)

register('../docs/statecharts/replay/loader.mjs', import.meta.url, {
  data: { src, swaps: { [path.join(src, 'lib/supabase/admin.ts')]: fake('supabase.mjs'), [path.join(src, 'lib/supabase/server.ts')]: fake('supabase-server.mjs') } },
})
// Registered second, so it runs first: bare package names that get a fake.
register('./hooks.mjs', import.meta.url, {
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
// The repo's .tsx files (JSX), compiled on load: see tsx-hooks.mjs.
register('./tsx-hooks.mjs', import.meta.url)
