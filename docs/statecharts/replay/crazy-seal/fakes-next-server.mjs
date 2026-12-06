// next/server for replays: the real module, except after(), which needs a Next.js request. Here it
// runs its task on a later tick and keeps the promise in globalThis.__after.
export { NextRequest, NextResponse } from 'next/server.js'
export function after(task) {
  ;(globalThis.__after ??= []).push(Promise.resolve().then(() => (typeof task === 'function' ? task() : task)))
}
