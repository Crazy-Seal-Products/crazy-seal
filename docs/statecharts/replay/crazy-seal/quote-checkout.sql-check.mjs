// Checks link_quote_order's own SQL (supabase/migrations/049_quote_order_fixes.sql, which replaces
// 033_quotes.sql's) in PGlite (Postgres compiled
// to WebAssembly) against its JavaScript copy in quote-checkout.fakes.mjs, which the replay uses:
// for each case both get the same rows, and must leave the quote and its history the same.
// PGlite isn't one of the app's packages: install it anywhere outside the repo and point PGLITE_DIR at it.
//   npm install --prefix <dir> @electric-sql/pglite
//   PGLITE_DIR=<dir> node --test quote-checkout.sql-check.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { linkQuoteOrder } from './quote-checkout.fakes.mjs'

const migration = fs.readFileSync(path.resolve(import.meta.dirname, '../../../../supabase/migrations/049_quote_order_fixes.sql'), 'utf8')
// The function, its grants and the trigger, as written in the migration.
const triggerSql = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION link_quote_order()'), migration.indexOf('COMMIT;'))

let PGlite = null
try {
  const require = createRequire(path.join(path.resolve(process.env.PGLITE_DIR ?? process.cwd()), 'noop.js'))
  ;({ PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href))
} catch {
  console.log('skipped: set PGLITE_DIR to a folder with @electric-sql/pglite installed')
}
const run = PGlite ? test : test.skip

// The columns of 033's quotes and 015's shopify_orders (with 043's) the trigger reads or writes.
const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE TABLE contractor_projects (id UUID PRIMARY KEY, stage TEXT NOT NULL, updated_at TIMESTAMPTZ);
  CREATE TABLE quotes (
    id UUID PRIMARY KEY, number TEXT NOT NULL, project_id UUID, status TEXT NOT NULL,
    shopify_order_id TEXT, ordered_at TIMESTAMPTZ, lost_reason TEXT, expires_at TIMESTAMPTZ, handoff TEXT,
    shopify_draft_order_id TEXT, invoice_url TEXT, draft_revision INTEGER,
    revision INTEGER NOT NULL DEFAULT 1, total NUMERIC(14,2), shipping_total NUMERIC(14,2), lines JSONB NOT NULL DEFAULT '[]',
    CONSTRAINT quotes_handoff_check CHECK (handoff IS NULL OR handoff IN ('freight', 'terms', 'no_access', 'incomplete')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE UNIQUE INDEX idx_quotes_shopify_order ON quotes (shopify_order_id) WHERE shopify_order_id IS NOT NULL;
  CREATE TABLE quote_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, quote_id UUID NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    kind TEXT NOT NULL, actor TEXT, summary TEXT NOT NULL, data JSONB);
  CREATE TABLE contractor_project_orders (project_id UUID NOT NULL, shopify_order_id TEXT NOT NULL, linked_by TEXT, PRIMARY KEY (project_id, shopify_order_id));
  CREATE TABLE shopify_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(), shopify_id TEXT NOT NULL UNIQUE, name TEXT, total_price NUMERIC(14,2),
    custom_attributes JSONB NOT NULL DEFAULT '[]', shopify_created_at TIMESTAMPTZ, cancelled_at TIMESTAMPTZ, deleted_at TIMESTAMPTZ,
    test BOOLEAN, financial_status TEXT, subtotal_price NUMERIC(14,2), total_tax NUMERIC(14,2), total_shipping NUMERIC(14,2));`

const Q = '6f1c2b8e-3d4a-4e5f-8a9b-0c1d2e3f4a5b'
const P = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const attrs = [{ key: 'cs_quote', value: Q }]
const order = (id, over = {}) => ({ shopify_id: `gid://shopify/Order/${id}`, name: `#${id}`, total_price: 1264.5, custom_attributes: attrs, shopify_created_at: '2026-12-01T16:00:00Z', cancelled_at: null, deleted_at: null, test: false, financial_status: 'PAID', ...over })

// Each case: the quote before, then the writes to shopify_orders (insert, or update of an existing row).
const CASES = [
  { name: 'an order for an open quote marks it ordered and moves its project', quote: { status: 'checkout', project_id: P }, writes: [order(1)] },
  { name: 'an order for a cancelled quote marks it ordered (the status is not checked)', quote: { status: 'cancelled' }, writes: [order(1)] },
  { name: 'an order for a lost quote marks it ordered', quote: { status: 'lost' }, writes: [order(1)] },
  { name: 'an order that arrives already cancelled does not mark the quote ordered', quote: { status: 'checkout' }, writes: [order(1, { cancelled_at: '2026-12-01T16:05:00Z' })] },
  { name: 'cancelling the order later cancels the quote', quote: { status: 'checkout', project_id: P }, writes: [order(1), order(1, { cancelled_at: '2026-12-02T09:00:00Z' })] },
  { name: 'deleting the order later cancels the quote', quote: { status: 'checkout' }, writes: [order(1), order(1, { deleted_at: '2026-12-02T09:00:00Z' })] },
  { name: 'a deleted order never links', quote: { status: 'checkout' }, writes: [order(1, { deleted_at: '2026-12-01T16:01:00Z' })] },
  { name: 'a quote with an order linked by hand gets one duplicate_order line for a paid invoice, however often it is written', quote: { status: 'ordered', shopify_order_id: 'gid://shopify/Order/555' }, writes: [order(1), order(1, { name: '#1 (edited)' })] },
  { name: 'a second paid invoice is a duplicate', quote: { status: 'checkout' }, writes: [order(1), order(2)] },
  { name: 'cancelling the first of two orders moves the quote to the second', quote: { status: 'checkout', project_id: P }, writes: [order(1), order(2, { shopify_created_at: '2026-12-01T17:00:00Z' }), order(1, { cancelled_at: '2026-12-02T09:00:00Z' })] },
  { name: 'cancelling the duplicate leaves the quote on its order', quote: { status: 'checkout' }, writes: [order(1), order(2), order(2, { cancelled_at: '2026-12-02T09:00:00Z' })] },
  { name: 'an order paid after the offer ended is noted for staff', quote: { status: 'checkout', expires_at: '2026-12-01T15:30:00Z' }, writes: [order(1)] },
  { name: 'an unpaid order is noted once and linked when Shopify says it is paid', quote: { status: 'checkout' }, writes: [order(1, { financial_status: 'PENDING' }), order(1, { financial_status: 'PENDING', name: '#1 (edited)' }), order(1)] },
  { name: 'a test order never links', quote: { status: 'checkout' }, writes: [order(1, { test: true })] },
  { name: 'cancelling the order when the other one is unpaid cancels the quote', quote: { status: 'checkout' }, writes: [order(1), order(2, { financial_status: 'PENDING' }), order(1, { cancelled_at: '2026-12-02T09:00:00Z' })] },
]

async function viaSql(c) {
  const db = new PGlite()
  await db.exec(SCHEMA)
  await db.exec(triggerSql)
  await db.query(`INSERT INTO contractor_projects (id, stage) VALUES ($1, 'quoted')`, [P])
  // The constraint as 033 made it, so the migration's ALTER runs as it will in production.
  await db.exec(migration.slice(migration.indexOf('ALTER TABLE quotes DROP CONSTRAINT'), migration.indexOf('CREATE OR REPLACE FUNCTION link_quote_order()')))
  await db.query(`INSERT INTO quotes (id, number, project_id, status, shopify_order_id, expires_at, shopify_draft_order_id, invoice_url, draft_revision) VALUES ($1, 'Q-1001', $2, $3, $4, $5, 'gid://shopify/DraftOrder/1', 'https://shop/invoices/1', 1)`, [Q, c.quote.project_id ?? null, c.quote.status, c.quote.shopify_order_id ?? null, c.quote.expires_at ?? null])
  for (const w of c.writes) {
    // upsert_shopify_orders: INSERT ... ON CONFLICT (shopify_id) DO UPDATE SET ... custom_attributes, ...
    // markShopifyDeleted: UPDATE shopify_orders SET deleted_at.
    await db.query(
      `INSERT INTO shopify_orders (shopify_id, name, total_price, custom_attributes, shopify_created_at, cancelled_at, deleted_at, test, financial_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (shopify_id) DO UPDATE SET name = EXCLUDED.name, total_price = EXCLUDED.total_price,
         custom_attributes = EXCLUDED.custom_attributes, cancelled_at = EXCLUDED.cancelled_at, deleted_at = EXCLUDED.deleted_at,
         test = EXCLUDED.test, financial_status = EXCLUDED.financial_status`,
      [w.shopify_id, w.name, w.total_price, JSON.stringify(w.custom_attributes), w.shopify_created_at, w.cancelled_at, w.deleted_at, w.test, w.financial_status],
    )
  }
  const quote = (await db.query(`SELECT status, shopify_order_id, shopify_draft_order_id AS draft FROM quotes`)).rows[0]
  const events = (await db.query(`SELECT kind, data->>'shopify_order_id' AS order_id FROM quote_events ORDER BY id`)).rows
  // The specialist handoff the migration allows.
  await db.query(`UPDATE quotes SET handoff = 'specialist'`)
  const project = (await db.query(`SELECT stage FROM contractor_projects`)).rows[0].stage
  const links = (await db.query(`SELECT shopify_order_id FROM contractor_project_orders`)).rows.map((r) => r.shopify_order_id)
  await db.close()
  return { quote: { ...quote }, events: events.map((e) => ({ ...e })), project, links }
}

function viaJs(c) {
  const tables = {
    quotes: [{ id: Q, number: 'Q-1001', project_id: c.quote.project_id ?? null, status: c.quote.status, shopify_order_id: c.quote.shopify_order_id ?? null, expires_at: c.quote.expires_at ?? null, shopify_draft_order_id: 'gid://shopify/DraftOrder/1', invoice_url: 'https://shop/invoices/1', draft_revision: 1, revision: 1, lines: [] }],
    quote_events: [], contractor_project_orders: [], contractor_projects: [{ id: P, stage: 'quoted' }], shopify_orders: [],
  }
  const db = { rows: (t) => tables[t] }
  for (const w of c.writes) {
    let row = tables.shopify_orders.find((r) => r.shopify_id === w.shopify_id)
    if (row) Object.assign(row, w)
    else tables.shopify_orders.push((row = { ...w }))
    linkQuoteOrder(db, row)
  }
  const { status, shopify_order_id, shopify_draft_order_id } = tables.quotes[0]
  return {
    quote: { status, shopify_order_id, draft: shopify_draft_order_id },
    events: tables.quote_events.map((e) => ({ kind: e.kind, order_id: e.data?.shopify_order_id ?? null })),
    project: tables.contractor_projects[0].stage,
    links: tables.contractor_project_orders.map((l) => l.shopify_order_id),
  }
}

for (const c of CASES) {
  run(`link_quote_order: ${c.name}`, async () => {
    const sql = await viaSql(c)
    assert.deepEqual(viaJs(c), sql)
  })
}

run('link_quote_order: what the cases show', async () => {
  const [open, cancelled, , arrivedCancelled, laterCancelled, laterDeleted, deleted, linkedByHand, , movedToSecond, dupCancelled, late, unpaid, testOrder, unpaidOther] = await Promise.all(CASES.map(viaSql))
  assert.deepEqual(open.quote, { status: 'ordered', shopify_order_id: 'gid://shopify/Order/1', draft: 'gid://shopify/DraftOrder/1' })
  assert.equal(open.project, 'ordered')
  assert.equal(cancelled.quote.status, 'ordered')
  assert.equal(arrivedCancelled.quote.status, 'checkout')
  assert.deepEqual(laterCancelled.quote, { status: 'cancelled', shopify_order_id: null, draft: null }, 'and the paid draft is forgotten')
  assert.deepEqual(laterDeleted.quote, { status: 'cancelled', shopify_order_id: null, draft: null })
  assert.equal(deleted.quote.status, 'checkout')
  assert.deepEqual(linkedByHand.events, [{ kind: 'duplicate_order', order_id: 'gid://shopify/Order/1' }])
  assert.equal(movedToSecond.quote.shopify_order_id, 'gid://shopify/Order/2')
  assert.equal(dupCancelled.quote.shopify_order_id, 'gid://shopify/Order/1')
  assert.ok(late.events.some((e) => e.kind === 'checkout'), 'the late payment is noted')
  assert.deepEqual(unpaid.events.map((e) => e.kind), ['order_unmatched', 'ordered'], 'noted once while unpaid, then ordered')
  assert.equal(testOrder.quote.status, 'checkout')
  assert.deepEqual(unpaidOther.quote, { status: 'cancelled', shopify_order_id: null, draft: null }, 'an unpaid order doesn\'t take the cancelled one\'s place')
})
