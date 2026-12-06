// JavaScript copies of the database guards added in the fix of 2026-12-05, for replays that run on
// ../fake-supabase.mjs (which has no Postgres): the triggers become db.guards (run right before a
// write, like BEFORE triggers, with nothing in between) and the functions db.functions (each runs
// whole, as the database runs a function under its locks). db-guards.sql-check.mjs runs the
// migrations' own SQL in PGlite against the same cases.
//
//   039_contractor_team_guards.sql   contractor_members_guard, claim_contractor_owner,
//                                    contractor_has_records, release_auto_company (as 040 replaces it),
//                                    contractor_record_guard
//   040_contractor_records_guards.sql contractors_keep_edited_fields, contractor_link_customer,
//                                    contractor_unlink_customer, contractor_add_customers
//   041_staff_keeps_a_developer.sql  staff_keeps_a_developer
//   042_project_media_limit.sql      media_assets_project_limit

export const RECORD_TABLES = [
  'contractor_projects', 'contractor_customers', 'contractor_opportunities', 'contractor_quotes', 'contractor_jobs',
  'contractor_lead_imports', 'quotes', 'media_assets', 'warranty_registrations', 'warranty_claims',
  'roof_facilities', 'roof_assets', 'roof_inspections', 'roof_deficiencies', 'roof_estimates', 'roof_plans', 'roof_documents',
]
// contractor_has_records looks at these (not the roof children: a roof's facility comes first).
const HAS_RECORDS = [
  'contractor_projects', 'contractor_customers', 'contractor_opportunities', 'contractor_quotes', 'contractor_jobs',
  'contractor_lead_imports', 'quotes', 'media_assets', 'warranty_registrations', 'warranty_claims', 'roof_facilities', 'roof_documents',
]

const isAuto = (c) => String(c?.import_key ?? '').startsWith('auto:')
const now = () => new Date().toISOString()
const matched = (db, table, query) => db.rows(table).filter((r) => query.filters.every((f) => f(r)))
const refuse = (query, message, code = 'P0001') => {
  query.failWith = { code, message }
}
const isTop = (role) => ['developer', 'super_admin'].includes(String(role ?? '').trim().toLowerCase())

function membersGuard(db, { op, query }) {
  if (op === 'insert' || op === 'upsert') {
    query.payload = query.payload.map((r) => (r.status === 'active' && !r.accepted_at ? { ...r, accepted_at: now() } : r))
    return
  }
  if (op !== 'update' && op !== 'delete') return
  const hit = matched(db, 'contractor_members', query)
  // A row trigger sees the rows the same statement changed before it: count against those.
  const after = new Map()
  const current = (m) => (after.has(m) ? after.get(m) : m)
  for (const OLD of hit) {
    const c = db.rows('contractors').find((x) => x.id === OLD.contractor_id)
    const NEW = op === 'update' ? { ...OLD, ...query.payload } : null
    after.set(OLD, NEW)
    if (!c) continue // the contractor is being deleted
    if (NEW && NEW.status === 'active' && !NEW.accepted_at) OLD.accepted_at = now()
    const leaves = op === 'delete' || NEW.role !== 'owner' || NEW.status !== 'active' || NEW.contractor_id !== OLD.contractor_id
    if (OLD.role !== 'owner' || OLD.status !== 'active' || isAuto(c) || !leaves) continue
    if (op === 'delete' && !db.rows('pro_users').some((u) => u.id === OLD.pro_user_id)) continue
    const others = db.rows('contractor_members').map(current).filter((m) => m && m.contractor_id === OLD.contractor_id && m.role === 'owner' && m.status === 'active' && m.pro_user_id !== OLD.pro_user_id)
    if (!others.length) return refuse(query, 'last_active_owner')
  }
}

function recordGuard(db, { table, op, query }) {
  const rows = op === 'insert' || op === 'upsert' ? query.payload : 'contractor_id' in (query.payload ?? {}) ? [query.payload] : []
  for (const r of rows) {
    if (!r.contractor_id) continue
    const c = db.rows('contractors').find((x) => x.id === r.contractor_id)
    // No such contractor: the foreign key refuses it.
    if (!c) return refuse(query, `insert or update on table "${table}" violates foreign key constraint`, '23503')
    if (isAuto(c) && !db.rows('contractor_members').some((m) => m.contractor_id === c.id && m.status !== 'disabled')) return refuse(query, 'company_moved')
  }
}

function editedGuard(db, { op, query }) {
  if (op !== 'update' || !('edited_fields' in query.payload)) return
  const [OLD] = matched(db, 'contractors', query)
  if (!OLD) return
  query.payload = { ...query.payload, edited_fields: [...new Set([...(OLD.edited_fields ?? []), ...(query.payload.edited_fields ?? [])])].sort() }
}

function staffGuard(db, { op, query }) {
  if (op !== 'update' && op !== 'delete') return
  const hit = matched(db, 'staff', query)
  // A row trigger sees the rows the same statement changed before it: count against those.
  const after = new Map()
  const current = (m) => (after.has(m) ? after.get(m) : m)
  for (const OLD of hit) {
    const NEW = op === 'update' ? { ...OLD, ...query.payload } : null
    const others = () => db.rows('staff').map(current).filter((x) => x && x !== current(OLD) && x.id !== OLD.id)
    after.set(OLD, NEW)
    if (!OLD.is_active) continue
    const stillTop = NEW && NEW.is_active && isTop(NEW.role)
    if (NEW && NEW.is_active && (stillTop || !isTop(OLD.role))) continue
    if (!NEW || !NEW.is_active) {
      if (!others().some((x) => x.is_active)) return refuse(query, 'last_active_staff')
    }
    if (isTop(OLD.role) && !stillTop && !others().some((x) => x.is_active && isTop(x.role))) return refuse(query, 'last_developer')
  }
}

function mediaGuard(db, { op, query }) {
  if (op !== 'insert') return
  for (const r of query.payload) {
    if (!r.project_id) continue
    const n = db.rows('media_assets').filter((m) => m.project_id === r.project_id).length + query.payload.filter((x) => x !== r && x.project_id === r.project_id).length
    if (n >= 500) return refuse(query, 'project_media_full')
  }
}

export function hasRecords(db, contractorId) {
  return HAS_RECORDS.some((t) => db.rows(t).some((r) => r.contractor_id === contractorId))
}

export function installGuards(db) {
  db.guards.push((q) => {
    if (q.table === 'contractor_members') membersGuard(db, q)
    else if (RECORD_TABLES.includes(q.table)) recordGuard(db, q)
    else if (q.table === 'contractors') editedGuard(db, q)
    else if (q.table === 'staff') staffGuard(db, q)
    if (q.table === 'media_assets' && !q.query.failWith) mediaGuard(db, q)
  })

  db.functions.claim_contractor_owner = (db, { p_user, p_contractor }) => {
    if (!db.rows('contractors').some((c) => c.id === p_contractor)) return { data: 'gone', error: null }
    if (db.rows('contractor_member_removals').some((r) => r.contractor_id === p_contractor && r.pro_user_id === p_user)) return { data: 'removed', error: null }
    const members = db.rows('contractor_members')
    if (members.some((m) => m.contractor_id === p_contractor && m.role === 'owner' && m.status === 'active')) return { data: 'has_owner', error: null }
    if (members.some((m) => m.pro_user_id === p_user)) return { data: 'on_team', error: null }
    const at = now()
    members.push({ pro_user_id: p_user, contractor_id: p_contractor, role: 'owner', status: 'active', title: null, invited_by: null, created_at: at, updated_at: at, accepted_at: at })
    return { data: 'linked', error: null }
  }

  db.functions.contractor_has_records = (db, { p_contractor }) => ({ data: hasRecords(db, p_contractor), error: null })

  db.functions.release_auto_company = (db, { p_user }) => {
    const members = db.rows('contractor_members')
    const seat = members.find((m) => m.pro_user_id === p_user)
    if (!seat) return { data: true, error: null }
    const c = db.rows('contractors').find((x) => x.id === seat.contractor_id)
    if (!c || !isAuto(c)) return { data: false, error: null }
    if (members.some((m) => m.contractor_id === c.id && m.pro_user_id !== p_user) || hasRecords(db, c.id)) return { data: false, error: null }
    members.splice(members.indexOf(seat), 1)
    // The empty automatic company goes too, its activity lines with it (ON DELETE CASCADE).
    const contractors = db.rows('contractors')
    contractors.splice(contractors.indexOf(c), 1)
    const activity = db.rows('contractor_activity')
    for (let i = activity.length - 1; i >= 0; i--) if (activity[i].contractor_id === c.id) activity.splice(i, 1)
    return { data: true, error: null }
  }

  db.functions.contractor_link_customer = (db, { p_contractor, p_customer }) => {
    const c = db.rows('contractors').find((x) => x.id === p_contractor)
    if (!c) return { data: 'gone', error: null }
    if ((c.shopify_customer_ids ?? []).includes(p_customer)) return { data: 'already', error: null }
    if (db.rows('contractors').some((x) => x.id !== p_contractor && (x.shopify_customer_ids ?? []).includes(p_customer))) return { data: 'taken', error: null }
    c.shopify_customer_ids = [...(c.shopify_customer_ids ?? []), p_customer]
    c.unlinked_customer_ids = (c.unlinked_customer_ids ?? []).filter((x) => x !== p_customer)
    return { data: 'linked', error: null }
  }

  db.functions.contractor_unlink_customer = (db, { p_contractor, p_customer }) => {
    const c = db.rows('contractors').find((x) => x.id === p_contractor)
    if (!c) return { data: null, error: null }
    c.shopify_customer_ids = (c.shopify_customer_ids ?? []).filter((x) => x !== p_customer)
    if (!(c.unlinked_customer_ids ?? []).includes(p_customer)) c.unlinked_customer_ids = [...(c.unlinked_customer_ids ?? []), p_customer]
    return { data: true, error: null }
  }

  db.functions.contractor_add_customers = (db, { p_contractor, p_ids }) => {
    const c = db.rows('contractors').find((x) => x.id === p_contractor)
    if (!c) return { data: null, error: null }
    const fresh = [...new Set(p_ids)].filter((i) => !(c.shopify_customer_ids ?? []).includes(i) && !(c.unlinked_customer_ids ?? []).includes(i))
    c.shopify_customer_ids = [...(c.shopify_customer_ids ?? []), ...fresh]
    return { data: c.shopify_customer_ids.filter((i) => p_ids.includes(i)), error: null }
  }
  return db
}
