// Resolve hook for the curtis-cards replay, registered after ../loader.mjs so it runs first: swaps
// the bare packages that would reach a live system, or only work inside a Next.js request, for the
// tests folder's fakes (data.packages: { name: absolute path }). A fake that needs the real package
// imports it with its file extension ('next/server.js'), which this hook leaves alone.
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
