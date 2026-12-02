// Runs every automated test in the repo with plain Node (22.18+, which runs TypeScript directly):
//   - tests/**/*.test.mjs            unit and route tests for leads, warranty, uploads, quotes, webhooks...
//   - docs/statecharts/replay/...    the statechart replays (each has its own loader)
// Nothing here touches a real database, Shopify, Gmail, Zoho or S3: every suite swaps them for fakes.
//
//   npm test                 run everything
//   npm test -- leads        only suites whose path contains "leads"
import { spawnSync } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const replay = path.join(root, 'docs/statecharts/replay/crazy-seal')

// The replays: [register file, test file]. A new replay needs a line here.
const REPLAYS = [
  ['register.mjs', 'pro-access.test.mjs'],
  ['register.mjs', 'shopify-copy.test.mjs'],
  ['register.mjs', 'pro-signup-guard.test.mjs'],
  ['register-view-as.mjs', 'view-as.test.mjs'],
  ['contractor-records.register.mjs', 'contractor-records.test.mjs'],
  ['register-quote-requests.mjs', 'quote-requests.test.mjs'],
]

function walk(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (name.endsWith('.test.mjs')) out.push(full)
  }
  return out.sort()
}

const only = process.argv.slice(2)
const wanted = (file) => !only.length || only.some((o) => file.includes(o))

const suites = [
  ...walk(path.join(root, 'tests')).map((file) => ({ cwd: path.join(root, 'tests'), register: './register.mjs', file })),
  ...REPLAYS.map(([register, file]) => ({ cwd: replay, register: `./${register}`, file: path.join(replay, file) })),
].filter((s) => wanted(path.relative(root, s.file)))

let failed = 0
for (const suite of suites) {
  const name = path.relative(root, suite.file)
  const run = spawnSync(process.execPath, ['--no-warnings', '--import', suite.register, '--test', suite.file], {
    cwd: suite.cwd,
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'test' },
  })
  const out = `${run.stdout}${run.stderr}`
  const count = (label) => Number(out.match(new RegExp(`^ℹ ${label} (\\d+)`, 'm'))?.[1] ?? 0)
  const ok = run.status === 0
  console.log(`${ok ? '✔' : '✖'} ${name}  (${count('pass')} passed, ${count('fail')} failed)`)
  if (!ok) {
    failed++
    console.log(out.split('\n').map((l) => `    ${l}`).join('\n'))
  }
}
console.log(`\n${suites.length - failed}/${suites.length} suites passed.`)
process.exitCode = failed ? 1 : 0
