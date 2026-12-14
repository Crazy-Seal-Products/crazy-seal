#!/usr/bin/env node
// Collects every "?" help note in the admin (each `help` prop: a Panel's, a Stat's, a column's,
// a page's, an InfoTip's; a tab's or view's `help` in a list; and the sidebar's page notes) into src/lib/agent/staff/help-notes.generated.ts,
// so Crazy Curtis can explain anything a "?" explains (backoffice_help). The contractor portal's notes go,
// the same way, into src/lib/agent/dealer/help-notes.generated.ts for the contractors' Curtis (portal_help).
// Run after changing notes:
//
//   node scripts/build-help-notes.mjs          write the file (npm run dev and npm run build do, first)
//   node scripts/build-help-notes.mjs --check  exit 1 if it's out of date
//   node scripts/build-help-notes.mjs --dry    count the notes, write nothing (tests/agent/help-notes.test.mjs)
//
// Text is read from the source as written: a ${…} inside a note becomes its name's value when it's a
// constant in the same file (LIVE_NAME and the like are filled in below), otherwise "…".
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const ROOT = path.resolve(import.meta.dirname, '..')

/** Where a note is: an admin page's address, or the shared part it belongs to. */
function adminWhere(file) {
  const m = file.match(/^src\/app\/portal\/admin\/(.*?)\/?(page|layout|loading)\.tsx$/)
  if (m) return `/portal/admin/${m[1] ? `${m[1].replace(/\[([^\]]+)\]/g, ':$1')}/` : ''}`
  const page = file.match(/^src\/app\/portal\/admin\/(.*)\/[^/]+\.tsx$/)
  if (page) return `/portal/admin/${page[1].replace(/\[([^\]]+)\]/g, ':$1')}/`
  return `shared: ${path.basename(file, '.tsx')}`
}

/** The portal page a view component in src/components/contractor/<folder>/ is shown on (by file, then by folder). */
const PORTAL_VIEW_PAGE = {
  RewardsView: '/portal/rewards/',
  PortfolioView: '/portal/roofs/portfolio/',
  InspectionsView: '/portal/roofs/inspections/',
  EstimatesView: '/portal/roofs/estimates/',
  PlanningView: '/portal/roofs/planning/',
  DocumentsView: '/portal/roofs/documents/',
}
const PORTAL_FOLDER_PAGE = {
  account: '/portal/account/',
  brand: '/portal/brand/',
  catalog: '/portal/catalog/',
  customers: '/portal/customers/',
  'customer-view': '/portal/customer-view/',
  dashboard: '/portal/',
  jobs: '/portal/jobs/',
  orders: '/portal/orders/',
  projects: '/portal/projects/',
  resources: '/portal/resources/',
  roofs: '/portal/roofs/',
  support: '/portal/support/',
  systems: '/portal/systems/',
  team: '/portal/team/',
  training: '/portal/training/',
  warranties: '/portal/warranties/',
}

/** Where a portal note is: a portal page's address (/portal/orders/, /portal/quotes/:id/), or the shared part. */
function portalWhere(file) {
  const m = file.match(/^src\/app\/portal\/\(app\)\/(.*?)\/?(page|layout|loading)\.tsx$/)
  if (m) return `/portal/${m[1] ? `${m[1].replace(/\[([^\]]+)\]/g, ':$1')}/` : ''}`
  const page = file.match(/^src\/app\/portal\/\(app\)\/(.*)\/[^/]+\.tsx$/)
  if (page) return `/portal/${page[1].replace(/\[([^\]]+)\]/g, ':$1')}/`
  const name = path.basename(file, '.tsx')
  const view = file.match(/^src\/components\/contractor\/([^/]+)\/[^/]+\.tsx$/)
  if (view) return PORTAL_VIEW_PAGE[name] ?? PORTAL_FOLDER_PAGE[view[1]] ?? `shared: ${name}`
  // The quote builder and a quote's page share these parts.
  if (/^src\/components\/quotes\/[^/]+\.tsx$/.test(file)) return '/portal/quotes/'
  return `shared: ${name}`
}

/** Public-site parts kept in the portal's folders: their notes aren't the portal's. */
const NOT_PORTAL = /\/(ContractorFinder|ContractorLanding|ContractorMap|QuoteForm|BuyerQuote\w*|PublicQuoteBuilder)\.tsx$/

const TARGETS = [
  {
    name: 'admin',
    out: 'src/lib/agent/staff/help-notes.generated.ts',
    dirs: ['src/app/portal/admin', 'src/components/portal/admin', 'src/components/quotes', 'src/components/curtis', 'src/components/leads', 'src/components/onboarding'],
    keep: () => true,
    where: adminWhere,
    what: 'every "?" help note in the admin',
    whereDoc: 'The admin page (/portal/admin/orders/) or the shared part ("shared: RangeControl") it\'s on.',
  },
  {
    name: 'portal',
    out: 'src/lib/agent/dealer/help-notes.generated.ts',
    dirs: ['src/app/portal/(app)', 'src/components/contractor', 'src/components/portal', 'src/components/quotes'],
    // Not the admin's own parts (src/components/portal/admin, src/components/quotes/admin), nor the public site's.
    keep: (file) => !/^src\/components\/(portal|quotes)\/admin\//.test(file) && !NOT_PORTAL.test(file),
    where: portalWhere,
    what: 'every "?" help note in the contractor portal',
    whereDoc: 'The portal page (/portal/orders/) or the shared part ("shared: QuoteFlow") it\'s on.',
  },
]
/** Constants used inside notes, from elsewhere in the code. */
const KNOWN = { LIVE_NAME: 'Curtis Live', MASCOT_NAME: 'Crazy Curtis' }

function files(dir) {
  const abs = path.join(ROOT, dir)
  let out = []
  let entries = []
  try {
    entries = readdirSync(abs)
  } catch {
    return out
  }
  for (const name of entries) {
    const p = path.join(abs, name)
    if (statSync(p).isDirectory()) out = out.concat(files(path.join(dir, name)))
    else if (name.endsWith('.tsx')) out.push(path.join(dir, name))
  }
  return out
}

const squash = (s) => s.replace(/\s+/g, ' ').trim()

function collect(file, where) {
  const text = readFileSync(path.join(ROOT, file), 'utf8')
  if (!/\bhelp\b/.test(text)) return []
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  // Constants in this file, for names used inside notes.
  const consts = new Map()
  const visitConst = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) consts.set(node.name.text, node.initializer)
    ts.forEachChild(node, visitConst)
  }
  visitConst(sf)

  const textOf = (node, depth = 0) => {
    if (!node || depth > 4) return null
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression?.(node)) return textOf(node.expression, depth)
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
    if (ts.isTemplateExpression(node)) {
      let s = node.head.text
      for (const span of node.templateSpans) s += `${textOf(span.expression, depth + 1) ?? '…'}${span.literal.text}`
      return s
    }
    if (ts.isIdentifier(node)) return KNOWN[node.text] ?? (consts.has(node.text) ? textOf(consts.get(node.text), depth + 1) : null)
    if (ts.isConditionalExpression(node)) {
      const a = textOf(node.whenTrue, depth + 1)
      const b = textOf(node.whenFalse, depth + 1)
      return a && b ? (a === b ? a : `${a} / ${b}`) : (a ?? b)
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const a = textOf(node.left, depth + 1)
      const b = textOf(node.right, depth + 1)
      return a != null || b != null ? `${a ?? '…'}${b ?? '…'}` : null
    }
    return null
  }

  /** A note: a string, or { what, points } (points: strings, maybe spread or conditional). */
  const noteOf = (node, depth = 0) => {
    if (!node || depth > 3) return null
    if (ts.isJsxExpression(node)) return noteOf(node.expression, depth)
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return noteOf(node.expression, depth)
    const plain = textOf(node)
    if (plain != null) return squash(plain)
    if (ts.isIdentifier(node) && consts.has(node.text)) return noteOf(consts.get(node.text), depth + 1)
    if (ts.isObjectLiteralExpression(node)) {
      const parts = []
      for (const p of node.properties) {
        if (!ts.isPropertyAssignment(p) || !p.name || !ts.isIdentifier(p.name)) continue
        if (p.name.text === 'what') parts.unshift(textOf(p.initializer) ?? '')
        if (p.name.text === 'points') {
          const walk = (n) => {
            if (!n) return
            if (ts.isArrayLiteralExpression(n)) n.elements.forEach(walk)
            else if (ts.isSpreadElement(n)) walk(n.expression)
            else if (ts.isConditionalExpression(n)) {
              walk(n.whenTrue)
              walk(n.whenFalse)
            } else if (ts.isParenthesizedExpression(n)) walk(n.expression)
            else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ['filter', 'map'].includes(n.expression.name.text)) walk(n.expression.expression)
            else {
              const t = textOf(n)
              if (t) parts.push(`• ${t}`)
            }
          }
          walk(p.initializer)
        }
      }
      const s = squash(parts.filter(Boolean).join(' '))
      return s || null
    }
    if (ts.isConditionalExpression(node)) {
      const a = noteOf(node.whenTrue, depth + 1)
      const b = noteOf(node.whenFalse, depth + 1)
      return a && b ? (a === b ? a : `${a} / ${b}`) : (a ?? b)
    }
    return null
  }

  /** What the note is on: the element's title, label or helpLabel, or a column's heading. */
  const labelOf = (el) => {
    const attrs = el.attributes.properties
    for (const want of ['helpLabel', 'title', 'label']) {
      const a = attrs.find((x) => ts.isJsxAttribute(x) && x.name.getText(sf) === want)
      if (a && ts.isJsxAttribute(a) && a.initializer) {
        const t = ts.isStringLiteral(a.initializer) ? a.initializer.text : ts.isJsxExpression(a.initializer) ? textOf(a.initializer.expression) : null
        if (t) return squash(t)
      }
    }
    const parent = el.parent
    if (ts.isJsxElement(parent)) {
      const t = squash(parent.children.map((c) => (ts.isJsxText(c) ? c.text : ts.isJsxExpression(c) && c.expression ? (textOf(c.expression) ?? '') : '')).join(' '))
      if (t) return t.slice(0, 80)
    }
    return el.tagName.getText(sf)
  }

  const out = []
  const visit = (node) => {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.attributes) {
      const help = node.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText(sf) === 'help')
      if (help && ts.isJsxAttribute(help) && help.initializer) {
        const note = noteOf(help.initializer)
        if (note && note.length > 12) out.push({ where: where(file), on: labelOf(node), note })
      }
    }
    if (ts.isObjectLiteralExpression(node)) {
      const get = (name) => node.properties.find((p) => ts.isPropertyAssignment(p) && p.name && ts.isIdentifier(p.name) && p.name.text === name)
      const help = get('help')
      if (file.endsWith('AdminShell.tsx')) {
        // The sidebar's own notes: each page's line under its category's "?".
        const label = get('label')
        const href = get('href')
        const note = help && textOf(help.initializer)
        const on = label && textOf(label.initializer)
        if (note && on) out.push({ where: href ? textOf(href.initializer) ?? 'shared: sidebar' : 'shared: sidebar', on: `${squash(on)} (menu)`, note: squash(note) })
      } else if (help) {
        // A tab's or a view's note, written in a list ({ id, label, title, help, … }: PageBox's views,
        // Pricing's tabs): it's on that tab.
        const named = get('title') ?? get('label')
        const id = get('id')
        const idText = id && textOf(id.initializer)
        const on = (named && textOf(named.initializer)) ?? (idText ? idText.replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase()) : null)
        const note = noteOf(help.initializer)
        if (on && note && note.length > 12) out.push({ where: where(file), on: `${squash(on)} (tab)`, note })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

function build(target) {
  const notes = []
  const seen = new Set()
  for (const file of target.dirs.flatMap(files).map((f) => f.split(path.sep).join('/')).filter(target.keep).sort()) {
    for (const n of collect(file, target.where)) {
      const key = `${n.where}|${n.on}|${n.note}`
      if (seen.has(key)) continue
      seen.add(key)
      notes.push(n)
    }
  }
  const body = `// Generated by scripts/build-help-notes.mjs from ${target.what}. Don't edit:
// change the note in its page or component, then run \`node scripts/build-help-notes.mjs\`.
// tests/agent/help-notes.test.mjs fails when this is out of date.

export interface HelpNote {
  /** ${target.whereDoc} */
  where: string
  /** What the "?" is beside: a panel, a number, a column, a field. */
  on: string
  note: string
}

export const HELP_NOTES: HelpNote[] = ${JSON.stringify(notes, null, 1)}
`
  return { notes, body, out: path.join(ROOT, target.out) }
}

const built = TARGETS.map((t) => ({ target: t, ...build(t) }))

if (process.argv.includes('--dry')) {
  // The admin's count first: tests/agent/help-notes.test.mjs reads the first number.
  console.log(built.map((b) => `${b.notes.length} ${b.target.name === 'admin' ? 'help notes' : `${b.target.name} help notes`}`).join('; '))
} else if (process.argv.includes('--check')) {
  let stale = false
  for (const b of built) {
    let current = ''
    try {
      current = readFileSync(b.out, 'utf8')
    } catch {}
    if (current !== b.body) {
      console.error(`${path.relative(ROOT, b.out)} is out of date: run node scripts/build-help-notes.mjs`)
      stale = true
    }
  }
  if (stale) process.exit(1)
  console.log(`help notes up to date (${built.map((b) => `${b.target.name} ${b.notes.length}`).join(', ')})`)
} else {
  for (const b of built) {
    writeFileSync(b.out, b.body)
    console.log(`wrote ${b.notes.length} help notes to ${path.relative(ROOT, b.out)}`)
  }
}
