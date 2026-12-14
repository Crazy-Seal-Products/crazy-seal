// The wording and layout of the site's emails belong to Crazy Seal, not to whoever is fixing a bug.
// This renders every email the site sends (61 of them: lead, public and portal warranty, quote,
// contractor quote request, team invite, sign-in and set-password, the site chat's and support
// desk's emails, the sales rep's sent quote and its order confirmation from Wave 1, and the
// warranty review's) and compares each, character for character, with how it
// was written (golden-emails.json, rendered by the same scenarios in render-scenarios.mjs). The 40
// from before the production-readiness work were rendered from that commit; the warranty review's
// 16 (received, approved, "we need a little more", the update, "being reviewed", as asked on 2026-12-08,
// and the contractor's copy of a portal registration's approval, asked on 2026-12-10) from the review's
// own work; the sales rep's 5 from Wave 1's phone-call flow (2026-12-08). Whitespace counts.
//
// Changed on purpose on 2026-12-14 (the user's decision, "make sure it does both"): the quote order
// confirmation's "Track your order" button now opens our own order page (/order-status/<id>/?t=…),
// with Shopify's order status page as a second link under it. Only that email's html changed.
//
// What may differ, and nothing else:
//   - a special character is written as its HTML entity (escaping; it displays the same),
//   - a certificate link ends its path with a slash before ?t= (it opens without a redirect),
//   - ids, signatures, sign-in tokens and clock times, which are different on every run.
//
// If this fails, an email's sender, recipients, subject or body changed. That is only right when
// Crazy Seal asked for the change: then regenerate golden-emails.json and say so in the commit.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { renderEmails } from './render-scenarios.mjs'

const golden = JSON.parse(readFileSync(path.join(import.meta.dirname, 'golden-emails.json'), 'utf8'))

const comparable = (value) =>
  String(value ?? '')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\/\?t=/g, '?t=')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>')
    .replace(/\bt=[0-9a-f]{32}/g, 't=<signature>')
    .replace(/\btoken=[0-9a-f]{64}/g, 'token=<token>')
    .replace(/\d{1,2}:\d{2}(:\d{2})? ?(AM|PM)/g, '<time>')

/** The same email in both runs: by recipient and subject, or by position when two share those. */
function pair(before, after, n) {
  const key = (m) => `${m.to}|${comparable(m.subject)}`
  const unique = before.filter((m) => key(m) === key(before[n])).length === 1
  return unique ? (after.find((m) => key(m) === key(before[n])) ?? after[n]) : after[n]
}

test('every existing email has the sender, recipients, subject and body it had before', async () => {
  const now = await renderEmails()
  let compared = 0
  for (const [name, before] of Object.entries(golden.scenarios)) {
    const after = now[name]
    assert.ok(after && !after.error, `${name}: ${after?.error ?? 'did not render'}`)
    if (!before.emails) {
      for (const [part, html] of Object.entries(before)) {
        assert.equal(comparable(after[part]), comparable(html), `${name}: ${part}`)
        compared++
      }
      continue
    }
    assert.equal(after.status, before.status, `${name}: the form's answer`)
    assert.equal(after.emails.length, before.emails.length, `${name}: how many emails`)
    before.emails.forEach((was, n) => {
      const is = pair(before.emails, after.emails, n)
      for (const field of ['from', 'to', 'subject', 'replyTo']) assert.equal(comparable(is?.[field]), comparable(was[field]), `${name} → ${was.to}: ${field}`)
      assert.equal(comparable(is?.html), comparable(was.html), `${name} → ${was.to}: "${was.subject}"`)
      compared++
    })
  }
  // 40 from before the production-readiness work, 5 from Wave 1's phone-call flow and 16 from the
  // warranty review (2026-12-08 and 2026-12-10).
  assert.equal(compared, 61)
})
