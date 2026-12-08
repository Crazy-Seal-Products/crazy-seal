import { NextResponse, type NextRequest } from 'next/server'
import { FINISHED_DAYS, finishedCookie, isFinishedAs, isHomeScreenApp } from '@/lib/home-screen/finished'

/**
 * Remembers on this device that the home screen pop-up is finished for an app (src/lib/home-screen/
 * finished.ts): POST { app: 'portal' | 'admin', done: 'added' | 'declined' }. It only sets a cookie
 * on the browser that asked, so it needs no sign-in; the proxy refuses calls from other sites.
 * "added" wins over "declined", so a later No thanks can't undo it.
 */
export async function POST(request: NextRequest) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  }
  const { app, done } = (body && typeof body === 'object' ? body : {}) as { app?: unknown; done?: unknown }
  if (!isHomeScreenApp(app) || !isFinishedAs(done)) return NextResponse.json({ error: 'Bad request' }, { status: 400 })

  const name = finishedCookie(app)
  const value = request.cookies.get(name)?.value === 'added' ? 'added' : done
  const res = NextResponse.json({ ok: true })
  res.cookies.set(name, value, {
    path: '/',
    maxAge: FINISHED_DAYS * 24 * 60 * 60,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    // The page reads it to decide whether to offer the pop-up.
    httpOnly: false,
  })
  return res
}
