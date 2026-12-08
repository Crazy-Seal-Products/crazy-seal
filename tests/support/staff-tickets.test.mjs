// Staff tickets (Wave 1, brief 3): the "Just file a ticket" form, My tickets, comments, the dot on
// Support, the always-on Support section, and attachments signed per person. Each part also has to
// work before migration 059 is applied (no bug kind, no meta or staff_unread, no attachments table).
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, post, mail } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
process.env.SUPABASE_SECRET_KEY ||= 'test-secret-key'
process.env.AWS_ACCESS_KEY_ID = 'AKIAEXAMPLEEXAMPLE00'
process.env.AWS_SECRET_ACCESS_KEY = 'x'.repeat(40)
process.env.NEXT_PUBLIC_CLOUDFRONT_URL = 'https://media.crazyseal.com'
delete process.env.SUPPORT_STAFF_EMAILS

const { fileStaffTicket, commentOnMyTicket, setMyTicketUrgency } = await import('@/lib/support/staff-actions')
const { listMyTickets, countMyUnread, canSeeTicket, markSeen } = await import('@/lib/support/staff')
const { setTicketStatus, replyToTicket } = await import('@/lib/support/actions')
const { getTicket } = await import('@/lib/support/tickets')
const { signAttachment, readAttachment, startAttachmentUpload } = await import('@/lib/support/attachments')
const { attachmentProblem, resolveAttachment } = await import('@/lib/support/attachment-types')
const { sectionsForRole } = await import('@/lib/portal/admin/permissions')
const { POST: uploadRoute } = await import('@/app/api/admin/curtis/uploads/route')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')

const FROM = { path: '/portal/admin/orders/', label: 'Sales › Orders', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', viewport: '1440×900', timeZone: 'America/New_York' }

/** What Postgres fills in on a new ticket (019_ai_support.sql): the number, the status and the flags. */
function ticketDefaults(db) {
  let number = 100
  db.hooks.before.push(({ table, op, query }) => {
    if (table !== 'support_tickets' || op !== 'insert') return
    // Before 059 there's no staff_unread column, so no default for it either.
    const unread = (db.missingColumns.support_tickets ?? []).includes('staff_unread') ? {} : { staff_unread: false }
    query.payload = query.payload.map((r) => ({ id: crypto.randomUUID(), number: ++number, status: 'new', pro_unread: false, ...unread, updated_at: new Date().toISOString(), resolved_at: null, last_reply_at: null, assignee_email: null, resolution: null, ...r }))
  })
  db.hooks.before.push(({ table, op, query }) => {
    if (table !== 'support_messages' || op !== 'insert') return
    query.payload = query.payload.map((r) => ({ id: crypto.randomUUID(), internal: false, ...r }))
  })
  return db
}

function world(tables = {}) {
  resetLocalRateLimits()
  clearAdminCache()
  return ticketDefaults(setup({
    tables: {
      staff: [],
      admin_role_permissions: [],
      support_tickets: [],
      support_messages: [],
      support_attachments: [],
      support_reviewers: [{ staff_email: 'eric@companyengineers.com' }],
      ...tables,
    },
  }))
}

function signIn(role, email = `${role}@crazyseal.com`, name = role === 'sales_rep' ? 'Amber Zep' : 'Sam') {
  const db = globalThis.__cs.db
  const id = `auth-${email}`
  if (!db.tables.staff.some((s) => s.auth_user_id === id)) db.tables.staff.push({ id: `staff-${email}`, auth_user_id: id, name, email, role, is_active: true })
  globalThis.__cs.staffUserId = id
}

function handleFor(email, extra = {}) {
  return signAttachment({
    key: `user-uploads/support/2026/12/${Math.random().toString(16).slice(2)}.png`,
    url: 'https://media.crazyseal.com/user-uploads/support/2026/12/x.png',
    kind: 'screenshot',
    mime: 'image/png',
    bytes: 1234,
    durationMs: null,
    source: 'page',
    pagePath: '/portal/admin/orders/',
    by: email,
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...extra,
  })
}

test('nobody signed in can file a ticket', async () => {
  world()
  await assert.rejects(fileStaffTicket({ type: 'bug', urgency: 'urgent', details: 'Broken', from: FROM }), /NEXT_REDIRECT/)
})

test('a sales rep files an urgent bug: kind, priority, owner, details and the alert', async () => {
  const db = world()
  signIn('sales_rep', 'amber@crazyseal.com')
  const r = await fileStaffTicket({ type: 'bug', urgency: 'urgent', details: 'The Send button on a quote does nothing.\nI clicked it twice.', from: FROM })
  assert.equal(r.ok, true, r.error)
  const t = db.tables.support_tickets[0]
  assert.equal(t.kind, 'bug')
  assert.equal(t.priority, 'high')
  assert.equal(t.staff_email, 'amber@crazyseal.com')
  assert.equal(t.contact_email, 'amber@crazyseal.com')
  assert.equal(t.subject, 'Orders: The Send button on a quote does nothing.')
  assert.deepEqual({ type: t.meta.type, urgency: t.meta.urgency, via: t.meta.via, role: t.meta.role, page: t.meta.page, browser: t.meta.browser }, {
    type: 'bug', urgency: 'urgent', via: 'form', role: 'sales_rep', page: '/portal/admin/orders/', browser: 'Safari on macOS',
  })
  const body = db.tables.support_messages[0].body
  assert.match(body, /I clicked it twice/)
  assert.match(body, /Page: Sales › Orders · .*\/portal\/admin\/orders\//)
  assert.match(body, /From: Amber Zep <amber@crazyseal.com> · Sales rep/)
  assert.match(body, /Filed with the ticket form/)
  assert.equal(mail().length, 1, 'the queue owners hear about a new staff ticket')
  assert.match(mail()[0].subject, /\[Support #\d+\] Bug: Orders/)
})

test('wishlist maps to low priority; a missing type, urgency or details is refused', async () => {
  const db = world()
  signIn('staff')
  assert.equal((await fileStaffTicket({ type: 'feature_request', urgency: 'wishlist', details: 'A Kanban view', from: FROM })).ok, true)
  assert.equal(db.tables.support_tickets[0].priority, 'low')
  assert.equal(db.tables.support_tickets[0].kind, 'feature_request')
  for (const bad of [{ type: 'nope', urgency: 'urgent', details: 'x' }, { type: 'bug', urgency: 'soon', details: 'x' }, { type: 'bug', urgency: 'urgent', details: '   ' }]) {
    const r = await fileStaffTicket({ ...bad, from: FROM })
    assert.equal(r.ok, false, JSON.stringify(bad))
  }
  assert.equal(db.tables.support_tickets.length, 1)
})

test('attachments: only handles signed for the person filing go on the ticket', async () => {
  const db = world()
  signIn('staff', 'sam@crazyseal.com')
  const mine = handleFor('sam@crazyseal.com')
  const theirs = handleFor('amber@crazyseal.com')
  const tampered = `${mine.split('.')[0]}x.${mine.split('.')[1]}`
  const expired = handleFor('sam@crazyseal.com', { exp: Math.floor(Date.now() / 1000) - 10 })
  const r = await fileStaffTicket({ type: 'bug', urgency: 'urgent', details: 'See the picture', from: FROM, attachments: [mine, mine, theirs, tampered, expired, 'junk'] })
  assert.equal(r.ok, true)
  assert.equal(db.tables.support_attachments.length, 1)
  const a = db.tables.support_attachments[0]
  assert.equal(a.ticket_id, db.tables.support_tickets[0].id)
  assert.equal(a.uploaded_by, 'sam@crazyseal.com')
  assert.equal(readAttachment(mine, 'SAM@crazyseal.com ')?.by, 'sam@crazyseal.com', 'email case and spacing don’t matter')
  assert.equal(readAttachment(mine, 'amber@crazyseal.com'), null)
})

test('before migration 059: a bug is filed as Feedback with its type in the subject, without meta, attachments as links', async () => {
  const db = world()
  db.missingColumns.support_tickets = ['meta', 'staff_unread']
  db.guards.push(({ table, op, query }) => {
    if (table === 'support_tickets' && op === 'insert' && query.payload.some((r) => !['customer_handoff', 'auto_flag', 'review_sample', 'dealer_support', 'general_feedback', 'feature_request'].includes(r.kind))) {
      query.failWith = { code: '23514', message: 'new row for relation "support_tickets" violates check constraint "support_tickets_kind_check"' }
    }
    if (table === 'support_attachments') query.failWith = { code: 'PGRST205', message: "Could not find the table 'public.support_attachments' in the schema cache" }
  })
  const errors = []
  const original = console.error
  console.error = (...a) => errors.push(a.join(' '))
  try {
    signIn('staff', 'sam@crazyseal.com')
    const r = await fileStaffTicket({ type: 'bug', urgency: 'urgent', details: 'Totals are wrong', from: FROM, attachments: [handleFor('sam@crazyseal.com')] })
    assert.equal(r.ok, true, r.error)
  } finally {
    console.error = original
  }
  const t = db.tables.support_tickets[0]
  assert.equal(t.kind, 'general_feedback')
  assert.match(t.subject, /^\[Bug\] Orders: Totals are wrong/)
  assert.equal('meta' in t, false)
  const note = db.tables.support_messages.find((m) => m.author_type === 'system')
  assert.match(note.body, /Screenshot of \/portal\/admin\/orders\/: https:\/\/media\.crazyseal\.com\//)
  assert.ok(errors.some((e) => /apply 059_agent_support\.sql/.test(e)), 'it says what to apply')
  // My tickets still reads it back as a Bug.
  const mine = await listMyTickets('sam@crazyseal.com')
  assert.equal(mine.rows[0].type, 'bug')
  assert.equal(mine.rows[0].subject, 'Orders: Totals are wrong')
  // And a developer can still change its status (without the staff_unread column).
  signIn('developer', 'eric@companyengineers.com', 'Eric')
  const res = await setTicketStatus(t.id, { status: 'new', lastReplyAt: null }, 'in_progress')
  assert.equal(res.ok, true, res.error)
  assert.equal(db.tables.support_tickets[0].status, 'in_progress')
})

test('My tickets: each person sees only their own; developers can open any', async () => {
  const db = world()
  signIn('sales_rep', 'amber@crazyseal.com')
  await fileStaffTicket({ type: 'feature_request', urgency: 'wishlist', details: 'Amber’s idea', from: FROM })
  signIn('sales_rep', 'mike@crazyseal.com', 'Mike Ward')
  await fileStaffTicket({ type: 'staff_support', urgency: 'urgent', details: 'Mike is stuck', from: FROM })
  db.tables.support_tickets.push({ id: 'dealer-1', number: 99, kind: 'dealer_support', status: 'new', priority: 'normal', subject: 'Dealer', staff_email: 'mike@crazyseal.com', pro_user_id: 'pro-1', created_at: new Date().toISOString(), updated_at: new Date().toISOString() })

  const amber = await listMyTickets('amber@crazyseal.com')
  assert.deepEqual(amber.rows.map((r) => r.subject), ['Orders: Amber’s idea'])
  const mike = await listMyTickets('mike@crazyseal.com')
  assert.deepEqual(mike.rows.map((r) => r.type), ['staff_support'], 'a dealer ticket is not a staff ticket')

  const amberTicket = db.tables.support_tickets.find((t) => t.staff_email === 'amber@crazyseal.com')
  assert.equal(canSeeTicket(amberTicket, { email: 'mike@crazyseal.com', sections: await sectionsForRole('sales_rep') }), false)
  assert.equal(canSeeTicket(amberTicket, { email: 'amber@crazyseal.com', sections: await sectionsForRole('sales_rep') }), true)
  assert.equal(canSeeTicket(amberTicket, { email: 'eric@companyengineers.com', sections: await sectionsForRole('developer') }), true)

  // Mike can't comment on, or change, Amber's ticket.
  assert.equal((await commentOnMyTicket(amberTicket.id, 'me too')).ok, false)
  assert.equal((await setMyTicketUrgency(amberTicket.id, 'urgent')).ok, false)
})

test('a developer’s status change and reply show as a dot for the filer, without email; the filer opening it clears the dot', async () => {
  const db = world()
  signIn('staff', 'sam@crazyseal.com')
  await fileStaffTicket({ type: 'bug', urgency: 'urgent', details: 'Broken', from: FROM })
  const id = db.tables.support_tickets[0].id
  mail().length = 0

  signIn('developer', 'eric@companyengineers.com', 'Eric')
  assert.equal((await setTicketStatus(id, { status: 'new', lastReplyAt: null }, 'in_progress')).ok, true)
  assert.equal(db.tables.support_tickets[0].staff_unread, true)
  assert.equal(await countMyUnread('sam@crazyseal.com'), 1)

  const reply = await replyToTicket(id, 'Can you tell me which quote?', false)
  assert.equal(reply.ok, true, reply.error)
  assert.equal(db.tables.support_tickets[0].status, 'in_progress', 'a reply on a staff ticket keeps the status the developer set')
  assert.equal(mail().length, 0, 'no email to the filer while SUPPORT_STAFF_EMAILS is off')

  const ticket = await getTicket(id)
  await markSeen(ticket, 'eric@companyengineers.com')
  assert.equal(db.tables.support_tickets[0].staff_unread, true, 'a developer looking doesn’t clear it')
  await markSeen(ticket, 'sam@crazyseal.com')
  assert.equal(db.tables.support_tickets[0].staff_unread, false)
  assert.equal(await countMyUnread('sam@crazyseal.com'), 0)
})

test('with SUPPORT_STAFF_EMAILS=on a developer’s reply is emailed to the filer', async () => {
  process.env.SUPPORT_STAFF_EMAILS = 'on'
  try {
    const db = world()
    signIn('staff', 'sam@crazyseal.com')
    await fileStaffTicket({ type: 'bug', urgency: 'urgent', details: 'Broken', from: FROM })
    mail().length = 0
    signIn('developer', 'eric@companyengineers.com', 'Eric')
    await replyToTicket(db.tables.support_tickets[0].id, 'Fixed now', false)
    assert.equal(mail().length, 1)
    assert.deepEqual([mail()[0].to].flat(), ['sam@crazyseal.com'])
  } finally {
    delete process.env.SUPPORT_STAFF_EMAILS
  }
})

test('the filer’s comment reopens a resolved ticket; urgency can change while open', async () => {
  const db = world()
  signIn('staff', 'sam@crazyseal.com')
  await fileStaffTicket({ type: 'bug', urgency: 'wishlist', details: 'Odd total', from: FROM })
  const t = db.tables.support_tickets[0]
  assert.equal((await setMyTicketUrgency(t.id, 'urgent')).ok, true)
  assert.equal(t.priority, 'high')
  assert.equal(t.meta.urgency, 'urgent')

  t.status = 'resolved'
  t.resolved_at = new Date().toISOString()
  assert.equal((await setMyTicketUrgency(t.id, 'wishlist')).ok, false, 'closed tickets keep their urgency')
  const r = await commentOnMyTicket(t.id, 'Still wrong on order 1234')
  assert.equal(r.ok, true)
  assert.equal(t.status, 'in_progress')
  assert.equal(t.resolved_at, null)
  const msg = db.tables.support_messages.at(-1)
  assert.deepEqual([msg.author_type, msg.author_email, msg.internal], ['staff', 'sam@crazyseal.com', false])
})

test('Support is open to every role and no saved permission takes it away', async () => {
  const db = world()
  db.tables.admin_role_permissions.push({ role: 'sales_rep', section: 'help', allowed: false }, { role: 'staff', section: 'help', allowed: false })
  for (const role of ['developer', 'admin', 'staff', 'sales_rep']) assert.ok((await sectionsForRole(role)).includes('help'), role)
  assert.equal((await sectionsForRole('sales_rep')).includes('support'), false, 'the Support inbox stays developer-only')
})

test('upload links: signed-in staff from this site only; type, size and length checked', async () => {
  world()
  const body = { kind: 'video', mime: 'video/webm;codecs=vp9,opus', bytes: 5_000_000, durationMs: 42_000, source: 'screen', pagePath: '/portal/admin/orders/' }
  assert.equal((await post(uploadRoute, '/api/admin/curtis/uploads/', body)).status, 401, 'not signed in')
  signIn('sales_rep', 'amber@crazyseal.com')
  assert.equal((await post(uploadRoute, '/api/admin/curtis/uploads/', body, { origin: 'https://evil.example' })).status, 403, 'another site')

  const res = await post(uploadRoute, '/api/admin/curtis/uploads/', body)
  assert.equal(res.status, 200)
  const data = await res.json()
  assert.equal(data.contentType, 'video/webm')
  assert.match(data.url, /^https:\/\/media\.crazyseal\.com\/user-uploads\/support\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.webm$/)
  assert.match(data.uploadUrl, /X-Amz-SignedHeaders=content-length%3Bcontent-type%3Bhost/)
  const handle = readAttachment(data.handle, 'amber@crazyseal.com')
  assert.deepEqual([handle.kind, handle.durationMs, handle.source, handle.bytes], ['video', 42_000, 'screen', 5_000_000])

  assert.equal((await post(uploadRoute, '/api/admin/curtis/uploads/', { ...body, mime: 'text/html' })).status, 415)
  assert.equal((await post(uploadRoute, '/api/admin/curtis/uploads/', { ...body, bytes: 300 * 1024 * 1024 })).status, 413)
  assert.equal((await post(uploadRoute, '/api/admin/curtis/uploads/', { ...body, durationMs: 4 * 60_000 })).status, 400)
  assert.equal((await post(uploadRoute, '/api/admin/curtis/uploads/', { ...body, kind: 'screenshot', mime: 'image/svg+xml', bytes: 100 })).status, 415)
})

test('attachment types: recorder types and phone files resolve; anything else is refused', () => {
  assert.deepEqual(resolveAttachment('video', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2'), { contentType: 'video/mp4', ext: 'mp4' })
  assert.deepEqual(resolveAttachment('video', 'video/x-matroska;codecs=avc1'), { contentType: 'video/webm', ext: 'webm' })
  assert.deepEqual(resolveAttachment('video', '', 'IMG_0042.MOV'), { contentType: 'video/quicktime', ext: 'mov' })
  assert.deepEqual(resolveAttachment('screenshot', 'image/jpg'), { contentType: 'image/jpeg', ext: 'jpg' })
  assert.equal(resolveAttachment('video', 'video/avi'), null)
  assert.equal(resolveAttachment('screenshot', 'image/gif'), null)
  assert.match(attachmentProblem({ kind: 'video', mime: 'video/mp4', bytes: 10, durationMs: 200_000 }), /up to 3 minutes/)
  assert.equal(attachmentProblem({ kind: 'video', mime: 'video/mp4', bytes: 10, durationMs: 183_000 }), null, 'a few seconds over is fine')
})

test('startAttachmentUpload never takes the caller’s file name for the key', async () => {
  world()
  const r = await startAttachmentUpload({ email: 'sam@crazyseal.com', kind: 'screenshot', mime: 'image/png', bytes: 2000, fileName: '../../index.html', pagePath: '/etc/passwd' })
  assert.equal(r.ok, true)
  assert.doesNotMatch(r.url, /index|passwd/)
  assert.equal(readAttachment(r.handle, 'sam@crazyseal.com').pagePath, null, 'only admin pages are kept as the page')
})
