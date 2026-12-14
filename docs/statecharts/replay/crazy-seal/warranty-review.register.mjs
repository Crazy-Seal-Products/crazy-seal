import { register } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

// Like contractor-team.register.mjs, for the warranty review replay: runs the repo's own src with
// its installed packages. It uses the tests' fakes (tests/fakes: the database, Gmail's transport,
// after(), revalidatePath, redirect), so the database has tests/helpers.mjs's copies of 039's
// outbox_claim and 060's warranty_review_step, and swaps in warranty-review.fakes.mjs for what has
// to be per staff member: the Admin sign-in (next/headers' cookies, src/lib/supabase/server.ts).

const root = path.resolve(import.meta.dirname, '../../../..')
const src = path.join(root, 'src')
const fake = (name) => path.join(root, 'tests/fakes', name)
const mine = path.join(import.meta.dirname, 'warranty-review.fakes.mjs')

register('../loader.mjs', import.meta.url, {
  data: { src, swaps: { [path.join(src, 'lib/supabase/admin.ts')]: fake('supabase.mjs'), [path.join(src, 'lib/supabase/server.ts')]: mine } },
})
register('./warranty-review.hooks.mjs', import.meta.url, {
  data: {
    packages: {
      nodemailer: fake('nodemailer.mjs'),
      'next/server': fake('next-server.mjs'),
      'next/headers': mine,
      'next/cache': fake('next-cache.mjs'),
      'next/navigation': fake('next-navigation.mjs'),
      'server-only': fake('empty.mjs'),
    },
  },
})
// Curtis Live's tools import .tsx files (JSX), compiled on load as in the tests.
register(pathToFileURL(path.join(root, 'tests/tsx-hooks.mjs')).href, import.meta.url)
