// Checks the database guards of 2026-12-05 (supabase/migrations/039-042) as SQL, in PGlite (Postgres
// compiled to WebAssembly), against their JavaScript copies in db-guards.mjs, which the replays use:
// each case runs the same writes both ways, and the answers (what was refused, and why) and the
// rows left must be the same. PGlite runs one connection, so this checks what each guard decides,
// not the locking: the replays play the interleavings against the JavaScript copies.
// PGlite isn't one of the app's packages: install it anywhere outside the repo and point PGLITE_DIR at it.
//   npm install --prefix <dir> @electric-sql/pglite
//   PGLITE_DIR=<dir> node --test db-guards.sql-check.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { createFakeDb } from '../fake-supabase.mjs'
import { installGuards, RECORD_TABLES } from './db-guards.mjs'

const migrations = path.resolve(import.meta.dirname, '../../../../supabase/migrations')
const MIGRATIONS = ['050_contractor_team_guards.sql', '051_contractor_records_guards.sql', '052_staff_keeps_a_developer.sql', '053_project_media_limit.sql'].map((f) =>
  // PGlite runs each file in its own transaction already.
  fs.readFileSync(path.join(migrations, f), 'utf8').replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, ''),
)

let PGlite = null
try {
  const require = createRequire(path.join(path.resolve(process.env.PGLITE_DIR ?? process.cwd()), 'noop.js'))
  ;({ PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href))
} catch {
  console.log('skipped: set PGLITE_DIR to a folder with @electric-sql/pglite installed')
}
const run = PGlite ? test : test.skip

// The columns of 015/021-037 the guards read or write, with their keys and foreign keys.
const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE TABLE pro_users (id UUID PRIMARY KEY, email TEXT UNIQUE);
  CREATE TABLE staff (id UUID PRIMARY KEY, role TEXT, is_active BOOLEAN DEFAULT TRUE);
  CREATE TABLE contractors (
    id UUID PRIMARY KEY, import_key TEXT, email TEXT,
    shopify_customer_ids TEXT[] NOT NULL DEFAULT '{}', unlinked_customer_ids TEXT[] NOT NULL DEFAULT '{}', edited_fields TEXT[] NOT NULL DEFAULT '{}');
  CREATE TABLE contractor_members (
    pro_user_id UUID PRIMARY KEY REFERENCES pro_users(id) ON DELETE CASCADE,
    contractor_id UUID NOT NULL REFERENCES contractors(id) ON DELETE CASCADE,
    role TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', title TEXT, invited_by UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE contractor_activity (id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, contractor_id UUID NOT NULL REFERENCES contractors(id) ON DELETE CASCADE, summary TEXT);
  CREATE TABLE contractor_projects (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), contractor_id UUID NOT NULL REFERENCES contractors(id) ON DELETE CASCADE, name TEXT);
  ${RECORD_TABLES.filter((t) => t !== 'contractor_projects' && t !== 'media_assets')
    .map((t) => `CREATE TABLE ${t} (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), contractor_id UUID REFERENCES contractors(id) ON DELETE CASCADE);`)
    .join('\n  ')}
  CREATE TABLE media_assets (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), contractor_id UUID REFERENCES contractors(id) ON DELETE CASCADE, project_id UUID REFERENCES contractor_projects(id) ON DELETE SET NULL);`

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [M, AUTO, OTHER] = [id(1), id(2), id(3)]
const [OLI, ANN, IVY, EVE] = [id(11), id(12), id(13), id(14)]
const [P1, S1, S2, S3] = [id(21), id(31), id(32), id(33)]

// A case: the rows to start from, then steps. A step is a write ({ insert, row } / { update, set,
// where } / { delete, where }) or a call ({ rpc, args }). where is column = value pairs.
const START = {
  pro_users: [OLI, ANN, IVY, EVE].map((u, i) => ({ id: u, email: `p${i}@example.com` })),
  contractors: [
    { id: M, import_key: 'rv:m', email: 'office@m.example', shopify_customer_ids: ['x'], unlinked_customer_ids: [], edited_fields: ['city'] },
    { id: AUTO, import_key: `auto:${IVY}`, email: 'p2@example.com', shopify_customer_ids: [], unlinked_customer_ids: [], edited_fields: [] },
    { id: OTHER, import_key: 'rv:o', email: 'o@o.example', shopify_customer_ids: ['y'], unlinked_customer_ids: [], edited_fields: [] },
  ],
  contractor_members: [
    { pro_user_id: OLI, contractor_id: M, role: 'owner', status: 'active' },
    { pro_user_id: ANN, contractor_id: M, role: 'owner', status: 'active' },
    { pro_user_id: IVY, contractor_id: AUTO, role: 'owner', status: 'active' },
  ],
  staff: [
    { id: S1, role: 'developer', is_active: true },
    { id: S2, role: 'super_admin', is_active: true },
    { id: S3, role: 'staff', is_active: true },
  ],
}

const CASES = [
  { name: 'an owner made an admin while another active owner is left', steps: [{ update: 'contractor_members', set: { role: 'admin' }, where: { pro_user_id: OLI } }] },
  {
    name: 'the last active owner made an admin, turned off or taken off is refused',
    steps: [
      { update: 'contractor_members', set: { role: 'admin' }, where: { pro_user_id: OLI } },
      { update: 'contractor_members', set: { role: 'admin' }, where: { pro_user_id: ANN } },
      { update: 'contractor_members', set: { status: 'disabled' }, where: { pro_user_id: ANN } },
      { delete: 'contractor_members', where: { pro_user_id: ANN } },
    ],
  },
  { name: 'an automatic company\'s owner can leave it', steps: [{ delete: 'contractor_members', where: { pro_user_id: IVY } }] },
  {
    name: 'deleting the last owner\'s account takes the seat with it',
    steps: [{ delete: 'contractor_members', where: { pro_user_id: OLI } }, { delete: 'pro_users', where: { id: ANN } }],
  },
  {
    name: 'accepted_at is stamped when someone becomes active, not while invited',
    steps: [
      { insert: 'contractor_members', row: { pro_user_id: EVE, contractor_id: OTHER, role: 'sales_rep', status: 'invited' } },
      { update: 'contractor_members', set: { status: 'active' }, where: { pro_user_id: EVE } },
    ],
  },
  { name: 'claim: linked while the contractor has no active owner', steps: [{ rpc: 'claim_contractor_owner', args: { p_user: EVE, p_contractor: OTHER } }] },
  {
    name: 'claim: an invited owner doesn\'t stop it',
    steps: [
      { insert: 'contractor_members', row: { pro_user_id: EVE, contractor_id: OTHER, role: 'owner', status: 'invited' } },
      { delete: 'contractor_members', where: { pro_user_id: IVY } },
      { rpc: 'claim_contractor_owner', args: { p_user: IVY, p_contractor: OTHER } },
    ],
  },
  { name: 'claim: has_owner, on_team, gone', steps: [{ rpc: 'claim_contractor_owner', args: { p_user: EVE, p_contractor: M } }, { rpc: 'claim_contractor_owner', args: { p_user: IVY, p_contractor: OTHER } }, { rpc: 'claim_contractor_owner', args: { p_user: EVE, p_contractor: id(99) } }] },
  {
    name: 'claim: someone taken off the team isn\'t linked back',
    steps: [{ insert: 'contractor_member_removals', row: { contractor_id: OTHER, pro_user_id: EVE } }, { rpc: 'claim_contractor_owner', args: { p_user: EVE, p_contractor: OTHER } }],
  },
  { name: 'release: an empty automatic company is left and deleted', steps: [{ rpc: 'release_auto_company', args: { p_user: IVY } }] },
  {
    name: 'release: not with a project there; and a project in a company nobody is in is refused',
    steps: [
      { insert: 'contractor_projects', row: { id: P1, contractor_id: AUTO, name: 'Garage' } },
      { rpc: 'release_auto_company', args: { p_user: IVY } },
      { delete: 'contractor_projects', where: { id: P1 } },
      { delete: 'contractor_members', where: { pro_user_id: IVY } },
      { insert: 'contractor_projects', row: { contractor_id: AUTO, name: 'Too late' } },
      { insert: 'contractor_projects', row: { contractor_id: id(98), name: 'Nowhere' } },
    ],
  },
  { name: 'release: a real company or no seat', steps: [{ rpc: 'release_auto_company', args: { p_user: OLI } }, { rpc: 'release_auto_company', args: { p_user: EVE } }] },
  { name: 'edited_fields only grows', steps: [{ update: 'contractors', set: { edited_fields: ['phone'] }, where: { id: M } }, { update: 'contractors', set: { edited_fields: ['city', 'zip'] }, where: { id: M } }] },
  {
    name: 'link, unlink and the sync\'s links',
    steps: [
      { rpc: 'contractor_link_customer', args: { p_contractor: M, p_customer: 'z' } },
      { rpc: 'contractor_link_customer', args: { p_contractor: M, p_customer: 'z' } },
      { rpc: 'contractor_link_customer', args: { p_contractor: M, p_customer: 'y' } },
      { rpc: 'contractor_link_customer', args: { p_contractor: id(97), p_customer: 'q' } },
      { rpc: 'contractor_unlink_customer', args: { p_contractor: M, p_customer: 'x' } },
      { rpc: 'contractor_unlink_customer', args: { p_contractor: M, p_customer: 'x' } },
      { rpc: 'contractor_add_customers', args: { p_contractor: M, p_ids: ['x', 'w', 'w', 'z'] } },
    ],
  },
  {
    name: 'there\'s always an active Developer and an active staff member',
    steps: [
      { update: 'staff', set: { is_active: false }, where: { id: S1 } },
      { update: 'staff', set: { is_active: false }, where: { id: S2 } },
      { update: 'staff', set: { role: 'admin' }, where: { id: S2 } },
      { update: 'staff', set: { role: 'developer' }, where: { id: S3 } },
      { update: 'staff', set: { role: 'admin' }, where: { id: S2 } },
      { update: 'staff', set: { is_active: false }, where: { id: S2 } },
      { delete: 'staff', where: { id: S3 } },
    ],
  },
  { name: 'one statement turning off every owner is refused', steps: [{ update: 'contractor_members', set: { status: 'disabled' }, where: { contractor_id: M } }] },
  { name: 'one statement demoting both Developers is refused', steps: [{ update: 'staff', set: { role: 'admin' }, where: { is_active: true } }] },
  {
    name: 'a project holds at most 500 photos and videos',
    steps: [
      { insert: 'contractor_projects', row: { id: P1, contractor_id: M, name: 'Big job' } },
      { bulk: 'media_assets', count: 500, row: { contractor_id: M, project_id: P1 } },
      { insert: 'media_assets', row: { contractor_id: M, project_id: P1 } },
    ],
  },
]

// What a refusal looks like from both sides: the guard's message, or a foreign key's code.
const why = (error) => (!error ? 'ok' : error.code === '23503' ? 'foreign key' : error.message.match(/last_active_owner|last_developer|last_active_staff|company_moved|project_media_full/)?.[0] ?? error.message)
const SNAPSHOT = {
  contractors: 'id, shopify_customer_ids, unlinked_customer_ids, edited_fields',
  contractor_members: 'pro_user_id, contractor_id, role, status, (accepted_at IS NOT NULL) AS accepted',
  contractor_projects: 'contractor_id, name',
  staff: 'id, role, is_active',
}

async function viaSql(c) {
  const db = new PGlite()
  await db.exec(SCHEMA)
  for (const sql of MIGRATIONS) await db.exec(sql)
  const insert = (table, row) => {
    const cols = Object.keys(row)
    return db.query(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, cols.map((k) => row[k]))
  }
  for (const [table, rows] of Object.entries(START)) for (const row of rows) await insert(table, row)
  const answers = []
  for (const s of c.steps) {
    try {
      if (s.rpc) {
        const names = Object.keys(s.args)
        const out = await db.query(`SELECT ${s.rpc}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) AS v`, names.map((n) => s.args[n]))
        answers.push(out.rows[0].v)
      } else if (s.bulk) {
        await db.query(`INSERT INTO ${s.bulk} (contractor_id, project_id) SELECT $1, $2 FROM generate_series(1, ${s.count})`, [s.row.contractor_id, s.row.project_id])
        answers.push('ok')
      } else if (s.insert) {
        await insert(s.insert, s.row)
        answers.push('ok')
      } else {
        const where = Object.keys(s.where)
        const set = s.set ? Object.keys(s.set) : []
        const params = [...set.map((k) => s.set[k]), ...where.map((k) => s.where[k])]
        const cond = where.map((k, i) => `${k} = $${set.length + i + 1}`).join(' AND ')
        await db.query(s.update ? `UPDATE ${s.update} SET ${set.map((k, i) => `${k} = $${i + 1}`).join(', ')} WHERE ${cond}` : `DELETE FROM ${s.delete} WHERE ${cond}`, params)
        answers.push('ok')
      }
    } catch (err) {
      answers.push(why({ code: err.code, message: err.message }))
    }
  }
  const rows = {}
  for (const [table, cols] of Object.entries(SNAPSHOT)) rows[table] = (await db.query(`SELECT ${cols} FROM ${table} ORDER BY 1, 2`)).rows.map((r) => ({ ...r }))
  rows.media = (await db.query(`SELECT COUNT(*)::int AS n FROM media_assets`)).rows[0].n
  await db.close()
  return { answers, rows }
}

async function viaJs(c) {
  const db = installGuards(createFakeDb({ tables: structuredClone({ ...START, contractor_members: START.contractor_members.map((m) => ({ ...m, accepted_at: m.status === 'active' ? '2026-12-01' : null })) }) }))
  const answers = []
  for (const s of c.steps) {
    let res
    if (s.rpc) {
      res = await db.rpc(s.rpc, s.args)
      answers.push(res.error ? why(res.error) : res.data)
      continue
    }
    if (s.bulk) res = await db.from(s.bulk).insert(Array.from({ length: s.count }, () => ({ ...s.row })))
    else if (s.insert) res = await db.from(s.insert).insert({ ...s.row })
    else {
      let q = s.update ? db.from(s.update).update({ ...s.set }) : db.from(s.delete).delete()
      for (const [k, v] of Object.entries(s.where)) q = q.eq(k, v)
      // ON DELETE CASCADE from pro_users, as Postgres does it: the account first, then its seat.
      if (s.delete === 'pro_users') {
        res = await q
        if (!res.error) res = await db.from('contractor_members').delete().eq('pro_user_id', s.where.id)
      } else res = await q
    }
    answers.push(why(res.error))
  }
  const sort = (list) => [...list].sort((a, b) => JSON.stringify(Object.values(a)).localeCompare(JSON.stringify(Object.values(b))))
  const pick = (r, keys) => Object.fromEntries(keys.map((k) => [k, r[k] ?? null]))
  const rows = {
    contractors: sort(db.rows('contractors').map((r) => ({ ...pick(r, ['id', 'shopify_customer_ids', 'unlinked_customer_ids']), edited_fields: [...(r.edited_fields ?? [])].sort() }))),
    contractor_members: sort(db.rows('contractor_members').map((r) => ({ ...pick(r, ['pro_user_id', 'contractor_id', 'role', 'status']), accepted: Boolean(r.accepted_at) }))),
    contractor_projects: sort(db.rows('contractor_projects').map((r) => pick(r, ['contractor_id', 'name']))),
    staff: sort(db.rows('staff').map((r) => pick(r, ['id', 'role', 'is_active']))),
    media: db.rows('media_assets').length,
  }
  return { answers, rows }
}

const normalize = ({ answers, rows }) => ({
  // A function returning a list (contractor_add_customers) may list it in any order.
  answers: answers.map((a) => (Array.isArray(a) ? [...a].sort() : a)),
  rows: {
    ...rows,
    contractors: [...rows.contractors].map((r) => ({ ...r, edited_fields: [...r.edited_fields].sort() })).sort((a, b) => a.id.localeCompare(b.id)),
    contractor_members: [...rows.contractor_members].sort((a, b) => a.pro_user_id.localeCompare(b.pro_user_id)),
    contractor_projects: [...rows.contractor_projects].sort((a, b) => `${a.contractor_id}${a.name}`.localeCompare(`${b.contractor_id}${b.name}`)),
    staff: [...rows.staff].sort((a, b) => a.id.localeCompare(b.id)),
  },
})

for (const c of CASES) {
  run(`db guards: ${c.name}`, async () => {
    const sql = normalize(await viaSql(c))
    const js = normalize(await viaJs(c))
    assert.deepEqual(js, sql)
  })
}

run('db guards: what the cases show', async () => {
  const results = Object.fromEntries(await Promise.all(CASES.map(async (c) => [c.name, (await viaSql(c)).answers])))
  assert.deepEqual(results['the last active owner made an admin, turned off or taken off is refused'], ['ok', 'last_active_owner', 'last_active_owner', 'last_active_owner'])
  assert.deepEqual(results['claim: has_owner, on_team, gone'], ['has_owner', 'on_team', 'gone'])
  assert.deepEqual(results['claim: someone taken off the team isn\'t linked back'], ['ok', 'removed'])
  assert.deepEqual(results['release: an empty automatic company is left and deleted'], [true])
  assert.deepEqual(results['release: not with a project there; and a project in a company nobody is in is refused'], ['ok', false, 'ok', 'ok', 'company_moved', 'foreign key'])
  assert.deepEqual(results['release: a real company or no seat'], [false, true])
  assert.deepEqual(results['link, unlink and the sync\'s links'].slice(0, 4), ['linked', 'already', 'taken', 'gone'])
  assert.deepEqual(results['there\'s always an active Developer and an active staff member'], ['ok', 'last_developer', 'last_developer', 'ok', 'ok', 'ok', 'last_active_staff'])
  assert.deepEqual(results['a project holds at most 500 photos and videos'], ['ok', 'ok', 'project_media_full'])
})
