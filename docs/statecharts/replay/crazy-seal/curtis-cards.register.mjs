import { register } from 'node:module'
import path from 'node:path'

// Like register.mjs, for the curtis-cards replay: runs the repo's own src with its installed
// packages, with the fakes the tests folder uses (tests/fakes): the database (tests/helpers.mjs
// setup() builds it on globalThis.__cs), the staff sign-in, Gmail's transport (each email is
// recorded, none is sent), and the parts of Next.js that only work inside a request (after(),
// cookies(), headers(), revalidatePath). curtis-cards.hooks.mjs swaps those bare packages. The real
// confirm routes, decideAction, getViewerState, View as and the support tickets code run.

const root = path.resolve(import.meta.dirname, '../../../..')
const src = path.join(root, 'src')
const fake = (name) => path.join(root, 'tests/fakes', name)
register('../loader.mjs', import.meta.url, {
  data: {
    src,
    swaps: {
      [path.join(src, 'lib/supabase/admin.ts')]: fake('supabase.mjs'),
      [path.join(src, 'lib/supabase/server.ts')]: fake('supabase-server.mjs'),
    },
  },
})
register('./curtis-cards.hooks.mjs', import.meta.url, {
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
