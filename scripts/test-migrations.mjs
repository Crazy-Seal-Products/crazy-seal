// Applies every file in supabase/migrations to throwaway databases and checks the result:
//   1. a fresh database, all files in order: the end state is what production has (the same five
//      RLS policies, RLS on every table, no new function callable with the public key);
//   2. every migration from 038 on runs again, twice, without error, and re-running the old files
//      that once re-opened direct table access leaves it closed;
//   3. a database at 037 (where production was) with data in it takes 038 onward: stored secret
//      links are redacted, nothing is deleted, the new settings default to today's behaviour;
//   4. the functions the app relies on behave under concurrent use (rate limits, the outbox claim,
//      error counts, the order-linking trigger, the two roof transactions, the scheduled-job guard);
//   5. scripts/apply-migration.mjs itself, on a database at 037: --status before and after the
//      ledger, two runs at once, and files recording themselves.
//
// It needs a Postgres 15+ server it may create and drop databases on, and never touches any
// other database:
//
//   MIGRATIONS_TEST_URL=postgres://postgres:postgres@localhost:5432/postgres \
//     node scripts/test-migrations.mjs
//
// It creates (and replaces) the databases cs_migrations_fresh and cs_migrations_upgrade on that
// server. Do not point it at production: it refuses any host that isn't local.
// `pg` is not one of the app's dependencies: run `npm install --no-save pg@8` first (CI does).
import { spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import pg from 'pg'

const base = process.env.MIGRATIONS_TEST_URL
if (!base) {
  console.error('Set MIGRATIONS_TEST_URL to a throwaway local Postgres, e.g. postgres://postgres:postgres@localhost:5432/postgres')
  process.exit(2)
}
const target = new URL(base)
if (!['localhost', '127.0.0.1', '::1', 'postgres'].includes(target.hostname)) {
  console.error(`Refusing to run against ${target.hostname}: this drops and creates databases. Use a local, throwaway Postgres.`)
  process.exit(2)
}
const dir = path.resolve(import.meta.dirname, '../supabase/migrations')
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
const conn = (database) => {
  const url = new URL(base)
  url.pathname = `/${database}`
  return new pg.Client({ connectionString: url.href })
}
const ADMIN_DB = target.pathname.replace(/^\//, '') || 'postgres'
let failed = 0
const ok = (cond, label, extra = '') => { if (!cond) failed++; console.log(`${cond ? '  ok  ' : '  FAIL'} ${label}${extra ? ` ${extra}` : ''}`) }

// What a Supabase project has before any migration: its roles, the auth schema, and default
// grants that give anon and authenticated every privilege on new tables (RLS is what protects them).
const SUPABASE = `
DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), email TEXT);
CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $f$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
`

async function fresh(name) {
  const admin = conn(ADMIN_DB)
  await admin.connect()
  await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
  await admin.query(`CREATE DATABASE ${name}`)
  await admin.end()
  const db = conn(name)
  db.on('notice', () => {})
  await db.connect()
  await db.query(SUPABASE)
  return db
}
const apply = async (db, file) => db.query(readFileSync(path.join(dir, file), 'utf8'))
const policies = async (db) => (await db.query(`select tablename || ': ' || policyname as p from pg_policies where schemaname = 'public' order by 1`)).rows.map((r) => r.p)
const EXPECTED_POLICIES = ['faq_items: Public can read active FAQ items', 'gallery_images: Public can read active gallery images', 'managed_redirects: Public can read enabled redirects', 'projects: Public can read published projects', 'staff: Staff can read staff']

// ───────── 1. From scratch, in file order ─────────
console.log(`\n1. Fresh database, all ${files.length} migrations in order`)
let db = await fresh('cs_migrations_fresh')
for (const f of files) {
  try { await apply(db, f) } catch (e) { ok(false, f, `: ${e.message}`); try { await db.query('ROLLBACK') } catch {} }
}
ok(true, 'applied in order')
ok(JSON.stringify(await policies(db)) === JSON.stringify(EXPECTED_POLICIES), 'policies are exactly the five that production has', JSON.stringify(await policies(db)) === JSON.stringify(EXPECTED_POLICIES) ? '' : JSON.stringify(await policies(db)))
const noRls = (await db.query(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`)).rows.map((r) => r.relname)
ok(noRls.length === 0, 'every table has row-level security on', noRls.join(', '))
const openFns = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f' and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))`)).rows.map((r) => r.proname)
const newFns = ['rate_limit_hit', 'rate_limit_peek', 'rate_limit_clear', 'rate_limits_prune', 'outbox_claim', 'outbox_prune', 'insert_with_outbox', 'error_event_record', 'error_events_prune', 'roof_record_inspection', 'roof_set_estimate_status', 'link_quote_order', 'quote_link_order', 'quote_handoff', 'scheduled_job_begin', 'scheduled_job_finish', 'pro_set_password', 'pro_reset_password', 'pricing_change', 'lead_rep', 'lead_staff_ref', 'lead_set_owner', 'lead_set_status', 'lead_set_referral', 'lead_mark_called', 'order_shipment_notice', 'warranty_review_on', 'warranty_review_step', 'prospect_research_stage', 'prospect_log_research', 'prospect_set_stage', 'prospect_set_do_not_contact', 'prospect_claim_next', 'prospect_summary']
ok(!newFns.some((f) => openFns.includes(f)), 'none of the new functions can be called with the public key', openFns.filter((f) => newFns.includes(f)).join(', '))
const anonCols = (await db.query(`select column_name from information_schema.column_privileges where table_schema='public' and table_name='managed_redirects' and grantee='anon' and privilege_type='SELECT' order by 1`)).rows.map((r) => r.column_name)
ok(JSON.stringify(anonCols) === JSON.stringify(['destination', 'enabled', 'permanent', 'source']), 'the public key reads only four columns of managed_redirects', anonCols.join(','))
const ledger = (await db.query('select version from schema_migrations order by 1')).rows.map((r) => r.version)
ok(ledger.length === files.length, `the ledger lists all ${files.length} files`, `(${ledger.length})`)

// ───────── 2. Safe to re-run ─────────
console.log('\n2. Re-running migrations')
for (const f of files.filter((f) => f >= '038')) {
  try { await apply(db, f); await apply(db, f); ok(true, `${f} twice more`) } catch (e) { ok(false, `${f} re-run`, e.message); try { await db.query('ROLLBACK') } catch {} }
}
// The old files that used to re-open access. Re-running them now must leave the policies as they are.
for (const f of ['001_initial_schema.sql', '002_tracking_enhancements.sql', '003_crazy_seal_fields.sql', '004_admin_policies.sql', '006_projects.sql', '007_managed_redirects.sql', '009_leads_admin.sql', '015_shopify_commerce.sql']) {
  let note = 'ran'
  try { await apply(db, f) } catch (e) { note = `stopped: ${e.message.slice(0, 60)}`; try { await db.query('ROLLBACK') } catch {} }
  const now = await policies(db)
  ok(JSON.stringify(now) === JSON.stringify(EXPECTED_POLICIES), `${f} re-run leaves access closed`, `(${note})`)
}
// Could a signed-in non-staff user read customer data? (the check that mattered)
await db.query(`insert into leads (name, email) values ('Dana', 'dana@example.com')`)
await db.query(`set role authenticated`)
const seen = (await db.query('select count(*)::int n from leads')).rows[0].n
await db.query('reset role')
ok(seen === 0, 'a signed-in user without a staff row reads no leads through RLS')
await db.end()

// ───────── 3. The production path: 001-037 already applied, with data, then 038-045 ─────────
console.log('\n3. Upgrade a database that is at 037 (as production is), with data in it')
db = await fresh('cs_migrations_upgrade')
for (const f of files.filter((f) => f < '038')) await apply(db, f)
await db.query(`
  insert into visitors (id, fingerprint, first_landing_page, first_referrer, first_url_params, last_landing_page) values
    ('11111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', '/print/warranty-certificate/abc?t=0123456789abcdef', 'https://mail.example/?token=zzz', '{"t":"0123456789abcdef","utm_source":"email"}', '/quote/3f9a1c2e5b7d4e8f9a0b1c2d3e4f5a6b/'),
    ('22222222-2222-4222-8222-222222222222', '22222222-2222-4222-8222-222222222222', '/contact/', 'https://google.com/', '{"utm_source":"google"}', '/contact/');
  insert into sessions (id, visitor_id, landing_page, referrer, url_params) values
    ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', '/pro/reset/?token=deadbeef', 'https://crazyseal.com/pro/reset/?token=deadbeef&welcome=1', '{"token":"deadbeef","welcome":"1"}'),
    ('44444444-4444-4444-8444-444444444444', '22222222-2222-4222-8222-222222222222', '/contact/', null, '{}');
  insert into page_views (session_id, visitor_id, page_path, page_url) values
    ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', '/print/warranty-certificate/abc', 'https://crazyseal.com/print/warranty-certificate/abc?t=0123456789abcdef0123456789abcdef'),
    ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', '/portal/set-password/', 'https://crazyseal.com/portal/set-password/?t=stafftoken123#access_token=xyz'),
    ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', '/quote/3f9a1c2e5b7d4e8f9a0b1c2d3e4f5a6b/', 'https://crazyseal.com/quote/3f9a1c2e5b7d4e8f9a0b1c2d3e4f5a6b/'),
    ('44444444-4444-4444-8444-444444444444', '22222222-2222-4222-8222-222222222222', '/contact/', 'https://crazyseal.com/contact/?utm_source=google&gclid=abc');
  insert into managed_redirects (source, destination, notes, enabled) values ('/old', '/new', 'private staff note', true);
  insert into pricing_log (subject, summary) values ('settings', 'before 043');
  insert into warranty_registrations (id, name, email, status) values
    ('a0000000-0000-4000-8000-000000000001', 'Was Submitted', 'a@example.com', 'submitted'),
    ('a0000000-0000-4000-8000-000000000002', 'Was Flagged', 'b@example.com', 'flagged'),
    ('a0000000-0000-4000-8000-000000000003', 'Was Approved', 'c@example.com', 'approved'),
    ('a0000000-0000-4000-8000-000000000004', 'No Status', 'd@example.com', null);
`)
const before = (await db.query('select (select count(*) from page_views)::int pv, (select count(*) from sessions)::int s, (select count(*) from visitors)::int v')).rows[0]
for (const f of files.filter((f) => f >= '038')) {
  try { await apply(db, f) } catch (e) { ok(false, f, e.message); try { await db.query('ROLLBACK') } catch {} }
}
ok(true, `038 to ${files.at(-1).slice(0, 3)} applied on top of 037 with data`)
const after = (await db.query('select (select count(*) from page_views)::int pv, (select count(*) from sessions)::int s, (select count(*) from visitors)::int v')).rows[0]
ok(JSON.stringify(before) === JSON.stringify(after), 'no tracking rows were deleted', JSON.stringify(after))
const stored = JSON.stringify((await db.query('select page_path, page_url from page_views')).rows) + JSON.stringify((await db.query('select landing_page, referrer, url_params from sessions')).rows) + JSON.stringify((await db.query('select first_landing_page, first_referrer, first_url_params, last_landing_page from visitors')).rows)
const secrets = ['0123456789abcdef', 'deadbeef', 'stafftoken123', 'access_token=xyz', '3f9a1c2e5b7d4e8f9a0b1c2d3e4f5a6b', 'token=zzz']
ok(!secrets.some((s) => stored.includes(s)), 'no stored URL holds a secret any more', secrets.filter((s) => stored.includes(s)).join(', '))
ok(stored.includes('utm_source=google&gclid=abc') && stored.includes('"utm_source": "email"'.replace(': ', ':')) , 'ordinary parameters were kept')
const pv = (await db.query(`select page_url from page_views order by page_url`)).rows.map((r) => r.page_url)
console.log('      page_views.page_url now:', JSON.stringify(pv))
await db.query('set role anon')
let notes = 'readable'
try { await db.query('select notes from managed_redirects') } catch { notes = 'denied' }
const lookup = (await db.query('select source, destination, permanent from managed_redirects where enabled = true')).rows.length
await db.query('reset role')
ok(notes === 'denied' && lookup === 1, 'the public key can still look redirects up but can no longer read notes', `(notes ${notes}, lookup rows ${lookup})`)
const led = (await db.query(`select count(*) filter (where applied_by = 'baseline')::int baseline, count(*) filter (where applied_by = 'recorded by 045')::int found, count(*)::int total from schema_migrations`)).rows[0]
ok(led.baseline === 42 && led.found === 7 && led.total === files.length, 'the ledger has 42 baseline rows, 038 to 044 as found, and each later file recorded by itself', JSON.stringify(led))
const settings = (await db.query('select rep_max_discount_pct::text r, account_terms_admin_only a, close_expired_checkouts c from pricing_settings')).rows[0]
ok(settings.r === '99.99' && settings.a === false && settings.c === false, 'the three new settings default to today\'s behaviour', JSON.stringify(settings))
let subj = 'ok'
try { await db.query(`insert into pricing_log (subject, summary) values ('contractor', 'x')`) } catch (e) { subj = e.message }
ok(subj === 'ok', "pricing_log takes the 'contractor' subject")

// 060 changes one kind of existing row only: a 'flagged' from before the review. One the 2026-12-13
// admin marked Doesn't qualify (its staff note) or sorted Repairs/Non Warranty becomes not_approved;
// any other goes back to To review (submitted), since nobody decided it doesn't qualify. Its old
// status is kept either way. Approved and submitted rows keep their status (no backfill, no new
// default, no trigger). This database took 060 before 068's staff notes existed; a re-run below
// brings a 2026-12-13 reason from its staff note, and never touches a row the review itself put in
// Needs more info.
const regs = (await db.query(`select name, status, status_before_review b, review_required r from warranty_registrations where id::text like 'a0000000%' order by id`)).rows
ok(
  JSON.stringify(regs.map((r) => [r.status, r.b, r.r])) === JSON.stringify([['submitted', null, false], ['submitted', 'flagged', false], ['approved', null, false], [null, null, false]]),
  '060: a flagged with no reason goes back to To review with its old status kept (its certificate keeps opening); submitted, approved and empty statuses are left alone',
  JSON.stringify(regs),
)
const firstEvents = (await db.query(`select count(*)::int n from warranty_review_events where registration_id = 'a0000000-0000-4000-8000-000000000002' and kind = 'reopened'`)).rows[0].n
ok(firstEvents === 1, '060: the registration put back to review gets one timeline line', String(firstEvents))
await db.query(`insert into warranty_registrations (id, name, email) values ('a0000000-0000-4000-8000-000000000005', 'Old App', 'e@example.com')`)
await db.query(`insert into warranty_registrations (id, name, email, status, review_required) values ('a0000000-0000-4000-8000-000000000006', 'Under Review', 'f@example.com', 'submitted', true)`)
await db.query(`insert into warranty_registrations (id, name, email, status, review_required, info_requested_at, info_request) values ('a0000000-0000-4000-8000-000000000007', 'Asked For More', 'g@example.com', 'flagged', true, now(), '{"items":["after_photos"],"note":null}')`)
await db.query(`insert into warranty_registrations (id, name, email, status) values ('a0000000-0000-4000-8000-000000000008', 'Doesnt Qualify', 'h@example.com', 'flagged')`)
await db.query(`insert into warranty_registrations (id, name, email, status, reviews_for_marketing) values ('a0000000-0000-4000-8000-000000000009', 'Old Repair', 'i@example.com', 'flagged', 'Repairs/Non Warranty')`)
// A Doesn't qualify the app saved before 060 (it couldn't store the reason yet): its reason is in its note.
await db.query(`insert into warranty_registrations (id, name, email, status) values ('a0000000-0000-4000-8000-00000000000a', 'Saved Before', 'j@example.com', 'not_approved')`)
await db.query(`insert into staff_notes (record_type, record_id, record_label, kind, body, author_email, author_name, source) values ('warranty', 'a0000000-0000-4000-8000-00000000000a', 'Saved Before', 'note', 'Doesn’t qualify: Photos are of another roof', 'bo@crazyseal.com', 'Bo', 'admin')`)
await db.query(`insert into staff_notes (record_type, record_id, record_label, kind, body, author_email, author_name, source, created_at) values
  ('warranty', 'a0000000-0000-4000-8000-000000000008', 'Doesnt Qualify', 'note', 'Called them about the photos', 'amber@crazyseal.com', 'Amber', 'admin', now() - interval '2 days'),
  ('warranty', 'a0000000-0000-4000-8000-000000000008', 'Doesnt Qualify', 'note', 'Doesn’t qualify: A repair, not a full coating', 'amber@crazyseal.com', 'Amber', 'admin', now() - interval '1 day')`)
await apply(db, '060_warranty_review.sql')
await apply(db, '060_warranty_review.sql')
const rerun = Object.fromEntries((await db.query(`select id::text, status, status_before_review b, not_approved_reason why, reviewed_by_email who from warranty_registrations where id::text like 'a0000000%' order by id`)).rows.map((r) => [r.id.slice(-1), r]))
ok(
  rerun['5'].status === 'submitted' && rerun['6'].status === 'submitted' && rerun['7'].status === 'flagged' && rerun['7'].b === null,
  '060 re-run: a row added by an old copy of the app keeps its status, one under the review is left alone, and one the review asked for more on stays Needs more info',
  JSON.stringify([rerun['5'], rerun['6'], rerun['7']]),
)
ok(
  rerun['8'].status === 'not_approved' && rerun['8'].b === 'flagged' && rerun['8'].why?.note === 'A repair, not a full coating' && rerun['8'].who === 'amber@crazyseal.com',
  '060 re-run: a 2026-12-13 Doesn’t qualify becomes not_approved with the reason from its staff note',
  JSON.stringify(rerun['8']),
)
ok(rerun['9'].status === 'not_approved' && rerun['9'].why?.reason === 'repair', '060: an old Repairs/Non Warranty flag becomes not_approved (repair)', JSON.stringify(rerun['9']))
ok(rerun['2'].status === 'submitted' && rerun['2'].b === 'flagged', '060 re-run: the one put back to review stays there', JSON.stringify(rerun['2']))
ok(rerun['a'].status === 'not_approved' && rerun['a'].why?.note === 'Photos are of another roof' && rerun['a'].who === 'bo@crazyseal.com', '060: a Doesn’t qualify saved before it gets its reason and reviewer from its note', JSON.stringify(rerun['a']))
const lines = (await db.query(`select registration_id::text id, count(*)::int n, max(note) note from warranty_review_events where kind = 'not_approved' group by 1 order by 1`)).rows
ok(
  JSON.stringify(lines.map((l) => [l.id.slice(-1), l.n])) === JSON.stringify([['8', 1], ['9', 1]]) && lines[0].note === 'A repair, not a full coating',
  '060: one timeline line each, however often it runs',
  JSON.stringify(lines),
)

// ───────── 4. The functions do what the app relies on ─────────
console.log('\n4. Functions')
const one = async (sql, params) => (await db.query(sql, params)).rows[0]
const h1 = (await one(`select rate_limit_hit('t:a', 600) n`)).n, h2 = (await one(`select rate_limit_hit('t:a', 600) n`)).n, h3 = (await one(`select rate_limit_hit('t:b', 600) n`)).n
ok(h1 === 1 && h2 === 2 && h3 === 1, 'rate_limit_hit counts per bucket', `(${h1}, ${h2}, ${h3})`)
ok((await one(`select rate_limit_peek('t:a', 600) n`)).n === 2, 'rate_limit_peek reads without adding')
await db.query(`select rate_limit_clear('t:a')`)
ok((await one(`select rate_limit_peek('t:a', 600) n`)).n === 0, 'rate_limit_clear forgets a bucket')
// 20 hits at once from separate connections: the count must be exactly 20.
const many = await Promise.all(Array.from({ length: 20 }, async () => { const c = conn('cs_migrations_upgrade'); await c.connect(); const r = await c.query(`select rate_limit_hit('t:race', 600) n`); await c.end(); return r.rows[0].n }))
ok(Math.max(...many) === 20 && new Set(many).size === 20, 'twenty hits at once from twenty connections count to exactly 20')

await db.query(`insert into outbox (kind, topic, payload, dedupe_key) select 'email', 'lead.notification', '{}', 'k' || g from generate_series(1, 30) g`)
const claims = await Promise.all(Array.from({ length: 6 }, async () => { const c = conn('cs_migrations_upgrade'); await c.connect(); const r = await c.query(`select id from outbox_claim(null, 10, 300)`); await c.end(); return r.rows.map((x) => x.id) }))
const all = claims.flat()
ok(all.length === 30 && new Set(all).size === 30, 'six workers claiming at once take each of 30 rows exactly once', `(${claims.map((c) => c.length).join('+')})`)
ok((await one(`select count(*)::int n from outbox_claim(null, 10, 300)`)).n === 0, 'a claimed row is not claimed again while its lock holds')
ok((await one(`select count(*)::int n from outbox where attempts > 0`)).n === 0, 'claiming a row does not count a try (the worker counts it when it starts the row)')
await db.query(`update outbox set attempts = 1, locked_until = now() - interval '1 second' where dedupe_key = 'k1'`)
const again = await one(`select dedupe_key k, attempts from outbox_claim(null, 10, 300)`)
ok(again?.k === 'k1' && again.attempts === 1, 'a row cut off mid-send is claimed again once its lock runs out, with the try it used counted')
let dup = 'inserted'
try { await db.query(`insert into outbox (kind, topic, payload, dedupe_key) values ('email', 'x', '{}', 'k1')`) } catch { dup = 'refused' }
ok(dup === 'refused', 'the same dedupe key cannot be queued twice')
// Claim tokens (R7): a worker whose lock ran out cannot record over the worker that took over.
await db.query(`insert into outbox (kind, topic, payload, dedupe_key) values ('email', 'fence', '{}', 'fence')`)
const fenceIds = `(select array_agg(id) from outbox where dedupe_key = 'fence')`
const firstClaim = await one(`select claim_token t from outbox_claim(${fenceIds}, 1, 300)`)
await db.query(`update outbox set locked_until = now() - interval '1 second' where dedupe_key = 'fence'`)
const secondClaim = await one(`select claim_token t, attempts from outbox_claim(${fenceIds}, 1, 300)`)
const staleWrite = await db.query(`update outbox set status = 'pending' where dedupe_key = 'fence' and claim_token = $1`, [firstClaim.t])
ok(firstClaim.t && secondClaim?.t && firstClaim.t !== secondClaim.t && staleWrite.rowCount === 0, 'each claim gets its own token, and the earlier claim\'s write matches nothing')
await db.query(`update outbox set status = 'sending', attempts = max_attempts, locked_until = now() - interval '1 second' where dedupe_key = 'fence'`)
const lastTry = await one(`select count(*)::int n from outbox_claim(${fenceIds}, 1, 300)`)
const gaveUp = await one(`select status, last_error from outbox where dedupe_key = 'fence'`)
ok(lastTry.n === 0 && gaveUp.status === 'dead' && /last attempt/.test(gaveUp.last_error), 'a row cut off on its last attempt is given up, not tried again', JSON.stringify(gaveUp))
// A submission and its deliveries (R7): both or neither, and invisible to others until both are in.
const subId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
const jobs = (id) => JSON.stringify([{ kind: 'email', topic: 'lead.notification', dedupe_key: `lead:${id}:n`, payload: { to: 'x' }, subject_table: 'leads', subject_id: id, max_attempts: 10 }, { kind: 'zoho_lead', topic: 'lead.zoho', dedupe_key: `lead:${id}:z`, payload: {}, subject_table: 'leads', subject_id: id, max_attempts: 10 }])
const w1 = conn('cs_migrations_upgrade'), w2 = conn('cs_migrations_upgrade')
await w1.connect(); await w2.connect()
await w1.query('begin')
const savedSub = (await w1.query(`select insert_with_outbox('leads', $1, $2) r`, [JSON.stringify({ id: subId, name: 'Atomic Test', email: 'atomic@example.com', lead_type: 'quote' }), jobs(subId)])).rows[0].r
const seenMeanwhile = (await w2.query(`select (select count(*) from leads where id = $1)::int l, (select count(*) from outbox where subject_id = $2)::int o`, [subId, subId])).rows[0]
await w1.query('rollback')
const afterRollback = (await w2.query(`select (select count(*) from leads where id = $1)::int l, (select count(*) from outbox where subject_id = $2)::int o`, [subId, subId])).rows[0]
ok(savedSub.row.id === subId && savedSub.outbox_ids.length === 2 && seenMeanwhile.l === 0 && seenMeanwhile.o === 0 && afterRollback.l === 0 && afterRollback.o === 0, 'a submission and its two deliveries: nothing visible to another session until committed, and a rollback leaves neither', JSON.stringify({ seenMeanwhile, afterRollback }))
const badJobs = JSON.stringify([{ kind: 'fax', topic: 'x', dedupe_key: 'bad', payload: {} }])
let badJob = 'ok'
try { await w2.query(`select insert_with_outbox('leads', $1, $2) r`, [JSON.stringify({ id: subId, name: 'Atomic Test', email: 'atomic@example.com', lead_type: 'quote' }), badJobs]) } catch (e) { badJob = e.message }
ok(/check/i.test(badJob) && (await one(`select count(*)::int n from leads where id = $1`, [subId])).n === 0, 'a delivery that cannot be queued means the submission is not saved either')
const committed = (await w2.query(`select insert_with_outbox('leads', $1, $2) r`, [JSON.stringify({ id: subId, name: 'Atomic Test', email: 'atomic@example.com', lead_type: 'quote' }), jobs(subId)])).rows[0].r
ok(committed.outbox_ids.length === 2 && (await one(`select count(*)::int n from outbox where subject_id = $1`, [subId])).n === 2, 'committed: the lead and both deliveries are there')
let unknownCol = 'ok', otherTable = 'ok'
try { await w2.query(`select insert_with_outbox('leads', '{"nope": 1}', '[]')`) } catch (e) { unknownCol = e.code }
try { await w2.query(`select insert_with_outbox('staff', '{"name": "x"}', '[]')`) } catch (e) { otherTable = e.message }
ok(unknownCol === '42703' && /takes no submissions/.test(otherTable), 'an unknown column is refused as one (42703), and only the four form tables are accepted')
await w1.end(); await w2.end()

const e1 = (await one(`select error_event_record('fp1', 'server', 'boom', 'd1', '/a', '/a (render)', 'GET', 'stack') n`)).n
const e2 = (await one(`select error_event_record('fp1', 'server', 'boom', 'd2', '/b', '/a (render)', 'GET', 'stack') n`)).n
ok(e1 === 1 && e2 === 2 && (await one(`select count(*)::int n, max(path) p from error_events`)).n === 1, 'the same error twice is one row counted twice')

// Quotes: the order-linking trigger. Each quote's own lines come to $180 (what Shopify calls the
// order's subtotal); Shopify may add shipping and tax on top.
const QLINES = JSON.stringify([{ variant_id: 'v1', quantity: 2, unit_price: 90, line_total: 180 }])
await db.query(`
  insert into contractors (id, slug, segment, company) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'c', 'rv', 'C');
  insert into quotes (id, number, token, audience, source, name, email, inputs, lines, subtotal_full, discount_pct, discount_total, shipping, total, priced_at, expires_at, revision, status) values
    ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'Q-1', repeat('a', 32), 'public', 'builder', 'Dana', 'd@example.com', '{}', $1::jsonb, 200, 10, 20, 'free', 180, now(), now() + interval '1 day', 2, 'checkout'),
    ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', 'Q-2', repeat('b', 32), 'public', 'builder', 'Dana', 'd@example.com', '{}', $1::jsonb, 200, 10, 20, 'free', 180, now(), now() + interval '1 day', 1, 'checkout'),
    ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3', 'Q-3', repeat('c', 32), 'public', 'builder', 'Dana', 'd@example.com', '{}', $1::jsonb, 200, 10, 20, 'free', 180, now(), now() + interval '1 day', 1, 'checkout'),
    ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4', 'Q-4', repeat('d', 32), 'public', 'builder', 'Dana', 'd@example.com', '{}', $1::jsonb, 200, 10, 20, 'free', 180, now(), now() + interval '1 day', 3, 'checkout');
`.replaceAll('$1::jsonb', `'${QLINES}'::jsonb`))
const order = (id, name, quote, extra = {}) => {
  const total = extra.total ?? 180, tax = extra.tax ?? 0, shipping = extra.shipping ?? 0
  return db.query(
    `insert into shopify_orders (shopify_id, name, subtotal_price, total_price, total_tax, total_shipping, financial_status, test, cancelled_at, custom_attributes, payload) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, '{}')`,
    [id, name, extra.subtotal ?? total - tax - shipping, total, tax, shipping, extra.status ?? 'PAID', extra.test ?? false, extra.cancelled ?? null, JSON.stringify(quote ? [{ key: 'cs_quote', value: quote }, ...(extra.rev ? [{ key: 'cs_quote_rev', value: String(extra.rev) }] : [])] : [])],
  )
}
await order('gid://shopify/Order/1', '#T1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', { test: true })
ok((await one(`select status from quotes where number = 'Q-1'`)).status === 'checkout', 'a test order does not mark a quote ordered')
await order('gid://shopify/Order/2', '#C2', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', { cancelled: new Date().toISOString() })
ok((await one(`select status from quotes where number = 'Q-1'`)).status === 'checkout', 'nor does an order that arrives cancelled')
await order('gid://shopify/Order/3', '#1003', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', { rev: 2 })
const q1 = await one(`select q.status, q.shopify_order_id, (select summary from quote_events e where e.quote_id = q.id and kind = 'ordered') s from quotes q where number = 'Q-1'`)
ok(q1.status === 'ordered' && q1.shopify_order_id === 'gid://shopify/Order/3' && q1.s === 'Ordered as #1003', 'a real order for the current revision marks it ordered, with no warning', `(${q1.s})`)
// The final check's case: a paid $180 quote whose Shopify order adds $15 shipping and $12.50 tax closes, as it does on main.
await order('gid://shopify/Order/7', '#1007', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3', { rev: 1, total: 207.5, tax: 12.5, shipping: 15 })
const q3 = await one(`select q.status, q.shopify_order_id, (select summary from quote_events e where e.quote_id = q.id and kind = 'ordered') s from quotes q where number = 'Q-3'`)
ok(q3.status === 'ordered' && q3.shopify_order_id === 'gid://shopify/Order/7' && q3.s === 'Ordered as #1007', 'a paid order with shipping and tax added by Shopify closes the quote, with no warning (its lines are the quote\'s)', JSON.stringify(q3))
// A paid order for an older revision at another amount still closes the quote, as on main; staff are told.
await order('gid://shopify/Order/4', '#1004', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4', { rev: 2, total: 150 })
const q4 = await one(`select q.status, q.shopify_order_id, (select summary from quote_events e where e.quote_id = q.id and kind = 'ordered') s from quotes q where number = 'Q-4'`)
ok(q4.status === 'ordered' && q4.shopify_order_id === 'gid://shopify/Order/4' && /revision 2; the quote is now revision 3/.test(q4.s) && /items came to \$150\.00, which differs from the quote's \(\$180\.00\)/.test(q4.s), 'a paid order for an older revision at a different amount closes the quote, and the history tells staff to check it')
console.log('      ', q4.s)
// Paid only: an unpaid order (payment pending, e.g. on terms) is reported, and closes the quote once Shopify says it is paid.
await order('gid://shopify/Order/6', '#1006', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', { rev: 1, status: 'PENDING' })
const q2 = await one(`select q.status, (select count(*)::int from quote_events e where e.quote_id = q.id and kind = 'order_unmatched') n from quotes q where number = 'Q-2'`)
await db.query(`update shopify_orders set financial_status = 'PAID' where shopify_id = 'gid://shopify/Order/6'`)
const q2paid = await one(`select status, shopify_order_id from quotes where number = 'Q-2'`)
ok(q2.status === 'checkout' && q2.n === 1 && q2paid.status === 'ordered' && q2paid.shopify_order_id === 'gid://shopify/Order/6', 'an unpaid order does not close the quote; once paid, it does', JSON.stringify({ q2, q2paid }))
// Linking by hand: the quote, its project and the history line in one step. The order was placed without the quote's checkout.
await db.query(`insert into quotes (id, number, token, audience, source, name, email, inputs, lines, subtotal_full, discount_pct, discount_total, shipping, total, priced_at, expires_at, revision, status, shopify_draft_order_id, invoice_url, draft_revision) values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb6', 'Q-6', repeat('f', 32), 'public', 'builder', 'Dana', 'd@example.com', '{}', '${QLINES}'::jsonb, 200, 10, 20, 'free', 180, now(), now() + interval '1 day', 1, 'checkout', 'gid://shopify/DraftOrder/6', 'x', 1)`)
await order('gid://shopify/Order/8', '#1008', null, { total: 180 })
const proj = (await one(`insert into contractor_projects (contractor_id, name, stage) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Roof', 'quoted') returning id`)).id
await db.query(`update quotes set project_id = $1 where number = 'Q-6'`, [proj])
const byHand = (await one(`select quote_link_order('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb6', 'gid://shopify/Order/8', 'Sam (staff)', 'Linked by hand to #1008 ($180.00)', '{"manual":true}'::jsonb) r`)).r
const linked = await one(`select q.status, q.shopify_order_id, q.shopify_draft_order_id d, p.stage, (select count(*)::int from contractor_project_orders o where o.project_id = p.id) po, (select count(*)::int from quote_events e where e.quote_id = q.id and kind = 'ordered') ev from quotes q join contractor_projects p on p.id = q.project_id where q.number = 'Q-6'`)
ok(byHand === 'linked' && linked.status === 'ordered' && linked.d === null && linked.stage === 'ordered' && linked.po === 1 && linked.ev === 1, 'linking by hand updates the quote, its project and its history together', JSON.stringify(linked))
const linkAgain = (await one(`select quote_link_order('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb6', 'gid://shopify/Order/8', 'Sam', 'x', null) r`)).r
ok(linkAgain === 'quote_has_order', 'a quote that has an order is not linked again')
await db.query(`insert into quotes (id, number, token, audience, source, name, email, inputs, lines, subtotal_full, discount_pct, discount_total, shipping, total, priced_at, expires_at, revision, status) values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5', 'Q-5', repeat('e', 32), 'public', 'builder', 'Dana', 'd@example.com', '{}', '[]', 200, 10, 20, 'free', 180, now(), now() + interval '1 day', 1, 'open')`)
ok((await one(`select quote_link_order('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5', 'gid://shopify/Order/3', 'Sam', 'x', null) r`)).r === 'order_taken' && (await one(`select status from quotes where number = 'Q-5'`)).status === 'open', 'an order another quote has is not linked to a second')
// A request for staff (final check, R8): the quote marked, the history line and the staff email together.
await db.query(`insert into quotes (id, number, token, audience, source, name, email, inputs, lines, subtotal_full, discount_pct, discount_total, shipping, total, priced_at, expires_at, revision, status) values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb7', 'Q-7', repeat('g', 32), 'contractor', 'portal', 'Chase', 'c@example.com', '{}', '[]', 200, 10, 20, 'free', 180, now(), now() + interval '1 day', 1, 'open')`)
const handoffJob = (key, kind = 'email') => JSON.stringify([{ kind, topic: 'quote.staff', dedupe_key: key, payload: { to: ['info@crazyseal.com'], subject: 'Order on terms' }, subject_table: 'quotes', subject_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb7', max_attempts: 10 }])
const handoffEvent = JSON.stringify({ actor: 'Chase', summary: 'Asked to order on payment terms', data: { request: 'terms_order' } })
let badHandoff = 'ok'
try { await one(`select quote_handoff('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb7', $1::jsonb, $2::jsonb) r`, [handoffEvent, handoffJob('h0', 'fax')]) } catch (e) { badHandoff = e.message }
const afterBad = await one(`select q.handoff, (select count(*)::int from quote_events e where e.quote_id = q.id) ev from quotes q where number = 'Q-7'`)
ok(/check/i.test(badHandoff) && afterBad.handoff === null && afterBad.ev === 0, 'a request whose email can\'t be queued is not saved either', JSON.stringify(afterBad))
const ho1 = (await one(`select quote_handoff('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb7', $1::jsonb, $2::jsonb) r`, [handoffEvent, handoffJob('h1')])).r
const ho2 = (await one(`select quote_handoff('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb7', $1::jsonb, $2::jsonb) r`, [handoffEvent, handoffJob('h1')])).r
const afterGood = await one(`select q.handoff, (select count(*)::int from quote_events e where e.quote_id = q.id and kind = 'handoff') ev, (select count(*)::int from outbox where dedupe_key = 'h1') jobs from quotes q where number = 'Q-7'`)
ok(ho1.quote.handoff === 'incomplete' && ho1.outbox_ids.length === 1 && ho2.outbox_ids.length === 0 && afterGood.ev === 2 && afterGood.jobs === 1, 'a request is saved with its email; a repeat is recorded with no second email', JSON.stringify(afterGood))
await db.query(`update quotes set status = 'cancelled' where number = 'Q-7'`)
ok((await one(`select quote_handoff('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb7', $1::jsonb, $2::jsonb) r`, [handoffEvent, handoffJob('h9')])).r === null && (await one(`select count(*)::int n from outbox where dedupe_key = 'h9'`)).n === 0, 'a quote no longer open takes no request and queues nothing')
await order('gid://shopify/Order/5', '#1005', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', { rev: 2 })
ok((await one(`select count(*)::int n from quote_events where kind = 'duplicate_order'`)).n === 1, 'a second order for the same quote is reported, not linked')
await db.query(`update shopify_orders set cancelled_at = now() where shopify_id = 'gid://shopify/Order/3'`)
await db.query(`update shopify_orders set cancelled_at = now() + interval '1 second' where shopify_id = 'gid://shopify/Order/3'`)
const cancelled = await one(`select count(*)::int n from quote_events where kind = 'order_cancelled'`)
ok(cancelled.n === 1 && (await one(`select status from quotes where number = 'Q-1'`)).status === 'ordered', 'a linked order cancelled later adds one line to the quote; the quote is not reopened by itself')

// Roofs: one transaction each
await db.query(`
  insert into roof_facilities (id, contractor_id, name) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Plant 1');
  insert into roof_assets (id, contractor_id, facility_id, tag, name, next_inspection_on) values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'R1', 'Main roof', '2026-06-01');
`)
const inspect = (date, score, req, problems = '[]') => one(`select roof_record_inspection('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Routine', $1, null, $2, 'notes', null, null, $3::jsonb, $4) r`, [date, score, problems, req])
const i1 = (await inspect('2026-11-20', 80, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', JSON.stringify([{ title: 'Open seam', severity: 'high', location: 'NE corner', est_cost: 450 }, { title: 'Ponding', severity: 'low' }]))).r
ok(i1.repeat === false && i1.problems === 2, 'an inspection and its two problems are saved together')
const i1b = (await inspect('2026-11-20', 80, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1')).r
ok(i1b.repeat === true && i1b.inspection_id === i1.inspection_id && (await one('select count(*)::int n from roof_inspections')).n === 1, 'the same form sent twice returns the inspection already saved')
await inspect('2026-10-01', 40, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2')
const roof = await one(`select condition_score, last_inspected_on::text d, next_inspection_on from roof_assets`)
ok(roof.condition_score === 80 && roof.d === '2026-11-20' && roof.next_inspection_on === null, 'an older inspection saved later does not overwrite the roof\'s newer summary', JSON.stringify(roof))
let bad = 'saved'
try { await inspect('2026-11-25', 70, null, JSON.stringify([{ title: 'x', severity: 'not-a-severity' }])) } catch { bad = 'refused' }
ok(bad === 'refused' && (await one('select count(*)::int n from roof_inspections')).n === 2, 'a problem that fails leaves no half-saved inspection behind')
let wrong = 'ran'
try { await db.query(`select roof_record_inspection('ffffffff-ffff-4fff-8fff-ffffffffffff', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Routine', '2026-11-26', null, 50, null, null, null)`) } catch { wrong = 'refused' }
ok(wrong === 'refused', 'another contractor cannot record an inspection on this roof')
const defs = (await db.query(`select id from roof_deficiencies order by title`)).rows.map((r) => r.id)
await db.query(`insert into roof_estimates (id, contractor_id, roof_asset_id, number, scenario, status, deficiency_ids) values ('99999999-9999-4999-8999-999999999999', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'E-1', 'repair', 'sent', $1)`, [defs])
const move = (from, to) => one(`select roof_set_estimate_status('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '99999999-9999-4999-8999-999999999999', $1, $2, 'ok') r`, [from, to])
const m1 = (await move('sent', 'approved')).r
ok(m1.ok && m1.moved === 2 && (await one(`select count(*)::int n from roof_deficiencies where status = 'scheduled'`)).n === 2, 'approving an estimate schedules the problems it covers in the same change')
await db.query(`update roof_deficiencies set status = 'open'`) // as if the second write had been lost before this migration
const m2 = (await move('sent', 'approved')).r
ok(m2.ok && m2.moved === 2, 'pressing Approve again finishes a change that was cut off')
const m3 = (await move('draft', 'sent')).r
ok(m3.ok === false && m3.status === 'approved', 'a stale page (it thinks the estimate is still a draft) changes nothing')
// Scheduled jobs (046): one run at a time, one run per scheduled slot for an untrusted caller (a few
// tries if it fails), and only the run that holds the lock can record its result.
await db.query(`delete from scheduled_jobs`)
const slotA = '2026-12-02T09:30:00Z', slotB = '2026-12-03T09:30:00Z'
const begin = (slot, trigger = 'schedule', retry = 600) => one(`select scheduled_job_begin('cleanup', $1::timestamptz, 3, $3, 120, $2, null) r`, [slot, trigger, retry])
const starts = await Promise.all(Array.from({ length: 8 }, async () => { const c = conn('cs_migrations_upgrade'); await c.connect(); const r = await c.query(`select scheduled_job_begin('cleanup', $1::timestamptz, 3, 600, 120, 'schedule', null) r`, [slotA]); await c.end(); return r.rows[0].r }))
const runs = starts.filter((r) => r.decision === 'run')
ok(runs.length === 1 && starts.filter((r) => r.decision === 'busy').length === 7, 'eight callers at once in one slot: one runs, seven are told it is busy', starts.map((r) => r.decision).join(','))
const notHolder = (await one(`select scheduled_job_finish('cleanup', gen_random_uuid(), true, '{}'::jsonb) f`)).f
ok(notHolder === false, 'a run that does not hold the lock can\'t record a result')
ok((await one(`select scheduled_job_finish('cleanup', $1::uuid, true, '{"removed":3}'::jsonb) f`, [runs[0].token])).f === true, 'the run that holds it can')
const rec = await one(`select last_status, locked_until, last_succeeded_at is not null s, last_result, slot_done from scheduled_jobs where job = 'cleanup'`)
ok(rec.last_status === 'ok' && rec.locked_until === null && rec.s && rec.last_result.removed === 3 && rec.slot_done === true, 'the result is recorded, the lock freed and the slot done', JSON.stringify(rec))
ok((await begin(slotA, 'schedule', 0)).r.decision === 'not_due', 'another untrusted call in the same slot does not run')
const trusted = (await begin(null, 'manual')).r
ok(trusted.decision === 'run', 'a trusted call (secret, or Run now) does')
await one(`select scheduled_job_finish('cleanup', $1::uuid, true, '{}'::jsonb) f`, [trusted.token])
const slotState = await one(`select slot_at, slot_done from scheduled_jobs where job = 'cleanup'`)
ok(slotState.slot_done === true && new Date(slotState.slot_at).toISOString() === new Date(slotA).toISOString(), 'and leaves the slot as it was')
// The next slot: a failed run is tried again after the wait, at most three times.
const b1 = (await begin(slotB)).r
await one(`select scheduled_job_finish('cleanup', $1::uuid, false, '{"error":"Failed"}'::jsonb) f`, [b1.token])
ok(b1.decision === 'run' && (await begin(slotB)).r.decision === 'not_due', 'a new slot runs; after its run failed, not again straight away')
let tries = 1
for (let i = 0; i < 4; i++) {
  await db.query(`update scheduled_jobs set last_started_at = now() - interval '11 minutes' where job = 'cleanup'`)
  const t = (await begin(slotB)).r
  if (t.decision !== 'run') break
  tries++
  await one(`select scheduled_job_finish('cleanup', $1::uuid, false, '{}'::jsonb) f`, [t.token])
}
ok(tries === 3, 'after the retry wait it may, up to three tries in the slot', `(${tries})`)
await db.query(`update scheduled_jobs set locked_until = now() + interval '1 minute' where job = 'cleanup'`)
ok((await begin(null)).r.decision === 'busy', 'a run in progress blocks even a trusted call')
await db.query(`update scheduled_jobs set locked_until = now() - interval '1 second' where job = 'cleanup'`)
ok((await begin(null)).r.decision === 'run', 'a lock that ran out (the run died) does not block the job')
let badName = 'ok'
try { await one(`select scheduled_job_begin('', null, 3, 0, 60, 'schedule', null) r`) } catch (e) { badName = e.message }
ok(/bad job name/.test(badName), 'an empty job name is refused')
// Pro passwords (047): the new password, a new version and no sessions, together.
await db.query(`delete from pro_sessions; delete from pro_users where email = 'fence@example.com'`)
const pro = (await one(`insert into pro_users (email, password_hash) values ('fence@example.com', 'old-hash-xxxxxxxxxxxxxxxxxxxx') returning id, credential_version v`))
await db.query(`insert into pro_sessions (pro_user_id, token_hash, expires_at, credential_version) values ($1, 'a', now() + interval '1 day', 0), ($1, 'b', now() + interval '1 day', 0)`, [pro.id])
const v1 = (await one(`select pro_set_password($1, 'new-hash-xxxxxxxxxxxxxxxxxxxx') v`, [pro.id])).v
const fenced = await one(`select credential_version v, password_hash h, (select count(*)::int from pro_sessions where pro_user_id = $1) s from pro_users where id = $1`, [pro.id])
ok(pro.v === 0 && v1 === 1 && fenced.v === 1 && fenced.h === 'new-hash-xxxxxxxxxxxxxxxxxxxx' && fenced.s === 0, 'pro_set_password saves the password, bumps the version and ends every session', JSON.stringify(fenced))
let noAccount = 'ok'
try { await one(`select pro_set_password(gen_random_uuid(), 'new-hash-xxxxxxxxxxxxxxxxxxxx') v`) } catch (e) { noAccount = e.message }
ok(/no such account/.test(noAccount), 'and refuses an account that does not exist')
// A reset link and a password change at the same time (final check, R10): the reset, sent before
// the change, waits for it and then writes nothing.
await db.query(`delete from pro_sessions; delete from pro_magic_links`)
await db.query(`insert into pro_magic_links (email, token_hash, expires_at, credential_version) values ('fence@example.com', 'reset-before', now() + interval '1 hour', $1)`, [v1])
const p1 = conn('cs_migrations_upgrade'), p2 = conn('cs_migrations_upgrade')
await p1.connect(); await p2.connect()
await p1.query('begin')
await p1.query(`select pro_set_password($1, 'changed-hash-xxxxxxxxxxxxxxxxx')`, [pro.id])
const resetting = p2.query(`select pro_reset_password('reset-before', 'reset-hash-xxxxxxxxxxxxxxxxxxx') r`)
await new Promise((r) => setTimeout(r, 200))
await p1.query('commit')
const resetResult = (await resetting).rows[0].r
const afterReset = await one(`select password_hash h, credential_version v from pro_users where id = $1`, [pro.id])
ok(resetResult === null && afterReset.h === 'changed-hash-xxxxxxxxxxxxxxxxx', 'a reset link sent before a password change, used while it happens, writes nothing: the change stands', JSON.stringify(afterReset))
await db.query(`insert into pro_magic_links (email, token_hash, expires_at, credential_version) values ('fence@example.com', 'reset-after', now() + interval '1 hour', $1), ('fence@example.com', 'other-link', now() + interval '1 hour', $1)`, [afterReset.v])
await db.query(`insert into pro_sessions (pro_user_id, token_hash, expires_at, credential_version) values ($1, 'c', now() + interval '1 day', $2)`, [pro.id, afterReset.v])
const resetGood = (await p2.query(`select pro_reset_password('reset-after', 'reset-hash-xxxxxxxxxxxxxxxxxxx') r`)).rows[0].r
const afterReset2 = await one(`select u.password_hash h, u.credential_version v, (select count(*)::int from pro_sessions s where s.pro_user_id = u.id) s, (select count(*)::int from pro_magic_links l where l.email = u.email and l.used_at is null) links from pro_users u where id = $1`, [pro.id])
ok(resetGood?.version === afterReset.v + 1 && afterReset2.h === 'reset-hash-xxxxxxxxxxxxxxxxxxx' && afterReset2.s === 0 && afterReset2.links === 0, 'a current link writes the password, bumps the version, ends sessions and voids the other links, in one step', JSON.stringify(afterReset2))
ok((await p2.query(`select pro_reset_password('reset-after', 'again-hash-xxxxxxxxxxxxxxxxxxx') r`)).rows[0].r === null, 'and works once')
await p1.end(); await p2.end()
// Pricing changes with their log line (048), from two sessions at once.
await db.query(`delete from pricing_log`)
const ct = (await one(`insert into contractors (slug, segment, company, payment_terms) values ('audit-test', 'rv', 'Audit Test', 'card') returning id`)).id
const log = (summary, subject = 'contractor') => JSON.stringify({ actor_email: 'a@crazyseal.com', actor_name: 'A', subject, subject_id: ct, summary, changes: { x: [1, 2] } })
const s1 = conn('cs_migrations_upgrade'), s2 = conn('cs_migrations_upgrade')
await s1.connect(); await s2.connect()
// Session 1 (an Admin) changes the terms inside an open transaction; session 2 (a rep-only save that
// read the old row) changes the company name meanwhile and has to wait for it, then must not
// put the terms back.
await s1.query('begin')
await s1.query(`select pricing_change('contractors', $1, '{"payment_terms":"terms"}', '{"payment_terms":"card"}', $2)`, [ct, log('terms')])
const waiting = s2.query(`select pricing_change('contractors', $1, '{"company":"Audit Test LLC"}', '{"company":"Audit Test"}', $2) r`, [ct, log('name')])
await new Promise((r) => setTimeout(r, 200))
await s1.query('commit')
const second = (await waiting).rows[0].r
const both = await one(`select payment_terms, company from contractors where id = $1`, [ct])
ok(second === true && both.payment_terms === 'terms' && both.company === 'Audit Test LLC', 'two changes to different fields at once: both stand, neither puts the other back', JSON.stringify(both))
const stale = (await s2.query(`select pricing_change('contractors', $1, '{"payment_terms":"card"}', '{"payment_terms":"card"}', $2) r`, [ct, log('stale')])).rows[0].r
ok(stale === false && (await one(`select payment_terms from contractors where id = $1`, [ct])).payment_terms === 'terms', 'a change from a stale page writes nothing')
await s1.end(); await s2.end()
const logged = (await one(`select count(*)::int n from pricing_log where subject_id = $1`, [ct])).n
ok(logged === 2, 'one log line per change that was saved', `(${logged})`)
let refused = 'ok'
try { await one(`select pricing_change('contractors', $1, '{"payment_terms":"card"}', '{}', $2) r`, [ct, log('bad', 'not-a-subject')]) } catch (e) { refused = e.message }
ok(/check/i.test(refused) && (await one(`select payment_terms from contractors where id = $1`, [ct])).payment_terms === 'terms', 'when the log refuses the line, the change is not saved either')
let notLogged = 'ok'
try { await one(`select pricing_change('quotes', $1, '{"status":"open"}', '{}', $2) r`, [ct, log('x')]) } catch (e) { notLogged = e.message }
ok(/not a logged table/.test(notLogged), 'only the two logged tables can be changed this way')
const settingsSaved = (await one(`select pricing_change('pricing_settings', 'true', '{"offer_hours":48}', '{}', $1) r`, [log('settings', 'settings')])).r
ok(settingsSaved === true && (await one(`select offer_hours from pricing_settings`)).offer_hours === 48, 'a settings change is saved with its line')

// Lead owners (058): claims from several sessions at once, assignments, status and referral, each with its history line.
const staffId = async (name, role, active = true) => (await one(`insert into staff (name, email, role, is_active) values ($1, lower($1) || '@crazyseal.com', $2, $3) returning id`, [name, role, active])).id
const mike = await staffId('Mike Ward', 'sales_rep'), amber = await staffId('Amber Zep', 'sales_rep'), jordan = await staffId('Jordan', 'admin'), gone = await staffId('Old Rep', 'sales_rep', false)
const leadId = (await one(`insert into leads (name, email, lead_type) values ('Dana Lopez', 'dana@example.com', 'quote') returning id`)).id
const actor = (id, name) => JSON.stringify({ email: `${name.toLowerCase().replace(/ /g, '')}@crazyseal.com`, name, staff_id: id })
const claimAs = async (id, name) => { const c = conn('cs_migrations_upgrade'); await c.connect(); const r = await c.query(`select lead_set_owner($1, 'claim', $2, null, $3) r`, [leadId, id, actor(id, name)]); await c.end(); return { who: name, ...r.rows[0].r } }
const race = await Promise.all([0, 1, 2, 3].flatMap(() => [claimAs(mike, 'Mike Ward'), claimAs(amber, 'Amber Zep')]))
const won = race.filter((r) => r.ok && r.kind === 'claim')
const winner = won[0]?.who
const loserAnswers = race.filter((r) => r.who !== winner)
ok(won.length === 1 && loserAnswers.every((r) => !r.ok && r.reason === 'taken' && r.owner?.name === winner && r.claimed_at), 'eight claims at once from two reps: exactly one wins, every other rep is told who has it', JSON.stringify(race.map((r) => `${r.who}:${r.ok ? r.kind : r.reason}`)))
ok(race.filter((r) => r.who === winner && !(r.ok && r.kind === 'claim')).every((r) => r.ok && r.kind === 'none'), "the winner's own repeat clicks change nothing")
ok((await one(`select count(*)::int n from lead_events where lead_id = $1 and kind = 'claim'`, [leadId])).n === 1, 'one claim, one history line')
const [owner, other] = winner === 'Mike Ward' ? [[mike, 'Mike Ward'], [amber, 'Amber Zep']] : [[amber, 'Amber Zep'], [mike, 'Mike Ward']]
const notYours = (await one(`select lead_set_owner($1, 'release', null, $2, $3) r`, [leadId, other[0], actor(other[0], other[1])])).r
ok(!notYours.ok && notYours.reason === 'not_yours' && notYours.owner.name === owner[1], "a rep can't release someone else's lead")
const released = (await one(`select lead_set_owner($1, 'release', null, $2, $3) r`, [leadId, owner[0], actor(owner[0], owner[1])])).r
const afterRelease = await one(`select owner_staff_id, claimed_at from leads where id = $1`, [leadId])
ok(released.ok && released.kind === 'release' && afterRelease.owner_staff_id === null && afterRelease.claimed_at === null, 'the owner releases it: unclaimed again')
const inactive = (await one(`select lead_set_owner($1, 'claim', $2, null, $3) r`, [leadId, gone, actor(gone, 'Old Rep')])).r
const adminClaim = (await one(`select lead_set_owner($1, 'claim', $2, null, $3) r`, [leadId, jordan, actor(jordan, 'Jordan')])).r
ok(inactive.reason === 'not_rep' && adminClaim.reason === 'not_rep', 'only active Sales reps can own a lead (not a turned-off rep, not an admin)')
let forOther = 'ok'
try { await one(`select lead_set_owner($1, 'claim', $2, null, $3) r`, [leadId, mike, actor(amber, 'Amber Zep')]) } catch (e) { forOther = e.message }
ok(/for the person claiming/.test(forOther), 'a claim is only ever for the person claiming')
const assigned = (await one(`select lead_set_owner($1, 'assign', $2, null, $3) r`, [leadId, amber, actor(jordan, 'Jordan')])).r
const noticed = await one(`select owner_staff_id, owner_notice_at, claimed_at from leads where id = $1`, [leadId])
ok(assigned.ok && assigned.kind === 'assign' && noticed.owner_staff_id === amber && noticed.owner_notice_at && noticed.claimed_at, 'an admin assigns it to Amber, who gets the "assigned to you" notice')
const stalePick = (await one(`select lead_set_owner($1, 'assign', $2, null, $3) r`, [leadId, mike, actor(jordan, 'Jordan')])).r
ok(!stalePick.ok && stalePick.reason === 'changed' && stalePick.owner.name === 'Amber Zep' && (await one(`select owner_staff_id from leads where id = $1`, [leadId])).owner_staff_id === amber, 'an assignment from a page that still showed it unclaimed changes nothing and says who has it')
const repClaimTaken = (await one(`select lead_set_owner($1, 'claim', $2, null, $3) r`, [leadId, mike, actor(mike, 'Mike Ward')])).r
ok(!repClaimTaken.ok && repClaimTaken.reason === 'taken', "a rep can't claim a lead someone else has")
const moved = (await one(`select lead_set_owner($1, 'assign', $2, $3, $4) r`, [leadId, mike, amber, actor(jordan, 'Jordan')])).r
const moveLine = await one(`select kind, actor_name, from_name, to_name, from_staff_id, to_staff_id from lead_events where lead_id = $1 order by id desc limit 1`, [leadId])
ok(moved.ok && moved.kind === 'reassign' && moveLine.kind === 'reassign' && moveLine.actor_name === 'Jordan' && moveLine.from_name === 'Amber Zep' && moveLine.to_name === 'Mike Ward' && moveLine.from_staff_id === amber && moveLine.to_staff_id === mike, 'reassigning logs who did it, from whom and to whom', JSON.stringify(moveLine))
const toInactive = (await one(`select lead_set_owner($1, 'assign', $2, $3, $4) r`, [leadId, gone, mike, actor(jordan, 'Jordan')])).r
ok(!toInactive.ok && toInactive.reason === 'not_rep', "a lead can't be assigned to a login that isn't an active Sales rep")
const unassigned = (await one(`select lead_set_owner($1, 'assign', null, $2, $3) r`, [leadId, mike, actor(jordan, 'Jordan')])).r
ok(unassigned.ok && unassigned.kind === 'unassign' && (await one(`select owner_staff_id, owner_notice_at from leads where id = $1`, [leadId])).owner_staff_id === null, 'an admin can unassign it')
await one(`select lead_set_owner($1, 'claim', $2, null, $3) r`, [leadId, mike, actor(mike, 'Mike Ward')])
const ampOnMike = (await one(`select lead_set_status($1, 'contacted', $2, $3) r`, [leadId, actor(amber, 'Amber Zep'), amber])).r
ok(!ampOnMike.ok && ampOnMike.reason === 'not_yours' && ampOnMike.owner.name === 'Mike Ward' && (await one(`select status from leads where id = $1`, [leadId])).status === 'new', "a rep can't move another rep's lead")
const mikeMoves = (await one(`select lead_set_status($1, 'quoted', $2, $3) r`, [leadId, actor(mike, 'Mike Ward'), mike])).r
const leadSt = await one(`select status, status_changed_at from leads where id = $1`, [leadId])
const stLine = await one(`select kind, detail from lead_events where lead_id = $1 order by id desc limit 1`, [leadId])
ok(mikeMoves.ok && leadSt.status === 'quoted' && leadSt.status_changed_at && stLine.kind === 'status' && stLine.detail.from === 'new' && stLine.detail.to === 'quoted', 'the owner moves it to Quoted, with a history line')
const adminMoves = (await one(`select lead_set_status($1, 'won', $2, null) r`, [leadId, actor(jordan, 'Jordan')])).r
const same = (await one(`select lead_set_status($1, 'won', $2, null) r`, [leadId, actor(jordan, 'Jordan')])).r
ok(adminMoves.ok && same.ok && same.unchanged && (await one(`select count(*)::int n from lead_events where lead_id = $1 and kind = 'status'`, [leadId])).n === 2, 'an admin can move any lead; the same status again logs nothing')
const onlyBiz = (await one(`select lead_set_status($1, 'lost', $2, null, true) r`, [leadId, actor(jordan, 'Jordan')])).r
ok(!onlyBiz.ok && onlyBiz.reason === 'not_found', 'someone with Applications only can change only dealer leads')
let badStatus = 'ok'
try { await one(`select lead_set_status($1, 'maybe', $2, null) r`, [leadId, actor(jordan, 'Jordan')]) } catch (e) { badStatus = e.message }
ok(/check/i.test(badStatus), 'an unknown status is refused by the CHECK')
let oldStatuses = 'ok'
try { for (const s of ['new', 'contacted', 'qualified', 'closed', 'spam', 'quoted', 'won', 'lost']) await db.query(`update leads set status = $1 where id = $2`, [s, leadId]) } catch (e) { oldStatuses = e.message }
ok(oldStatuses === 'ok', 'every old status and Quoted, Won and Lost are accepted', oldStatuses)
const ctr = (await one(`insert into contractors (slug, segment, company) values ('referral-test', 'rv', 'Referral Roofing') returning id`)).id
const amberRef = (await one(`select lead_set_referral($1, $2, $3, $4) r`, [leadId, ctr, actor(amber, 'Amber Zep'), amber])).r
const refd = (await one(`select lead_set_referral($1, $2, $3, $4) r`, [leadId, ctr, actor(mike, 'Mike Ward'), mike])).r
const refLine = await one(`select kind, detail from lead_events where lead_id = $1 order by id desc limit 1`, [leadId])
ok(!amberRef.ok && refd.ok && refd.to_name === 'Referral Roofing' && (await one(`select referred_contractor_id from leads where id = $1`, [leadId])).referred_contractor_id === ctr && refLine.kind === 'referral' && refLine.detail.to_name === 'Referral Roofing', "the owner refers it to a contractor (another rep can't), with a history line")
const noCtr = (await one(`select lead_set_referral($1, gen_random_uuid(), $2, null) r`, [leadId, actor(jordan, 'Jordan')])).r
const cleared = (await one(`select lead_set_referral($1, null, $2, null) r`, [leadId, actor(jordan, 'Jordan')])).r
ok(noCtr.reason === 'no_contractor' && cleared.ok && (await one(`select referred_contractor_id, referred_at from leads where id = $1`, [leadId])).referred_contractor_id === null, 'a contractor that does not exist is refused; clearing works')
ok((await one(`select contractor_id from leads where id = $1`, [leadId])).contractor_id === null, 'the referral is its own column: contractor_id (the page a request came from) is untouched')
const amberCall = (await one(`select lead_mark_called($1, $2, $3) r`, [leadId, actor(amber, 'Amber Zep'), amber])).r
const mikeCall = (await one(`select lead_mark_called($1, $2, $3) r`, [leadId, actor(mike, 'Mike Ward'), mike])).r
const callLine = await one(`select kind, actor_name from lead_events where lead_id = $1 order by id desc limit 1`, [leadId])
ok(!amberCall.ok && amberCall.reason === 'not_yours' && mikeCall.ok && (await one(`select called_at from leads where id = $1`, [leadId])).called_at && callLine.kind === 'called' && callLine.actor_name === 'Mike Ward', '"Called them" by the owner is saved with a history line; another rep can\'t')
await db.query(`delete from leads where id = $1`, [leadId])
ok((await one(`select count(*)::int n from lead_events where lead_id = $1`, [leadId])).n === 0, "a deleted lead's history goes with it")
ok((await one(`select hot_quote_over::float8 v, hot_expiring_hours h, alerts_on a, assign_email e from lead_settings`)).a === false, 'lead alerts start off')
// Prospects (069): Research next from several sessions at once, a hold that ran out, a save after
// someone else's check, two saves at once, moves from a page that is behind, and do not contact
// (the paths of docs/statecharts/prospects, on the real functions).
{
  const who = (name) => JSON.stringify({ email: `${name.toLowerCase()}@crazyseal.com`, name })
  const company = async (place, name, score) => Number((await one(`insert into prospects (place_id, name, fit_score) values ($1, $2, $3) returning id`, [place, name, score])).id)
  const best = await company('900001', 'Mesa Flat Roofs', 90), second = await company('900002', 'Desert TPO', 80), third = await company('900003', 'Sun Coatings', 70)
  const nextAs = async (name, skip = []) => { const c = conn('cs_migrations_upgrade'); await c.connect(); const r = await c.query(`select prospect_claim_next($1, '{}'::jsonb, $2::bigint[]) id`, [who(name), skip]); await c.end(); return r.rows[0].id == null ? null : Number(r.rows[0].id) }
  const got = await Promise.all(['Ann', 'Ben', 'Cal'].map((n) => nextAs(n)))
  ok(new Set(got).size === 3 && got.every(Boolean), 'three people press Research next at once: three different companies, each held for its presser', JSON.stringify(got))
  ok((await nextAs('Dee')) === null, 'while every hold is live, nothing is left for a fourth person')
  const annHas = got[0]
  // Ann's hold runs out (20 minutes, no keepHold); the next press takes it, best first.
  await db.query(`update prospects set claimed_until = now() - interval '1 minute' where id = $1`, [annHas])
  ok((await nextAs('Dee')) === annHas && (await one(`select claimed_by_email e from prospects where id = $1`, [annHas])).e === 'dee@crazyseal.com', 'a hold that ran out is taken by the next person')
  const save = async (name, id, entry) => (await one(`select prospect_log_research($1, $2::jsonb, $3) r`, [id, JSON.stringify(entry), who(name)])).r
  // Ann's late save (her page said "never checked") lands, and lets go of Dee's hold; Dee's save from
  // the same view is refused and says who; Dee saves again with the time as the page now shows it
  // (as PostgREST sends it), and hers goes in after Ann's.
  const late = await save('Ann', annHas, { verdict: 'good_fit', checked: ['website'], seen_checked_at: null })
  ok(late.ok && late.stage === 'good_fit' && (await one(`select claimed_by_email e from prospects where id = $1`, [annHas])).e === null, "the first holder's late save lands, and the hold goes with it")
  const dee = await save('Dee', annHas, { verdict: 'not_fit', not_fit_reason: 'too_small', seen_checked_at: null })
  ok(!dee.ok && dee.reason === 'checked_since' && dee.by === 'Ann' && dee.verdict === 'good_fit', 'a save from a page drawn before that check is refused, and says who checked it', JSON.stringify(dee))
  const shown = (await one(`select to_json(last_checked_at) #>> '{}' t from prospects where id = $1`, [annHas])).t
  const deeAgain = await save('Dee', annHas, { verdict: 'not_fit', not_fit_reason: 'too_small', seen_checked_at: shown })
  const lines = (await db.query(`select author_name, verdict from prospect_log where prospect_id = $1 and kind = 'research' order by id`, [annHas])).rows.map((r) => `${r.author_name}:${r.verdict}`)
  const now = await one(`select stage, verdict, not_fit_reason from prospects where id = $1`, [annHas])
  ok(deeAgain.ok && JSON.stringify(lines) === '["Ann:good_fit","Dee:not_fit"]' && now.stage === 'not_fit' && now.verdict === 'not_fit' && now.not_fit_reason === 'too_small', 'saving again with the check the page now shows adds it after the other; the company shows the latest verdict', `${shown} ${JSON.stringify(lines)}`)
  // Two saves at once from the same view of a company never checked: one lands, the other is told.
  const both = await Promise.all(['Ann', 'Ben'].map(async (name) => { const c = conn('cs_migrations_upgrade'); await c.connect(); const r = await c.query(`select prospect_log_research($1, $2::jsonb, $3) r`, [third, JSON.stringify({ verdict: 'need_info', seen_checked_at: null }), who(name)]); await c.end(); return r.rows[0].r }))
  ok(both.filter((r) => r.ok).length === 1 && both.some((r) => r.reason === 'checked_since') && (await one(`select count(*)::int n from prospect_log where prospect_id = $1 and kind = 'research'`, [third])).n === 1, 'two saves at once from pages drawn before either: one lands, the other is told')
  // Moves: only from the stage the person saw; never to Reached out or Talking while do not contact.
  const move = async (name, id, stage, reason, expect) => (await one(`select prospect_set_stage($1, $2, $3, $4, $5) r`, [id, stage, reason, expect, who(name)])).r
  await save('Ben', second, { verdict: 'good_fit' })
  const first = await move('Ann', second, 'reached_out', null, 'good_fit')
  const stale = await move('Ben', second, 'not_fit', 'too_small', 'good_fit')
  ok(first.ok && !stale.ok && stale.reason === 'moved' && stale.stage === 'reached_out', 'a move from a page that is behind changes nothing and says where it is now')
  const research = await save('Cal', second, { verdict: 'not_fit', not_fit_reason: 'other' })
  ok(research.ok && research.stage === 'reached_out', 'research on a company being contacted logs the verdict and leaves the stage to the menu')
  ok((await move('Ann', second, 'not_fit', null, 'reached_out')).reason === 'not_fit_reason', 'Not a fit needs a reason')
  await one(`select prospect_set_do_not_contact($1, true, $2) r`, [best, who('Ann')])
  ok((await move('Ann', best, 'talking', null, null)).reason === 'do_not_contact', "a do not contact company can't go to Talking")
  ok((await one(`select count(*)::int n from prospect_log where kind = 'stage' and prospect_id = $1`, [second])).n === 1, 'each move that landed has its line, and only those')
}
// View as demos (src/lib/contractor/demo.ts): clearing one, in clearDemo's order (its quotes, then the
// company, then its demo logins), leaves no row of it in any table, and touches nothing else: not the
// real contractor above, and not a real login that was on the demo's team.
{
  const DEMO_CO = 'dededede-dede-4ede-8ede-dededededede'
  const DEMO_USER = 'dededede-dede-4ede-8ede-dededede0001'
  const REAL_USER = 'dededede-dede-4ede-8ede-dededede0002'
  const realBefore = await one(`select (select count(*) from quotes where contractor_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')::int q, (select count(*) from roof_facilities where contractor_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')::int f`)
  await db.query(`
    insert into pro_users (id, email, display_name) values ('${DEMO_USER}', '3f2a9c01de.0badf00d@demo.crazyseal.invalid', 'Sam Sample'), ('${REAL_USER}', 'real.person@example.com', 'Real Person');
    insert into contractors (id, slug, company, is_listed, import_key, email) values ('${DEMO_CO}', 'demo-3f2a9c01de-0badf00d', 'Sample Roofing Co.', false, 'demo:amber@crazyseal.com', '3f2a9c01de.0badf00d@demo.crazyseal.invalid');
    insert into contractor_members (pro_user_id, contractor_id, role, status) values ('${DEMO_USER}', '${DEMO_CO}', 'owner', 'active'), ('${REAL_USER}', '${DEMO_CO}', 'admin', 'active');
    insert into contractor_customers (contractor_id, name, created_by) values ('${DEMO_CO}', 'Demo customer', '${DEMO_USER}');
    insert into contractor_projects (contractor_id, name, stage, created_by, assigned_to) values ('${DEMO_CO}', 'Demo job', 'lead', '${DEMO_USER}', '${DEMO_USER}');
    insert into contractor_activity (contractor_id, actor_id, actor_name, entity, action, summary) values ('${DEMO_CO}', '${DEMO_USER}', 'Sam Sample', 'projects', 'create', 'Created a job');
    insert into roof_facilities (id, contractor_id, name) values ('dededede-dede-4ede-8ede-dededede0003', '${DEMO_CO}', 'Demo barn');
    insert into roof_assets (id, contractor_id, facility_id, tag, name) values ('dededede-dede-4ede-8ede-dededede0004', '${DEMO_CO}', 'dededede-dede-4ede-8ede-dededede0003', 'R1', 'Demo roof');
    insert into pro_sessions (pro_user_id, token_hash, expires_at) values ('${DEMO_USER}', 'demo-session', now() + interval '1 day');
    insert into ai_conversations (assistant, pro_user_id, title) values ('dealer', '${DEMO_USER}', 'Demo chat');
  `)
  await db.query(
    `insert into quotes (id, number, token, audience, source, name, email, inputs, lines, subtotal_full, discount_pct, discount_total, shipping, total, priced_at, expires_at, revision, status, contractor_id, created_by_pro_user)
     values ('dededede-dede-4ede-8ede-dededede0005', 'Q-DEMO', 'demo' || repeat('9', 28), 'contractor', 'portal', 'Demo quote', '3f2a9c01de.0badf00d@demo.crazyseal.invalid', '{}', '[]'::jsonb, 100, 0, 0, 'free', 100, now(), now() + interval '1 day', 1, 'open', '${DEMO_CO}', '${DEMO_USER}')`,
  )
  await db.query(`insert into quote_events (quote_id, kind, summary) values ('dededede-dede-4ede-8ede-dededede0005', 'created', 'Priced')`)
  // The real login on the demo team has its own quote from the public builder: no company, and it stays.
  await db.query(
    `insert into quotes (id, number, token, audience, source, name, email, inputs, lines, subtotal_full, discount_pct, discount_total, shipping, total, priced_at, expires_at, revision, status, contractor_id, created_by_pro_user)
     values ('dededede-dede-4ede-8ede-dededede0007', 'Q-REAL', 'real' || repeat('9', 28), 'public', 'builder', 'Real Person', 'real.person@example.com', '{}', '[]'::jsonb, 100, 0, 0, 'free', 100, now(), now() + interval '1 day', 1, 'open', null, '${REAL_USER}')`,
  )
  // A quote saved in the demo from another tab between the reset's first two deletes: no company left.
  await db.query(
    `insert into quotes (id, number, token, audience, source, name, email, inputs, lines, subtotal_full, discount_pct, discount_total, shipping, total, priced_at, expires_at, revision, status, contractor_id, created_by_pro_user)
     values ('dededede-dede-4ede-8ede-dededede0006', 'Q-STRAY', 'stray' || repeat('9', 27), 'contractor', 'portal', 'Stray', '3f2a9c01de.0badf00d@demo.crazyseal.invalid', '{}', '[]'::jsonb, 100, 0, 0, 'free', 100, now(), now() + interval '1 day', 1, 'open', null, '${DEMO_USER}')`,
  )
  let cleared = 'ok'
  try {
    await db.query(`delete from quotes where contractor_id = '${DEMO_CO}'`)
    await db.query(`delete from contractors where id = '${DEMO_CO}' and import_key like 'demo:%'`)
    // clearDemo sweeps strays of the demo's own logins only (demo addresses), never a real login's.
    await db.query(`delete from quotes where created_by_pro_user in ('${DEMO_USER}') and contractor_id is null`)
    await db.query(`delete from pro_users where id in ('${DEMO_USER}', '${REAL_USER}') and email like '%@demo.crazyseal.invalid'`)
  } catch (e) {
    cleared = e.message
  }
  ok(cleared === 'ok', 'a View as demo clears without a guard refusing (050 lets a company’s own seats go with it)', cleared === 'ok' ? '' : `(${cleared})`)
  const left = await one(`select
      (select count(*) from contractors where id = '${DEMO_CO}')::int c,
      (select count(*) from contractor_members where contractor_id = '${DEMO_CO}')::int m,
      (select count(*) from contractor_customers where contractor_id = '${DEMO_CO}')::int cu,
      (select count(*) from contractor_projects where contractor_id = '${DEMO_CO}')::int p,
      (select count(*) from contractor_activity where contractor_id = '${DEMO_CO}')::int a,
      (select count(*) from roof_facilities where contractor_id = '${DEMO_CO}')::int f,
      (select count(*) from roof_assets where contractor_id = '${DEMO_CO}')::int r,
      (select count(*) from quotes where id in ('dededede-dede-4ede-8ede-dededede0005', 'dededede-dede-4ede-8ede-dededede0006'))::int q,
      (select count(*) from quote_events where quote_id = 'dededede-dede-4ede-8ede-dededede0005')::int qe,
      (select count(*) from pro_users where id = '${DEMO_USER}')::int u,
      (select count(*) from pro_sessions where pro_user_id = '${DEMO_USER}')::int s,
      (select count(*) from ai_conversations where pro_user_id = '${DEMO_USER}')::int ai`)
  ok(Object.values(left).every((n) => n === 0), 'clearing a View as demo leaves none of its rows behind', JSON.stringify(left))
  const realAfter = await one(`select (select count(*) from quotes where contractor_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')::int q, (select count(*) from roof_facilities where contractor_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')::int f`)
  const realUser = await one(`select (select count(*) from pro_users where id = '${REAL_USER}')::int n, (select count(*) from quotes where id = 'dededede-dede-4ede-8ede-dededede0007')::int q`)
  ok(JSON.stringify(realAfter) === JSON.stringify(realBefore) && realUser.n === 1 && realUser.q === 1, 'and touches nothing else: the real contractor’s quotes and roofs, a real login on the demo team and its own quote')
}
// 062: the "on its way" email queued and its boxes claimed together, never twice for a box.
const job = (key) => JSON.stringify({ kind: 'email', topic: 'order.shipment_on_its_way', dedupe_key: key, payload: { to: 'a@example.com', subject: 's', html: 'h' }, max_attempts: 8 })
const notice = async (c, order, boxes, key) => (await c.query(`select order_shipment_notice($1, $2::text[], $3::jsonb) r`, [order, boxes, job(key)])).rows[0].r
const n1 = await notice(db, 'gid://shopify/Order/1', ['F1', 'F2'], 'order.shipment:F1')
ok(n1.status === 'queued' && (await one(`select count(*)::int n from order_shipment_notices where outbox_id = $1`, [n1.outbox_id])).n === 2, 'order_shipment_notice queues one email and claims both boxes', JSON.stringify(n1))
const n2 = await notice(db, 'gid://shopify/Order/1', ['F2', 'F3'], 'order.shipment:F2')
ok(n2.status === 'taken' && JSON.stringify(n2.taken) === '["F2"]' && (await one(`select count(*)::int n from outbox where dedupe_key = 'order.shipment:F2'`)).n === 0, 'a box already claimed: nothing queued, and it says which', JSON.stringify(n2))
const n3 = await notice(db, 'gid://shopify/Order/1', ['F4'], 'order.shipment:F1')
ok(n3.status === 'duplicate' && (await one(`select outbox_id from order_shipment_notices where fulfillment_id = 'F4'`)).outbox_id === null, 'an email key already used: no second email, the box is claimed', JSON.stringify(n3))
ok((await notice(db, 'gid://shopify/Order/1', [], 'x')).status === 'empty', 'no boxes: nothing')
const racers = await Promise.all(Array.from({ length: 8 }, async (_, i) => { const c = conn('cs_migrations_upgrade'); await c.connect(); const r = await notice(c, 'gid://shopify/Order/2', ['G1', 'G2'], `order.shipment:G1-${i}`); await c.end(); return r.status }))
ok(racers.filter((r) => r === 'queued').length === 1 && racers.filter((r) => r === 'taken').length === 7 && (await one(`select count(*)::int n from outbox where dedupe_key like 'order.shipment:G1-%'`)).n === 1, 'eight webhooks at once for the same boxes: exactly one email', racers.join(','))
ok((await one(`select count(*)::int n from pg_indexes where indexname = 'idx_shopify_orders_number'`)).n === 1, 'shopify_orders is indexed by order number')

const staffCol = await one(`select count(*)::int n from information_schema.columns where table_name = 'staff' and column_name = 'sessions_valid_from'`)
ok(staffCol.n === 1, 'staff has sessions_valid_from')

// 060: one warranty review step. Only from the statuses given; its outbox jobs and timeline line in
// the same transaction; only the review's columns; an approval's emails taken back only while none
// has gone; two reviewers at once: one step.
{
  const REG = 'a0000000-0000-4000-8000-000000000006'
  const step = async (from, patch, jobs = '[]', event = null, cancel = null, client = db) =>
    (await client.query('select warranty_review_step($1::uuid, $2::text[], $3::jsonb, $4::jsonb, $5::jsonb, $6::uuid[]) r', [REG, from, JSON.stringify(patch), jobs, event && JSON.stringify(event), cancel])).rows[0].r
  const job = (key) => JSON.stringify([{ kind: 'email', topic: 'warranty.approved', dedupe_key: key, payload: { to: 'f@example.com', subject: 'Approved', html: '' }, subject_table: 'warranty_registrations', subject_id: REG, max_attempts: 10 }])
  const wrong = await step(['approved'], { status: 'submitted' })
  ok(wrong.ok === false && wrong.reason === 'status' && wrong.status === 'submitted', '060 step: refused from a status it does not start from', JSON.stringify(wrong))
  let col = 'ok'
  try { await step(['submitted'], { email: 'x@example.com' }) } catch (e) { col = e.code }
  ok(col === '22023', '060 step: a column that is not the review\'s is refused', col)
  let marketing = 'ok'
  try { await step(['submitted'], { status: 'approved', image_type: 'RV' }) } catch (e) { marketing = e.code }
  ok(marketing === '22023', '060 step: no marketing sorting rides along with a review step (2026-12-13)', marketing)
  const approved = await step(['submitted', 'resubmitted', 'flagged'], { status: 'approved', approved_at: new Date().toISOString(), reviewed_by_name: 'Amber' }, job('w-approve-1'), { kind: 'approved', actor_name: 'Amber', detail: { emails: [] } })
  const ev = await one(`select kind, actor_name, detail from warranty_review_events where registration_id = $1 order by created_at desc limit 1`, [REG])
  ok(approved.ok && approved.row.status === 'approved' && approved.row.reviewed_by_name === 'Amber' && approved.outbox_ids.length === 1 && ev.kind === 'approved' && ev.detail.from === 'submitted' && ev.detail.outbox_ids[0] === approved.outbox_ids[0], '060 step: approved, its email queued and the timeline line written together', JSON.stringify({ approved: approved.ok, ev }))
  const undone = await step(['approved'], { status: 'submitted', approved_at: null }, '[]', { kind: 'approval_undone' }, approved.outbox_ids)
  const taken = await one(`select status from outbox where id = $1`, [approved.outbox_ids[0]])
  ok(undone.ok && undone.row.status === 'submitted' && taken.status === 'dismissed', '060 step: an approval whose email is still waiting is undone, and the email taken back', JSON.stringify({ undone: undone.ok, taken }))
  const again = await step(['submitted'], { status: 'approved' }, job('w-approve-2'), { kind: 'approved' })
  await db.query(`update outbox set status = 'sent', sent_at = now() where id = $1`, [again.outbox_ids[0]])
  const late = await step(['approved'], { status: 'submitted' }, '[]', { kind: 'approval_undone' }, again.outbox_ids)
  ok(late.ok === false && late.reason === 'sent' && (await one(`select status from warranty_registrations where id = $1`, [REG])).status === 'approved', '060 step: once the certificate email has gone, the approval stands', JSON.stringify(late))
  // A sent email the outbox has since deleted (after 30 days) counts as sent.
  await db.query(`delete from outbox where id = $1`, [again.outbox_ids[0]])
  const pruned = await step(['approved'], { status: 'submitted' }, '[]', { kind: 'approval_undone' }, again.outbox_ids)
  ok(pruned.ok === false && pruned.reason === 'sent', '060 step: an approval whose email is no longer in the outbox can\'t be undone', JSON.stringify(pruned))
  // Two reviewers at once, from Needs review: the second waits for the first's lock, then is refused.
  await db.query(`update warranty_registrations set status = 'submitted' where id = $1`, [REG])
  const r1 = conn('cs_migrations_upgrade'), r2 = conn('cs_migrations_upgrade')
  await r1.connect(); await r2.connect()
  await r1.query('begin')
  const first = await step(['submitted'], { status: 'approved' }, job('w-race-1'), { kind: 'approved' }, null, r1)
  const second = step(['submitted'], { status: 'approved' }, job('w-race-2'), { kind: 'approved' }, null, r2)
  await new Promise((res) => setTimeout(res, 200))
  await r1.query('commit')
  const secondResult = await second
  const queuedRace = await one(`select count(*)::int n from outbox where dedupe_key like 'w-race-%'`)
  ok(first.ok && secondResult.ok === false && secondResult.reason === 'status' && queuedRace.n === 1, '060 step: two reviewers approving at once queue one certificate', JSON.stringify({ second: secondResult, queued: queuedRace.n }))
  await r1.end(); await r2.end()
  // Doesn't qualify (not_approved): its reason saved with the status, nothing queued, and it can be put back.
  await db.query(`update warranty_registrations set status = 'submitted' where id = $1`, [REG])
  const outboxBefore = (await one(`select count(*)::int n from outbox`)).n
  const no = await step(['submitted', 'resubmitted', 'flagged'], { status: 'not_approved', not_approved_at: new Date().toISOString(), not_approved_reason: { note: 'Patch on one seam' } }, '[]', { kind: 'not_approved', note: 'Patch on one seam' })
  const noEv = await one(`select kind, detail from warranty_review_events where registration_id = $1 order by created_at desc limit 1`, [REG])
  ok(
    no.ok && no.row.status === 'not_approved' && no.row.not_approved_reason.note === 'Patch on one seam' && (await one(`select count(*)::int n from outbox`)).n === outboxBefore && noEv.kind === 'not_approved' && noEv.detail.from === 'submitted',
    '060 step: Doesn’t qualify saves its reason, queues no email and writes its timeline line',
    JSON.stringify({ no, noEv }),
  )
  const reopened = await step(['not_approved'], { status: 'submitted' }, '[]', { kind: 'reopened', detail: { back_to: 'submitted' } })
  ok(reopened.ok && reopened.row.status === 'submitted', '060 step: Doesn’t qualify can be put back in the queue', JSON.stringify(reopened))
  const onAnon = await (async () => { await db.query('set role anon'); try { await db.query('select warranty_review_on()'); return 'callable' } catch { return 'denied' } finally { await db.query('reset role') } })()
  ok(onAnon === 'denied' && (await one('select warranty_review_on() v')).v === true, '060: warranty_review_on() answers the service role only')
}
await db.end()

// ───────── 5. The migration runner (scripts/apply-migration.mjs) ─────────
console.log('\n5. The migration runner, on a database at 037')
db = await fresh('cs_migrations_runner')
for (const f of files.filter((f) => f < '038')) await apply(db, f)
const runnerUrl = new URL(base); runnerUrl.pathname = '/cs_migrations_runner'
const runApply = (...args) => new Promise((resolve) => {
  const child = spawn(process.execPath, [path.resolve(import.meta.dirname, 'apply-migration.mjs'), ...args], { env: { ...process.env, MIGRATE_DATABASE_URL: runnerUrl.href, PGSSLMODE: 'disable' }, cwd: path.resolve(import.meta.dirname, '..') })
  let out = ''
  child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (out += d))
  child.on('close', (code) => resolve({ code, out }))
})
const mig = (f) => path.join('supabase/migrations', f)
// 038 applied by hand before the ledger exists: --status says it is there but not recorded.
await apply(db, '038_rate_limits.sql')
let st = await runApply('--status')
ok(/PRESENT\s+038_rate_limits/.test(st.out) && /NOT YET\s+039_outbox/.test(st.out) && /apply .*045_schema_migrations\.sql first/.test(st.out), '--status before the ledger: 038 present but unrecorded, 039 not yet')
// 045 first: it records 038 from the schema.
ok((await runApply(mig('045_schema_migrations.sql'))).code === 0, '045 applied through the runner')
st = await runApply('--status')
ok(/applied\s+038_rate_limits.*recorded by 045/.test(st.out) && /applied\s+045_schema_migrations/.test(st.out), '--status after it: 038 recorded by 045')
// Two runs at once of the same file: one applies it, the other waits for the lock and then refuses.
const [r1, r2] = await Promise.all([runApply(mig('039_outbox.sql')), runApply(mig('039_outbox.sql'))])
ok([r1.code, r2.code].sort().join(',') === '0,1' && /already recorded/.test(r1.out + r2.out), 'two runs at once: one applies 039, the other is refused', `(${r1.code}, ${r2.code})`)
// A file applied straight with psql (not the runner) now records itself, in its own transaction.
await apply(db, '040_warranty_order_check.sql')
const self040 = await db.query(`select applied_by from schema_migrations where version = '040'`)
ok(self040.rows[0]?.applied_by === 'self', 'a file applied without the runner records itself once the ledger exists')
// A file that fails part way records nothing (its record is in the same transaction).
// (an error_events table of the wrong shape makes 041 stop part way)
await db.query(`create table public.error_events (x int)`)
const r041 = await runApply(mig('041_error_events.sql'))
const rec041 = await db.query(`select 1 from schema_migrations where version = '041'`)
ok(r041.code !== 0 && rec041.rowCount === 0, 'a file that fails is not recorded', `(exit ${r041.code})`)
await db.end()

console.log(failed ? `\n${failed} CHECK(S) FAILED` : '\nAll migration checks passed.')
process.exitCode = failed ? 1 : 0
