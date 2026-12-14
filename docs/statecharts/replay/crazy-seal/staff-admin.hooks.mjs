// Resolve hook for the staff-admin replays (lead-claims, prospects), registered after ../loader.mjs so it
// runs first: swaps the bare Next.js modules that only work inside a request for staff-admin.fakes.mjs.
import { pathToFileURL } from 'node:url'

let fakes = ''
export function initialize(data) {
  fakes = pathToFileURL(data.fakes).href
}

const SWAPPED = new Set(['next/headers', 'next/cache', 'next/server', 'next/navigation'])

export async function resolve(specifier, context, next) {
  if (SWAPPED.has(specifier)) return { url: fakes, shortCircuit: true }
  return next(specifier, context)
}
