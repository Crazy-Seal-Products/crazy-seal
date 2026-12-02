// next/server in tests: the real NextRequest and NextResponse, with an after() that queues its work
// on globalThis.__cs.after for the test to run (helpers.mjs runAfter()) or leave, to play "the
// server stopped before its background work ran". Next.js's own after() needs a real request.
export { NextRequest, NextResponse } from 'next/server.js'

export function after(task) {
  globalThis.__cs.after.push(typeof task === 'function' ? task : () => task)
}
