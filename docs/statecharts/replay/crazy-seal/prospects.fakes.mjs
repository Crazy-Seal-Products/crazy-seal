// Migration 069's prospect functions as JavaScript copies, for the prospects replay
// (prospects.test.mjs, which runs with ./staff-admin.register.mjs). Each runs whole inside db.rpc
// (no await inside), which is what one transaction with its row locks gives the real ones: two
// calls take turns. prospect_claim_next's FOR UPDATE SKIP LOCKED would skip a row another call
// has locked instead of waiting; taking turns gives the same answer (the second call sees the
// first one's hold). They follow supabase/migrations/069_prospects.sql line by line. "Now" is
// Date.now(), which a test moves on with node:test's mock timers (as the database's clock and the
// app's keepHold both read the time).
import { createFakeDb } from '../fake-supabase.mjs'

const RESEARCH_STAGES = ['new', 'researching', 'good_fit', 'not_fit']
const STAGES = ['new', 'researching', 'good_fit', 'reached_out', 'talking', 'won', 'not_fit']
const iso = (ms) => new Date(ms).toISOString()
const find = (db, id) => db.rows('prospects').find((r) => r.id === Number(id)) ?? null
const log = (db, row) => {
  const rows = db.rows('prospect_log')
  const entry = {
    id: rows.length + 1, checked: [], findings: {}, verdict: null, not_fit_reason: null, employees: null, linkedin_url: null, notes: null,
    proof_url: null, check_again_on: null, stage_from: null, stage_to: null, ...row,
  }
  rows.push(entry)
  return entry.id
}

/** prospect_research_stage */
export function researchStage(stage, verdict) {
  if (!RESEARCH_STAGES.includes(stage)) return stage
  if (verdict === 'good_fit') return 'good_fit'
  if (verdict === 'not_fit') return 'not_fit'
  if (verdict === 'need_info') return 'researching'
  return stage
}

export const PROSPECT_FUNCTIONS = {
  prospect_log_research({ p_prospect, p_entry, p_actor }, db) {
    const verdict = p_entry.verdict || null
    const reason = p_entry.not_fit_reason || null
    if (!['good_fit', 'need_info', 'not_fit'].includes(verdict)) return { ok: false, reason: 'verdict' }
    if (verdict === 'not_fit' && !reason) return { ok: false, reason: 'not_fit_reason' }
    const row = find(db, p_prospect)
    if (!row) return { ok: false, reason: 'not_found' }
    // A check saved after this person's page was drawn: say so rather than replace it unseen.
    if ('seen_checked_at' in p_entry) {
      const seen = p_entry.seen_checked_at ? Date.parse(p_entry.seen_checked_at) : null
      const last = row.last_checked_at ? Date.parse(row.last_checked_at) : null
      if (seen !== last) return { ok: false, reason: 'checked_since', by: row.last_checked_by, at: row.last_checked_at, verdict: row.verdict }
    }
    const now = iso(Date.now())
    const to = researchStage(row.stage, verdict)
    const moved = to !== row.stage
    const id = log(db, {
      prospect_id: row.id, kind: 'research', at: now, author_email: p_actor.email, author_name: p_actor.name ?? '', checked: p_entry.checked ?? [],
      findings: p_entry.findings ?? {}, verdict, not_fit_reason: verdict === 'not_fit' ? reason : null, employees: p_entry.employees ?? null,
      linkedin_url: p_entry.linkedin_url ?? null, notes: p_entry.notes || null, proof_url: p_entry.proof_url || null, check_again_on: p_entry.check_again_on || null,
      stage_from: moved ? row.stage : null, stage_to: moved ? to : null,
    })
    const previous = row.stage
    Object.assign(row, {
      verdict,
      findings: p_entry.findings ?? {},
      not_fit_reason: to === 'not_fit' ? (reason ?? row.not_fit_reason) : moved ? null : row.not_fit_reason,
      employees: p_entry.employees ?? row.employees,
      linkedin_url: p_entry.linkedin_url ?? row.linkedin_url,
      check_again_on: verdict === 'need_info' ? (p_entry.check_again_on || null) : null,
      last_checked_at: now,
      last_checked_by: p_actor.name || p_actor.email,
      last_checked_email: p_actor.email,
      checks_count: (row.checks_count ?? 0) + 1,
      stage: to,
      stage_at: moved ? now : row.stage_at,
      claimed_by_email: null,
      claimed_by_name: null,
      claimed_until: null,
      updated_at: now,
    })
    return { ok: true, id, stage: to, previous }
  },

  prospect_set_stage({ p_prospect, p_stage, p_reason, p_expect, p_actor }, db) {
    if (!STAGES.includes(p_stage)) return { ok: false, reason: 'stage' }
    if (p_stage === 'not_fit' && !p_reason) return { ok: false, reason: 'not_fit_reason' }
    const row = find(db, p_prospect)
    if (!row) return { ok: false, reason: 'not_found' }
    if (row.do_not_contact && ['reached_out', 'talking'].includes(p_stage)) return { ok: false, reason: 'do_not_contact' }
    if (p_expect != null && row.stage !== p_expect) return { ok: false, reason: 'moved', stage: row.stage }
    if (row.stage === p_stage) return { ok: true, unchanged: true, stage: p_stage }
    const now = iso(Date.now())
    const previous = row.stage
    Object.assign(row, { stage: p_stage, stage_at: now, not_fit_reason: p_stage === 'not_fit' ? p_reason : null, claimed_by_email: null, claimed_by_name: null, claimed_until: null, updated_at: now })
    log(db, { prospect_id: row.id, kind: 'stage', at: now, author_email: p_actor.email, author_name: p_actor.name ?? '', not_fit_reason: p_stage === 'not_fit' ? p_reason : null, stage_from: previous, stage_to: p_stage })
    return { ok: true, stage: p_stage, previous }
  },

  prospect_set_do_not_contact({ p_prospect, p_on, p_actor }, db) {
    const row = find(db, p_prospect)
    if (!row) return { ok: false, reason: 'not_found' }
    if (row.do_not_contact === p_on) return { ok: true, unchanged: true }
    const now = iso(Date.now())
    Object.assign(row, { do_not_contact: p_on, claimed_by_email: null, claimed_by_name: null, claimed_until: null, updated_at: now })
    log(db, { prospect_id: row.id, kind: 'note', at: now, author_email: p_actor.email, author_name: p_actor.name ?? '', notes: p_on ? 'Marked do not contact.' : 'Do not contact turned off.' })
    return { ok: true }
  },

  prospect_claim_next({ p_actor, p_filters = {}, p_skip = [] }, db) {
    const now = Date.now()
    const email = p_actor.email
    const f = p_filters ?? {}
    const pick = db
      .rows('prospects')
      .filter(
        (r) =>
          r.stage === 'new' &&
          !r.do_not_contact &&
          r.contractor_id == null &&
          (r.claimed_until == null || Date.parse(r.claimed_until) < now || r.claimed_by_email === email) &&
          (!f.state || r.state === f.state) &&
          (!f.fit || r.fit === f.fit) &&
          (!f.size || (r.employees ?? -1) >= Number(f.size)) &&
          (!f.people || r.decision_makers > 0) &&
          !(p_skip ?? []).includes(r.id),
      )
      .sort((a, b) => b.fit_score - a.fit_score || a.id - b.id)[0]
    if (!pick) return null
    // One company held per person at a time: let go of any other this person was holding.
    for (const r of db.rows('prospects')) if (r.claimed_by_email === email && r.id !== pick.id && r.stage === 'new') Object.assign(r, { claimed_by_email: null, claimed_by_name: null, claimed_until: null })
    Object.assign(pick, { claimed_by_email: email, claimed_by_name: p_actor.name ?? '', claimed_until: iso(now + 20 * 60_000) })
    return pick.id
  },
}

/** A prospects table row with the defaults 069 gives a new one. */
export const prospect = (id, name, fitScore, extra = {}) => ({
  id, place_id: String(9_000_000 + id), name, category: 'Roofing contractor', services: [], primary_service: null, address: null, city: 'Phoenix', state: 'AZ',
  state_guessed: false, zip: null, phone: null, website: `https://${name.toLowerCase().replace(/\W+/g, '')}.test`, domain: `${name.toLowerCase().replace(/\W+/g, '')}.test`,
  rating: null, reviews: null, latitude: null, longitude: null, employees: 25, employees_source: 'list', linkedin_url: null, fit_score: fitScore,
  fit: fitScore >= 45 ? 'strong' : fitScore >= 20 ? 'possible' : 'unlikely', fit_reasons: [], stage: 'new', stage_at: null, not_fit_reason: null, verdict: null,
  findings: {}, check_again_on: null, last_checked_at: null, last_checked_by: null, last_checked_email: null, checks_count: 0, do_not_contact: false,
  claimed_by_email: null, claimed_by_name: null, claimed_until: null, contractor_id: null, contacts_count: 0, people_count: 0, emails_count: 0, linkedin_count: 0,
  decision_makers: 1, top_contact_name: null, top_contact_title: null, search: name.toLowerCase(), import_batch: 'replay', imported_at: '2026-12-14T07:57:00Z',
  updated_at: '2026-12-14T07:57:00Z', ...extra,
})

export function createProspectDb(rows) {
  const db = createFakeDb({ tables: { prospects: rows, prospect_contacts: [], prospect_log: [] }, functions: { ...PROSPECT_FUNCTIONS } })
  db.hooks.after.push(({ query, result }) => {
    if (!query.counting || typeof result.count === 'number') return
    result.count = Array.isArray(result.data) ? result.data.length : result.data ? 1 : 0
  })
  return db
}
