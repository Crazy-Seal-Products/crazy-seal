// Resolve hook for the warranty review replay, registered after ../loader.mjs so it runs first:
// bare package names that get a fake (data.packages: { 'next/headers': '/abs/fake.mjs' }). A fake
// that needs the real package imports it with its file extension ('next/server.js'), which this
// hook leaves alone.
import { pathToFileURL } from 'node:url'

let packages = {}
export function initialize(data) {
  packages = Object.fromEntries(Object.entries(data.packages).map(([name, file]) => [name, pathToFileURL(file).href]))
}

export async function resolve(specifier, context, next) {
  const fake = packages[specifier]
  if (fake && context.parentURL !== fake) return { url: fake, shortCircuit: true }
  return next(specifier, context)
}
