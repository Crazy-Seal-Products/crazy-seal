import test from 'node:test'
import assert from 'node:assert/strict'
import { setup } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'

const { saveCall, findCallContacts } = await import('@/app/portal/admin/today/log/actions')
const { addStaffLead } = await import('@/app/portal/admin/leads/new/actions')
const { getActivityLeads } = await import('@/lib/portal/admin/activity')
const { countOpenFollowUps, openFollowUps, recordHref } = await import('@/lib/notes/staff-notes')
const { finishFollowUpAction } = await import('@/lib/notes/actions')
const { leadSource } = await import('@/lib/portal/admin/lead-stages')

const email = 'rep@example.com'
const rep = '11111111-1111-4111-8111-111111111111'
const lead = '22222222-2222-4222-8222-222222222222'
const now = new Date().toISOString()
const form = (fields) => {
  const data = new FormData()
  for (const [name, value] of Object.entries(fields)) data.set(name, value)
  return data
}

function world(denied = []) {
  const db = setup({
    tables: {
      staff: [{ id: rep, auth_user_id: 'auth-rep', name: 'Test Rep', email, role: 'sales_rep', is_active: true }],
      admin_role_permissions: denied.map((section) => ({ role: 'sales_rep', section, allowed: false })),
      staff_notes: [],
      leads: [{ id: lead, name: 'Pat Lee', email: 'pat@example.com', status: 'qualified', owner_staff_id: rep, created_at: now }],
      shopify_customers: [
        { legacy_resource_id: '42', display_name: 'Pat K', phone: '(555) 123-4567', deleted_at: null },
        { legacy_resource_id: '43', display_name: 'Pat Deleted', deleted_at: now },
      ],
    },
    functions: {
      lead_set_owner: ({ p_lead, p_to, p_action }, db) => {
        assert.equal(p_action, 'claim')
        db.tables.leads.find((r) => r.id === p_lead).owner_staff_id = p_to
        return { ok: true }
      },
      lead_mark_called: ({ p_lead }, db) => {
        db.tables.leads.find((r) => r.id === p_lead).called_at = now
        return { ok: true }
      },
    },
  })
  db.hooks.before.push(({ table, op, query }) => {
    if (op === 'insert') query.payload = query.payload.map((r) => ({ created_at: now, ...(table === 'staff_notes' ? { follow_up_done_at: null } : {}), ...r }))
  })
  globalThis.__cs.staffUserId = 'auth-rep'
  return db
}

test('Add a lead validates contact info, claims the lead and opens its record with no assistant', async () => {
  const db = world()
  assert.match(await addStaffLead(form({ name: 'Lee' })), /email or a phone/)
  assert.match(await addStaffLead(form({ name: 'Lee', phone: '1234' })), /10 digits/)
  assert.match(await addStaffLead(form({ name: 'Lee', email: 'invalid' })), /email/)
  assert.equal(db.tables.leads.length, 1)
  await assert.rejects(addStaffLead(form({
    name: 'Rae', email: 'RAE@EXAMPLE.COM', company: 'Example LLC', wants: 'quote', project: 'rv',
    details: 'New roof', source_page: '/quote/', actor: 'Stranger', texting_consent: 'true',
  })), (e) => e.redirectTo === `/portal/admin/leads/${db.tables.leads.at(-1).id}/`)
  const r = db.tables.leads.at(-1)
  assert.equal(r.owner_staff_id, rep)
  assert.equal(r.email, 'rae@example.com')
  assert.equal(r.project_type, 'RV')
  assert.equal(r.lead_type, 'quote')
  assert.equal(r.texting_consent, false)
  assert.equal(r.source_page, '/portal/admin/leads/new/')
  assert.equal(leadSource(r), 'manual')
  assert.equal(r.message, 'Logged by Test Rep (Crazy Seal): New roof')
  assert.ok(globalThis.__cs.revalidated.includes('/portal/admin'))
})

test('a phone-only lead satisfies the required email column without inventing an address', async () => {
  const db = world()
  await assert.rejects(addStaffLead(form({ name: 'Rae', phone: '555 123 4567' })), /NEXT_REDIRECT/)
  const saved = db.tables.leads.at(-1)
  assert.equal(saved.email, '')
  assert.equal(saved.phone, '555 123 4567')
  assert.equal(saved.texting_consent, false)
})

test('Log a call accepts a name, customer or lead and verifies the selected record again', async () => {
  const db = world()
  assert.deepEqual((await findCallContacts('Pat')).map((r) => r.name), ['Pat K', 'Pat Lee'])
  assert.deepEqual((await findCallContacts('5551234567')).map((r) => r.id), ['42'])
  for (const [type, id, label] of [['other', '', 'Someone'], ['customer', '42', 'Pat K'], ['lead', lead, 'Pat Lee']]) {
    await assert.rejects(saveCall(form({ type, id, name: 'Someone', body: 'Called back.', author: 'Another rep' })), /NEXT_REDIRECT \/portal\/admin\/today\/follow-ups\//)
    const r = db.tables.staff_notes.at(-1)
    assert.deepEqual([r.record_type, r.record_id, r.record_label, r.kind, r.source, r.author_email], [type, id || null, label, 'call', 'admin', email])
  }
  assert.equal(db.tables.leads[0].called_at, now)
  assert.equal(await countOpenFollowUps(email), 0)
  assert.match(await saveCall(form({ type: 'customer', id: '43', body: 'Call' })), /find this contact/)
  assert.match(await saveCall(form({ name: 'Pat', body: 'Call', followUpOn: '2027-02-30' })), /valid follow-up date/)
  assert.equal(db.tables.staff_notes.length, 3)
})

test('Follow-ups show only the author’s open calls and Done updates the dashboard count', async () => {
  const db = world()
  for (const day of ['2027-01-03', '2027-01-01']) {
    await assert.rejects(saveCall(form({ name: 'Pat', body: 'Call', followUpOn: day })), /NEXT_REDIRECT/)
  }
  const other = { ...db.tables.staff_notes[0], id: crypto.randomUUID(), author_email: 'other@example.com' }
  db.tables.staff_notes.push(other)
  assert.equal(await countOpenFollowUps(email), 2)
  assert.equal((await openFollowUps(email, 1, 1))[0].followUpOn, '2027-01-03')
  assert.equal((await finishFollowUpAction(other.id)).ok, false)
  assert.equal((await finishFollowUpAction(db.tables.staff_notes[0].id)).ok, true)
  assert.equal(await countOpenFollowUps(email), 1)
  assert.equal((await openFollowUps(email))[0].followUpOn, '2027-01-01')
})

test('Dashboard actions enforce section permissions on the server', async () => {
  const db = world(['leads', 'customers'])
  assert.deepEqual(await findCallContacts('Pat'), [])
  assert.match(await saveCall(form({ type: 'lead', id: lead, body: 'Call' })), /can access/)
  assert.equal(recordHref('lead', lead, ['today']), null)
  await assert.rejects(addStaffLead(form({ name: 'Lee', email })), /no-access/)
  assert.equal(db.tables.leads.length, 1)
  assert.equal(db.tables.staff_notes.length, 0)
  globalThis.__cs.staffUserId = undefined
  await assert.rejects(saveCall(form({ name: 'Pat', body: 'Call' })), /login/)
  await assert.rejects(findCallContacts('Pat'), /login/)
})

test('Activity lists at most three recent open leads, counts all and keeps the rep scope separate', async () => {
  const db = world()
  for (const [i, status] of ['new', 'contacted', 'quoted', null, 'won', 'closed', 'lost', 'spam'].entries()) {
    db.tables.leads.push({ id: String(i), status, created_at: new Date(Date.now() + 1000 * (i + 1)).toISOString(), owner_staff_id: i === 2 ? 'other' : rep })
  }
  const mine = await getActivityLeads(true, rep)
  assert.equal(mine.count, 4)
  assert.deepEqual(mine.latest.map((r) => r.id), ['3', '1', '0'])
  const team = await getActivityLeads(false, null)
  assert.equal(team.count, 5)
  assert.deepEqual(team.latest.map((r) => r.id), ['3', '2', '1'])
  assert.deepEqual((await getActivityLeads(true, null)).latest, [])
})
