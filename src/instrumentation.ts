/**
 * Next.js instrumentation. onRequestError is called for every error thrown
 * while the server handles a request: rendering a page, running a route
 * handler, or running a server action. It hands each one to the error
 * tracker (src/lib/ops/errors.ts). Before this file existed those errors
 * went to the log and nowhere else.
 */

export function register() {
  // Nothing to start: reporting is one call per error.
}

interface RequestInfo {
  path: string
  method: string
}

interface ErrorContext {
  routerKind: 'Pages Router' | 'App Router'
  routePath: string
  routeType: 'render' | 'route' | 'action' | 'proxy' | 'middleware'
}

export async function onRequestError(error: unknown, request: RequestInfo, context: ErrorContext): Promise<void> {
  // The tracker uses Node APIs; this hook also loads in the edge runtime.
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const err = error as { message?: string; stack?: string; digest?: string }
  // redirect() and notFound() travel as thrown errors. They aren't failures.
  if (typeof err?.digest === 'string' && /^(NEXT_REDIRECT|NEXT_NOT_FOUND|NEXT_HTTP_ERROR_FALLBACK)/.test(err.digest)) return
  const { errorKind, reportError } = await import('@/lib/ops/errors')
  // The kind of error, the route and the digest only: never the message, stack or address.
  await reportError({
    source: 'server',
    kind: errorKind(error),
    digest: err?.digest ?? null,
    method: request?.method ?? null,
    route: context ? `${context.routePath} (${context.routeType})` : null,
  })
}
