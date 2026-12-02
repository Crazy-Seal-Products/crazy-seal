# Migrations

Plain SQL files, applied by hand and in order. Each file's header says what it does, whether it is safe on the live database, and whether it can be run again.

## Applying

```bash
node scripts/apply-migration.mjs --status                                   # what is applied, what is not (reads only)
node scripts/apply-migration.mjs supabase/migrations/038_rate_limits.sql    # apply one (or several, in order)
```

`apply-migration.mjs` runs each file in one go against `DATABASE_URL` from `.env.local` (that is production), records it in `schema_migrations`, and refuses a file that is already recorded. `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f <file>` works too, but then record it yourself:

```sql
insert into schema_migrations (version, name, applied_at, applied_by) values ('047', '047_whatever', now(), 'your name');
```

## Rules

- **Never replay old files against production.** They are a record of how the schema got here. `schema_migrations` (045) says what has run.
- **New files are add-only and safe to run twice**: `IF NOT EXISTS`, `CREATE OR REPLACE`, `ON CONFLICT DO NOTHING`. Say so in the header.
- **One number, one file.** Take the next free number. Five early pairs shared a number; the second of each is now `009b`, `010b`, `011b`, `013b`, `019b`, which keeps the order they were applied in.
- **New tables**: `ENABLE ROW LEVEL SECURITY`, no policies, and `REVOKE ALL … FROM PUBLIC, anon, authenticated`. The app reads and writes with the service role. New functions: `REVOKE ALL … FROM PUBLIC, anon, authenticated` and `GRANT EXECUTE … TO service_role`.
- **Policies**: only the five that let the public read published content or a staff member read their own row exist (see 029). The `CREATE POLICY` statements that 029 drops were removed from 001 to 015 in December 2026, so re-running one of those files can no longer re-open direct table access.
- **The app has to work before and after a migration.** Deploys and migrations are separate steps, so code that needs a new table or column falls back (and logs) until it is there.

## Testing

`scripts/test-migrations.mjs` applies every file to throwaway databases on a local Postgres and checks the result: a fresh database ends in the state production is in, 038 onward re-run cleanly, a database at 037 with data takes the rest, and the functions behave under concurrent use.

```bash
npm install --no-save pg@8
MIGRATIONS_TEST_URL=postgres://postgres:postgres@localhost:5432/postgres node scripts/test-migrations.mjs
```

It refuses any host that is not local. CI runs it against a Postgres 17 service on every pull request.

## Not done yet

There is no staging database, and the Supabase CLI's own migration history is not used. Moving to `supabase db push` with a staging project would replace `apply-migration.mjs` and this ledger.
