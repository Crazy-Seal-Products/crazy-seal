/**
 * Apply SQL migration files using DATABASE_URL from .env.local, and keep the
 * record of what has been applied (the schema_migrations table, created by
 * supabase/migrations/045_schema_migrations.sql).
 *
 *   node scripts/apply-migration.mjs --status
 *       Which files in supabase/migrations are recorded as applied and which
 *       are not, and, for 038 onward, which are present in the schema but not
 *       recorded (applied before the ledger existed). Reads only.
 *   node scripts/apply-migration.mjs supabase/migrations/038_rate_limits.sql [more files…]
 *       Applies each file in the order given, each in one transaction, and
 *       records it. A file already recorded is refused: migrations here are
 *       not meant to be replayed.
 *
 * Apply 045_schema_migrations.sql first: from then on every migration file
 * (038 onward) records itself inside its own transaction, so a run that stops
 * part way leaves an accurate record. One run at a time: a run holds a
 * database advisory lock while it applies, and checks the record only once it
 * holds it, so two runs at once can't both apply the same file.
 *   node scripts/apply-migration.mjs --force <file>
 *       Applies a file even though it is recorded (they are written to be
 *       safe to re-run, but read the file's header first).
 *
 * This writes to whatever database DATABASE_URL points at. In .env.local that
 * is production: read the file you are applying first.
 *
 * Uses a throwaway install of `pg` so we don't add it to package.json.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

const args = process.argv.slice(2)
const status = args.includes('--status')
const force = args.includes('--force')
const files = args.filter((a) => !a.startsWith('--'))
if (!status && !files.length) {
  console.error('Usage: node scripts/apply-migration.mjs --status | [--force] <sql-file> [more files…]')
  process.exit(1)
}

// MIGRATE_DATABASE_URL (for a local or staging database) instead of .env.local's DATABASE_URL.
const envText = process.env.MIGRATE_DATABASE_URL ? '' : readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
const line = process.env.MIGRATE_DATABASE_URL ? `DATABASE_URL=${process.env.MIGRATE_DATABASE_URL}` : envText.split('\n').find((l) => l.startsWith('DATABASE_URL='))
if (!line) {
  console.error('DATABASE_URL missing from .env.local')
  process.exit(1)
}
let url = line.slice('DATABASE_URL='.length).trim()
if (
  (url.startsWith('"') && url.endsWith('"')) ||
  (url.startsWith("'") && url.endsWith("'"))
) {
  url = url.slice(1, -1)
}

const migrationsDir = new URL('../supabase/migrations/', import.meta.url)
const onDisk = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()
/** '019b_shopify_copy_newest_wins.sql' -> { version: '019b', name: '019b_shopify_copy_newest_wins' } */
const parse = (file) => {
  const name = basename(file).replace(/\.sql$/, '')
  return { version: name.split('_')[0], name }
}

const job = {
  status,
  force,
  onDisk: onDisk.map((f) => parse(f)),
  files: files.map((file) => ({ file, ...parse(file), sql: readFileSync(file, 'utf8') })),
  appliedBy: process.env.USER || 'apply-migration.mjs',
}

const dir = mkdtempSync(join(tmpdir(), 'cs-pg-'))
const runner = join(dir, 'run.cjs')
writeFileSync(join(dir, 'job.json'), JSON.stringify(job))
writeFileSync(
  runner,
  `
const { Client } = require('pg');
const job = require('./job.json');
(async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false } });
  await client.connect();
  const ledger = async () => {
    const { rows } = await client.query("select to_regclass('public.schema_migrations') is not null as there");
    if (!rows[0].there) return null;
    return (await client.query('select version, name, applied_at, applied_by from public.schema_migrations order by version')).rows;
  };
  // What 038 onward create, to tell an applied-but-unrecorded file from one never applied
  // (the same checks 045 uses when it starts the record).
  const PRESENT = {
    '038': "select to_regclass('public.rate_limits') is not null as p",
    '039': "select to_regclass('public.outbox') is not null as p",
    '040': "select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'warranty_registrations' and column_name = 'order_check') as p",
    '041': "select to_regclass('public.error_events') is not null as p",
    '042': "select not has_column_privilege('anon', 'public.managed_redirects', 'notes', 'SELECT') as p",
    '043': "select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'pricing_settings' and column_name = 'rep_max_discount_pct') as p",
    '044': "select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'roof_inspections' and column_name = 'request_id') as p",
    '045': "select to_regclass('public.schema_migrations') is not null as p",
    '046': "select to_regclass('public.scheduled_jobs') is not null as p",
    '047': "select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'pro_users' and column_name = 'credential_version') as p",
    '048': "select to_regprocedure('public.pricing_change(text, text, jsonb, jsonb, jsonb)') is not null as p",
  };
  const present = async (version) => {
    if (!PRESENT[version]) return null;
    try { return (await client.query(PRESENT[version])).rows[0].p; } catch { return null; }
  };
  if (job.status) {
    const rows = await ledger();
    if (!rows) console.log('No schema_migrations table yet: apply supabase/migrations/045_schema_migrations.sql first, to start the record.\\n');
    const applied = new Map((rows || []).map((r) => [r.version, r]));
    for (const m of job.onDisk) {
      const r = applied.get(m.version);
      const found = r ? null : await present(m.version);
      console.log((r ? 'applied   ' : found ? 'PRESENT   ' : 'NOT YET   ') + m.name + (r ? '   ' + (r.applied_at ? new Date(r.applied_at).toISOString().slice(0, 10) : 'baseline') + (r.applied_by ? ' by ' + r.applied_by : '') : found ? '   in the schema, not recorded (045 records it)' : ''));
    }
    const unknown = (rows || []).filter((r) => !job.onDisk.some((m) => m.version === r.version));
    for (const r of unknown) console.log('recorded but not in supabase/migrations: ' + r.name);
    await client.end();
    return;
  }
  // One run at a time, for as long as this session lasts; the record is read only once it is held.
  await client.query("select pg_advisory_lock(hashtext('crazy-seal:apply-migration'))");
  for (const m of job.files) {
    const rows = await ledger();
    if (rows && rows.some((r) => r.version === m.version) && !job.force) {
      throw new Error(m.name + ' is already recorded as applied. Migrations are not replayed; pass --force if you have read the file and mean to.');
    }
    await client.query(m.sql);
    if (await ledger()) {
      await client.query(
        'insert into public.schema_migrations (version, name, applied_at, applied_by) values ($1, $2, now(), $3) on conflict (version) do update set applied_at = now(), applied_by = excluded.applied_by',
        [m.version, m.name, job.appliedBy],
      );
    }
    console.log('Applied ' + m.name);
  }
  await client.end();
})().catch((err) => { console.error(err.message); process.exit(1); });
`,
)

// The repo's own pg when it is installed (npm install --no-save pg@8, as CI does), else a throwaway one.
const repoModules = fileURLToPath(new URL('../node_modules/', import.meta.url))
const havePg = existsSync(join(repoModules, 'pg', 'package.json'))
if (!havePg) {
  const install = spawnSync('npm', ['install', '--prefix', dir, 'pg@8', '--silent'], {
    stdio: 'inherit',
  })
  if (install.status !== 0) process.exit(install.status ?? 1)
}

const run = spawnSync(process.execPath, [runner], {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: url, ...(havePg ? { NODE_PATH: repoModules } : {}) },
})
process.exit(run.status ?? 1)
