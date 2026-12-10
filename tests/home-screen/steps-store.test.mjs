// What the host mounted in the portal and the admin shows (src/components/home-screen/useHomeScreen.ts,
// the steps store): the steps, asked for by a menu item or the computer's code, or after the browser's
// one tap on a phone or tablet, a note on where the app went (Android may leave it in the apps list).
import test from 'node:test'
import assert from 'node:assert/strict'

const { requestSteps, showInstalled, closeSteps, currentStepsRequest } = await import('@/components/home-screen/useHomeScreen')

test('the installed note takes the steps’ place, and keeps where focus goes back to', () => {
  const button = { name: 'menu button' }
  requestSteps('portal', button)
  assert.deepEqual(currentStepsRequest(), { app: 'portal', returnTo: button, kind: 'steps' })
  showInstalled('portal')
  assert.deepEqual(currentStepsRequest(), { app: 'portal', returnTo: button, kind: 'installed' })
  closeSteps()
  assert.equal(currentStepsRequest(), null)
  // From a menu item: its own button.
  showInstalled('admin', button)
  assert.deepEqual(currentStepsRequest(), { app: 'admin', returnTo: button, kind: 'installed' })
  closeSteps()
  // Another app's steps don't lend it theirs.
  requestSteps('admin', button)
  showInstalled('portal')
  assert.deepEqual(currentStepsRequest(), { app: 'portal', returnTo: null, kind: 'installed' })
  closeSteps()
})

test('the browser saying it installed closes the steps, but not the note on where it went', () => {
  requestSteps('portal', null)
  closeSteps({ keepInstalled: true })
  assert.equal(currentStepsRequest(), null, 'the steps close, as before')
  showInstalled('portal')
  closeSteps({ keepInstalled: true })
  assert.equal(currentStepsRequest()?.kind, 'installed', 'the note stays until Got it')
  closeSteps()
  assert.equal(currentStepsRequest(), null)
})

test('the note’s tip says where to find the app and how to put it on the home screen', async () => {
  const { readFileSync } = await import('node:fs')
  const path = await import('node:path')
  const core = readFileSync(path.resolve(import.meta.dirname, '../../src/components/home-screen/core.tsx'), 'utf8')
  const tip = /export function notOnHomeScreen[\s\S]*?return `([^`]+)`/.exec(core)?.[1]
  assert.ok(tip, 'notOnHomeScreen')
  for (const words of ['apps list', 'Swipe up', 'press and hold ${name}', 'Add to Home', 'drag it onto your home screen']) assert.ok(tip.includes(words), words)
})
