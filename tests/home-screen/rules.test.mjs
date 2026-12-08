// When the "Add Crazy Seal to your home screen" pop-up may appear (src/lib/home-screen/rules.ts and
// settings.ts): from the third visit, two days after the first, two minutes in; No thanks ends it;
// Later brings it back once, a week or more later; adding it ends it.
import test from 'node:test'
import assert from 'node:assert/strict'

const { noteVisit, popupDueAt, noteShown, noteAnswer, isLastChance, isQuietPage, readRecord, withDeviceAnswer, deviceAnswerFor } = await import('@/lib/home-screen/rules')
const { HOME_SCREEN_POPUP: S } = await import('@/lib/home-screen/settings')

const MIN = 60_000
const DAY = 24 * 60 * MIN
const T0 = Date.UTC(2026, 11, 8, 15, 0)

/** Visits starting at these times, each lasting a few minutes of page views. */
function visits(...starts) {
  let rec = null
  for (const at of starts) {
    rec = noteVisit(rec, at)
    rec = noteVisit(rec, at + 1 * MIN)
  }
  return rec
}

test('the settings say what the brief asked: third visit, a couple of days in, a few minutes into it, phones and tablets', () => {
  assert.equal(S.fromVisit, 3)
  assert.equal(S.daysAfterFirstVisit, 2)
  assert.equal(S.minutesIntoVisit, 2)
  assert.equal(S.maxTimes, 2)
  assert.equal(S.phonesAndTabletsOnly, true)
})

test('a visit is counted once; a new one starts after 30 minutes with nothing opened', () => {
  let rec = noteVisit(null, T0)
  assert.equal(rec.visits, 1)
  rec = noteVisit(rec, T0 + 10 * MIN)
  rec = noteVisit(rec, T0 + 35 * MIN) // 25 minutes after the last page: the same visit
  assert.equal(rec.visits, 1)
  rec = noteVisit(rec, T0 + 66 * MIN) // 31 minutes after: a new visit
  assert.equal(rec.visits, 2)
  assert.equal(rec.visitStartedAt, T0 + 66 * MIN)
  // A clock set back doesn't start visits or move the last-seen time backwards.
  const back = noteVisit(rec, T0)
  assert.equal(back.visits, 2)
  assert.equal(back.lastSeenAt, rec.lastSeenAt)
})

test('not on the first two visits, however long they last', () => {
  assert.equal(popupDueAt(visits(T0)), null)
  assert.equal(popupDueAt(visits(T0, T0 + 3 * DAY)), null)
})

test('third visit two or more days after the first: due two minutes into it', () => {
  const start = T0 + 3 * DAY
  const rec = visits(T0, T0 + DAY, start)
  assert.equal(rec.visits, 3)
  assert.equal(popupDueAt(rec), start + 2 * MIN)
})

test('third visit on the first day: waits until two days after the first visit', () => {
  const rec = visits(T0, T0 + 2 * 60 * MIN, T0 + 4 * 60 * MIN)
  assert.equal(rec.visits, 3)
  assert.equal(popupDueAt(rec), T0 + 2 * DAY)
})

test('once per visit: after it shows, not again in the same visit', () => {
  const start = T0 + 3 * DAY
  let rec = visits(T0, T0 + DAY, start)
  rec = noteShown(rec, start + 2 * MIN)
  assert.equal(rec.times, 1)
  assert.equal(popupDueAt(rec), null)
})

test('No thanks: never again', () => {
  const start = T0 + 3 * DAY
  let rec = visits(T0, T0 + DAY, start)
  rec = noteAnswer(noteShown(rec, start + 2 * MIN), 'no', start + 3 * MIN)
  assert.equal(rec.done, 'declined')
  for (const later of [start + 8 * DAY, start + 90 * DAY]) assert.equal(popupDueAt(noteVisit(rec, later)), null)
})

test('added: never again', () => {
  const start = T0 + 3 * DAY
  let rec = visits(T0, T0 + DAY, start)
  rec = noteAnswer(noteShown(rec, start + 2 * MIN), 'added', start + 3 * MIN)
  assert.equal(rec.done, 'added')
  assert.equal(popupDueAt(noteVisit(rec, start + 30 * DAY)), null)
})

test('Later: once more, on a visit a week or more later, and that time it is the last chance', () => {
  const start = T0 + 3 * DAY
  let rec = visits(T0, T0 + DAY, start)
  assert.equal(isLastChance(rec), false)
  rec = noteAnswer(noteShown(rec, start + 2 * MIN), 'later', start + 3 * MIN)
  assert.equal(rec.done, null)
  // A visit three days later: not yet.
  let r = noteVisit(rec, start + 3 * DAY)
  assert.ok(popupDueAt(r) > start + 3 * DAY + 2 * MIN, 'held until a week after Later')
  // A visit eight days later: due, and it's the last chance (no Later button).
  const back = start + 8 * DAY
  r = noteVisit(rec, back)
  assert.equal(popupDueAt(r), back + 2 * MIN)
  assert.equal(isLastChance(r), true)
  // Later (or closing it) on the last chance ends it, like No thanks.
  r = noteAnswer(noteShown(r, back + 2 * MIN), 'later', back + 3 * MIN)
  assert.equal(r.done, 'declined')
  assert.equal(popupDueAt(noteVisit(r, back + 60 * DAY)), null)
})

test('a showing nobody answered (tab closed, phone locked) counts as Later', () => {
  const start = T0 + 3 * DAY
  let rec = noteShown(visits(T0, T0 + DAY, start), start + 2 * MIN)
  // Next visit two days later: held back a week like Later.
  assert.ok(popupDueAt(noteVisit(rec, start + 2 * DAY)) >= start + 2 * MIN + 7 * DAY)
  // The second showing, also unanswered: that was the last; it never appears again.
  const back = start + 9 * DAY
  rec = noteShown(noteVisit(rec, back), back + 2 * MIN)
  assert.equal(rec.times, 2)
  assert.equal(popupDueAt(noteVisit(rec, back + 30 * DAY)), null)
})

test('quiet pages: getting started (onboarding) and training never get it', () => {
  assert.equal(isQuietPage('/portal/training/'), true)
  assert.equal(isQuietPage('/portal/training/estimating-101'), true)
  // Thread 10's onboarding: the steps, the practice quote, order and warranty, and the quiz.
  for (const p of ['/portal/get-started/', '/portal/get-started/quote/', '/portal/get-started/order', '/portal/get-started/warranty/', '/portal/get-started/quiz/']) {
    assert.equal(isQuietPage(p), true, p)
  }
  assert.equal(isQuietPage('/portal/modules/sales/'), true)
  assert.equal(isQuietPage('/portal/'), false)
  assert.equal(isQuietPage('/portal/quotes/'), false)
  assert.equal(isQuietPage('/portal/trainingx/'), false)
  // Onboarding's practice steps open ordinary pages with ?practice=1.
  assert.equal(isQuietPage('/portal/resources/', '?practice=1'), true)
  assert.equal(isQuietPage('/portal/customer-view/', '?tab=x&practice=1'), true)
  assert.equal(isQuietPage('/portal/resources/', ''), false)
  assert.equal(isQuietPage('/portal/resources/', '?practice='), false)
  assert.equal(isQuietPage('/portal/resources/', '?practice=0'), false)
})

test('Safari wiped the storage: what the device remembers (the server’s cookie) carries on', () => {
  const fresh = visits(T0) // a brand-new record after the wipe
  // Their first chance was used: the next showing is the last, with no Later.
  const afterLater = withDeviceAnswer(fresh, 'later')
  assert.equal(afterLater.times, 1)
  assert.equal(isLastChance(afterLater), true)
  // No thanks or added: still the end.
  assert.equal(popupDueAt(noteVisit(withDeviceAnswer(fresh, 'declined'), T0 + 30 * DAY)), null)
  assert.equal(withDeviceAnswer(fresh, 'added').done, 'added')
  // Nothing remembered, or a record that already knows more: unchanged.
  assert.deepEqual(withDeviceAnswer(fresh, null), fresh)
  const shownTwice = { ...fresh, times: 2 }
  assert.deepEqual(withDeviceAnswer(shownTwice, 'later'), shownTwice)
})

test('what the device should remember for a record (sent again if a send was lost)', () => {
  const start = T0 + 3 * DAY
  const rec = visits(T0, T0 + DAY, start)
  assert.equal(deviceAnswerFor(rec), null)
  const once = noteShown(rec, start + 2 * MIN)
  assert.equal(deviceAnswerFor(once), 'later')
  // The last chance shown and left unanswered ends it.
  assert.equal(deviceAnswerFor(noteShown(once, start + 9 * DAY)), 'declined')
  assert.equal(deviceAnswerFor(noteAnswer(once, 'no', start)), 'declined')
  assert.equal(deviceAnswerFor(noteAnswer(once, 'added', start)), 'added')
})

test('a stored record that is missing, broken or the wrong shape starts fresh', () => {
  assert.equal(readRecord(null), null)
  assert.equal(readRecord('not json'), null)
  assert.equal(readRecord('[]'), null)
  assert.equal(readRecord('{"visits":"3"}'), null)
  assert.equal(readRecord(JSON.stringify({ ...visits(T0), done: 'maybe' })), null)
  const rec = visits(T0, T0 + DAY)
  assert.deepEqual(readRecord(JSON.stringify(rec)), rec)
})
