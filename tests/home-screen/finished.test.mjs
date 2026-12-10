// The pop-up's final answer on a device (src/lib/home-screen/finished.ts, /api/home-screen): a cookie
// the server sets, so Safari's seven-day wipe of a site's storage can't bring back a pop-up someone
// said No thanks to.
import test from 'node:test'
import assert from 'node:assert/strict'
import { post, setup } from '../helpers.mjs'

const { POST } = await import('@/app/api/home-screen/route')
const { answerCookie, answerFromCookies, DEVICE_ANSWER_DAYS, strongerAnswer, isFinal } = await import('@/lib/home-screen/finished')

const setCookie = (res) => res.headers.get('set-cookie') ?? ''

test('No thanks: a long-lived cookie for that app, set by the server, that the page can read', async () => {
  setup()
  const res = await post(POST, '/api/home-screen/', { app: 'portal', done: 'declined' })
  assert.equal(res.status, 200)
  const c = setCookie(res)
  assert.match(c, /^cs_home_screen_portal=declined;/)
  assert.match(c, new RegExp(`Max-Age=${DEVICE_ANSWER_DAYS * 86400}`))
  assert.match(c, /Path=\//)
  assert.match(c, /SameSite=lax/i)
  assert.doesNotMatch(c, /HttpOnly/i)
})

test('added wins: a later No thanks never undoes it', async () => {
  setup()
  const res = await post(POST, '/api/home-screen/', { app: 'admin', done: 'declined' }, { cookies: { cs_home_screen_admin: 'added' } })
  assert.match(setCookie(res), /^cs_home_screen_admin=added;/)
  const again = await post(POST, '/api/home-screen/', { app: 'admin', done: 'added' }, { cookies: { cs_home_screen_admin: 'declined' } })
  assert.match(setCookie(again), /^cs_home_screen_admin=added;/)
})

test('Later is kept, but never over an ending; an ending always replaces it', async () => {
  setup()
  let res = await post(POST, '/api/home-screen/', { app: 'portal', done: 'later' })
  assert.match(setCookie(res), /^cs_home_screen_portal=later;/)
  res = await post(POST, '/api/home-screen/', { app: 'portal', done: 'later' }, { cookies: { cs_home_screen_portal: 'declined' } })
  assert.match(setCookie(res), /^cs_home_screen_portal=declined;/)
  res = await post(POST, '/api/home-screen/', { app: 'portal', done: 'declined' }, { cookies: { cs_home_screen_portal: 'later' } })
  assert.match(setCookie(res), /^cs_home_screen_portal=declined;/)
  // A cookie someone edited by hand counts as nothing.
  res = await post(POST, '/api/home-screen/', { app: 'portal', done: 'later' }, { cookies: { cs_home_screen_portal: 'forever' } })
  assert.match(setCookie(res), /^cs_home_screen_portal=later;/)
  assert.equal(strongerAnswer(null, 'later'), 'later')
  assert.equal(strongerAnswer('added', 'declined'), 'added')
  assert.equal(isFinal('later'), false)
  assert.equal(isFinal('declined'), true)
})

test('anything else is refused and sets nothing', async () => {
  setup()
  for (const body of [{ app: 'public', done: 'declined' }, { app: 'portal', done: 'maybe' }, { app: 'portal', done: 'Later' }, { app: ['portal'], done: 'added' }, null, 'portal']) {
    const res = await post(POST, '/api/home-screen/', body)
    assert.equal(res.status, 400, JSON.stringify(body))
    assert.equal(setCookie(res), '')
  }
  const notJson = await post(POST, '/api/home-screen/', '{not json')
  assert.equal(notJson.status, 400)
})

test('the page reads its app’s answer, and only a known one', () => {
  assert.equal(answerCookie('portal'), 'cs_home_screen_portal')
  assert.equal(answerFromCookies('a=1; cs_home_screen_portal=declined; b=2', 'portal'), 'declined')
  assert.equal(answerFromCookies('cs_home_screen_portal=declined', 'admin'), null)
  assert.equal(answerFromCookies('cs_home_screen_admin=added', 'admin'), 'added')
  assert.equal(answerFromCookies('cs_home_screen_admin=whatever', 'admin'), null)
  assert.equal(answerFromCookies('cs_home_screen_admin=later', 'admin'), 'later')
  assert.equal(answerFromCookies('', 'portal'), null)
})
