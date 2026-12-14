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
  ['quote-checkout.register.mjs', 'quote-checkout.test.mjs'],
  ['quote-checkout.register.mjs', 'staff-quote-flow.test.mjs'],
  ['quote-checkout.register.mjs', 'curtis-live-quotes.test.mjs'],
  ['contractor-team.register.mjs', 'contractor-team.test.mjs'],
  ['contractor-team.register.mjs', 'team-switches.test.mjs'],
  ['contractor-team.register.mjs', 'demo.test.mjs'],
  ['curtis-cards.register.mjs', 'curtis-cards.test.mjs'],
  ['warranty-review.register.mjs', 'warranty-review.test.mjs'],
  ['staff-admin.register.mjs', 'lead-claims.test.mjs'],
  ['staff-admin.register.mjs', 'prospects.test.mjs'],
  // onboarding-gate.test.mjs replays Get started as it was at bc78356d; it needs updating for the 2026-12-14 rework
  // (four steps, the hold) before it goes back in this list. See .claude/skills/verify-onboarding-gate-model.
  ['shipment-emails.register.mjs', 'shipment-emails.test.mjs'],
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
let totalPassed = 0
for (const suite of suites) {
  const name = path.relative(root, suite.file)
  // The spec reporter, named explicitly: without it some Node versions print TAP when the output
  // isn't a terminal (CI), and the counts below would read 0.
  const run = spawnSync(process.execPath, ['--no-warnings', '--import', suite.register, '--test', '--test-reporter=spec', suite.file], {
    cwd: suite.cwd,
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'test' },
  })
  const out = `${run.stdout}${run.stderr}`
  const count = (label) => Number(out.match(new RegExp(`^ℹ ${label} (\\d+)`, 'm'))?.[1] ?? 0)
  // A file that registers no tests is reported by Node as one passing "test" named after the file.
  const fileOnly = count('tests') === 1 && new RegExp(`^✔ (?:.*/)?${path.basename(suite.file).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(`, 'm').test(out)
  const passed = fileOnly ? 0 : count('pass')
  totalPassed += passed
  // A suite that ran no tests (a reporter that wasn't understood, a file that registered none) is a
  // failure, not a pass.
  const ok = run.status === 0 && passed > 0
  console.log(`${ok ? '✔' : '✖'} ${name}  (${passed} passed, ${count('fail')} failed${passed ? '' : ', no tests ran'})`)
  if (!ok) {
    failed++
    console.log(out.split('\n').map((l) => `    ${l}`).join('\n'))
  }
}
console.log(`\n${suites.length - failed}/${suites.length} suites passed, ${totalPassed} tests.`)
process.exitCode = failed || !suites.length || !totalPassed ? 1 : 0
