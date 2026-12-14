// The Shopify sync's own script (scripts/sync-shopify-contractors.mjs) loads src/lib/contractors/
// shopify-sync.ts with plain Node and a loader that only adds ".ts" to relative imports, so nothing
// that file imports may use the app's '@/' paths. On 2026-12-14 the View as demo work imported
// '@/lib/contractor/demo' there, and the script stopped at ERR_MODULE_NOT_FOUND before doing anything.
//
// Run with no database settings at all: the script must get past its imports and stop at the
// database client, which refuses an empty address before anything is sent anywhere.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '../..')

test('the sync script loads the sync with plain Node (no @/ imports in its module graph)', () => {
  const run = spawnSync(process.execPath, ['--no-warnings', 'scripts/sync-shopify-contractors.mjs', '--dry-run'], {
    cwd: root,
    encoding: 'utf8',
    // No Supabase address or key: the client is refused before any request.
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' },
    timeout: 60_000,
  })
  const out = `${run.stdout}${run.stderr}`
  assert.doesNotMatch(out, /ERR_MODULE_NOT_FOUND|Cannot find package/, out)
  assert.match(out, /supabaseUrl is required/, 'it got as far as the database client')
  assert.notEqual(run.status, 0)
})
