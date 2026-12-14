// Curtis explains anything a "?" explains: every help note in the admin is collected
// (scripts/build-help-notes.mjs, run by npm run dev and npm run build) into his back-office guide
// (backoffice_help).
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'

const { HELP_NOTES } = await import('@/lib/agent/staff/help-notes.generated')
const { searchGuide, searchHelpNotes } = await import('@/lib/agent/staff/guide')

const ROOT = path.resolve(import.meta.dirname, '../..')

test('the collector reads every page’s notes (npm run dev and build refresh the collection)', () => {
  const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts/build-help-notes.mjs'), '--dry'], { cwd: ROOT, encoding: 'utf8' })
  const count = Number(out.match(/(\d+) help notes/)?.[1])
  assert.ok(count > 500, out)
  assert.ok(HELP_NOTES.length > 500, `every page's notes are in (${HELP_NOTES.length})`)
  for (const n of HELP_NOTES) assert.ok(n.where && n.on && n.note.length > 12, JSON.stringify(n))
})

test('a page’s numbers, columns and panels are each there, with what they’re on', () => {
  const overview = HELP_NOTES.filter((n) => n.where === '/portal/admin/')
  const on = overview.map((n) => n.on)
  for (const tile of ['Sales', 'Orders', 'Average order', 'Units sold', 'Refunded']) assert.ok(on.includes(tile), `Overview's ${tile}`)
  assert.match(overview.find((n) => n.on === 'Average order').note, /Sales divided by the number of orders/)
  // A sidebar page's own line, and an object note's points.
  assert.ok(HELP_NOTES.some((n) => n.on === 'Abandoned carts (menu)'))
  assert.ok(HELP_NOTES.some((n) => n.note.includes('• ')), 'points are kept')
  // Names used inside notes are filled in.
  assert.ok(HELP_NOTES.some((n) => n.note.includes('Curtis Live')))
})

test('“what does average order mean” finds that note; the page they’re on counts first', () => {
  const found = searchHelpNotes('what does average order mean?')
  assert.equal(found[0].on, 'Average order')
  // Several pages have an "Orders" number: on Overview, Overview's comes first.
  const here = searchHelpNotes('what is the orders number', { currentPath: '/portal/admin/' })
  assert.equal(here[0].where, '/portal/admin/')
  // A record's page matches its pattern (/portal/admin/orders/:id/).
  const onOrder = searchHelpNotes('what does this mean', { currentPath: '/portal/admin/orders/7200/' })
  assert.ok(onOrder.length > 0 && onOrder.every((n) => n.where === '/portal/admin/orders/:id/'))
})

test('the guide answers with the notes, and says when the role can’t open the page', () => {
  const rep = searchGuide('what does average order mean', { sections: ['today', 'help'] })
  assert.match(rep, /The pages’ own “\?” notes that match/)
  assert.match(rep, /Average order, Overview \(\/portal\/admin\/\) · this person’s role can’t open this page: Sales divided by the number of orders/)
  const admin = searchGuide('what does average order mean', { sections: ['overview', 'help'] })
  assert.doesNotMatch(admin.split('\n').find((l) => l.startsWith('- Average order')), /can’t open/)
  assert.match(searchGuide('zzqx flibber', { sections: ['help'] }), /has nothing on that/)
})
