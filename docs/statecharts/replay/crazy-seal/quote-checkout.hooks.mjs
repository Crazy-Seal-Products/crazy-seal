// Resolve hook for the quote-checkout replay, registered after ../loader.mjs so it runs first: gives
// the admin and portal actions a next/cache whose revalidatePath does nothing (Next's own needs a
// real request). Everything else resolves as usual.
import { pathToFileURL } from 'node:url'

let fakes = ''
let server = ''
export function initialize(data) {
  fakes = pathToFileURL(data.fakes).href
  server = pathToFileURL(data.server).href
}

// next/server too: the real NextResponse, with an after() that queues its task on
// globalThis.__cs.after (the test runs them, as the end of a request would).
export async function resolve(specifier, context, next) {
  if (specifier === 'next/cache') return { url: fakes, shortCircuit: true }
  if (specifier === 'next/server') return { url: server, shortCircuit: true }
  return next(specifier, context)
}
