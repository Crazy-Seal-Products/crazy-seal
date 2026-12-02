/**
 * Apply SQL migration files using DATABASE_URL from .env.local, and keep the
 * record of what has been applied (the schema_migrations table, created by
 * supabase/migrations/045_schema_migrations.sql).
 *
 *   node scripts/apply-migration.mjs --status
 *       Which files in supabase/migrations are recorded as applied and which
 *       are not. Reads only; changes nothing.
 *   node scripts/apply-migration.mjs supabase/migrations/038_rate_limits.sql [more files…]
 *       Applies each file in the order given, each in one transaction, and
 *       records it. A file already recorded is refused: migrations here are
 *       not meant to be replayed.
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
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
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

const envText = readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
const line = envText.split('\n').find((l) => l.startsWith('DATABASE_URL='))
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
  if (job.status) {
    const rows = await ledger();
    if (!rows) console.log('No schema_migrations table yet: apply supabase/migrations/045_schema_migrations.sql to start the record.\\n');
    const applied = new Map((rows || []).map((r) => [r.version, r]));
    for (const m of job.onDisk) {
      const r = applied.get(m.version);
      console.log((r ? 'applied   ' : 'NOT YET   ') + m.name + (r ? '   ' + (r.applied_at ? new Date(r.applied_at).toISOString().slice(0, 10) : 'baseline') + (r.applied_by ? ' by ' + r.applied_by : '') : ''));
    }
    const unknown = (rows || []).filter((r) => !job.onDisk.some((m) => m.version === r.version));
    for (const r of unknown) console.log('recorded but not in supabase/migrations: ' + r.name);
    await client.end();
    return;
  }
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

const install = spawnSync('npm', ['install', '--prefix', dir, 'pg@8', '--silent'], {
  stdio: 'inherit',
})
if (install.status !== 0) process.exit(install.status ?? 1)

const run = spawnSync(process.execPath, [runner], {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: url },
})
process.exit(run.status ?? 1)
