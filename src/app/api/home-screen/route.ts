import { NextResponse, type NextRequest } from 'next/server'
import { DEVICE_ANSWER_DAYS, answerCookie, isDeviceAnswer, isHomeScreenApp, strongerAnswer } from '@/lib/home-screen/finished'

/**
 * Remembers on this device how the home screen pop-up went for an app (src/lib/home-screen/
 * finished.ts): POST { app: 'portal' | 'admin', done: 'later' | 'declined' | 'added' }. It only sets
 * a cookie on the browser that asked, so it needs no sign-in; the proxy refuses calls from other
 * sites. The stronger answer is kept (added over declined over later), so nothing undoes an ending.
 */
export async function POST(request: NextRequest) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  }
  const { app, done } = (body && typeof body === 'object' ? body : {}) as { app?: unknown; done?: unknown }
  if (!isHomeScreenApp(app) || !isDeviceAnswer(done)) return NextResponse.json({ error: 'Bad request' }, { status: 400 })

  const name = answerCookie(app)
  const kept = request.cookies.get(name)?.value
  const res = NextResponse.json({ ok: true })
  res.cookies.set(name, strongerAnswer(isDeviceAnswer(kept) ? kept : null, done), {
    path: '/',
    maxAge: DEVICE_ANSWER_DAYS * 24 * 60 * 60,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    // The page reads it to decide whether to offer the pop-up.
    httpOnly: false,
  })
  return res
}
