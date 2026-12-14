// Migration 058's lead functions as JavaScript copies, for the lead-claims replay
// (lead-claims.test.mjs, which runs with ./staff-admin.register.mjs). Each runs whole inside db.rpc
// (no await inside), which is what the row lock (SELECT ... FOR UPDATE) gives the real ones: two
// calls on one lead take turns. They follow supabase/migrations/058_lead_owners.sql line by line;
// scripts/test-migrations.mjs runs the SQL itself against Postgres.
import { createFakeDb } from '../fake-supabase.mjs'

/** lead_staff_ref: any login, active or not, as { id, name }. */
const staffRef = (db, id) => {
  const s = id ? db.rows('staff').find((x) => x.id === id) : null
  return s ? { id: s.id, name: (s.name ?? '').trim() || s.email } : null
}
/** lead_rep: an active Sales rep login, or null. */
const leadRep = (db, id) => {
  const s = db.rows('staff').find((x) => x.id === id && x.is_active === true && String(x.role ?? '').trim().toLowerCase() === 'sales_rep')
  return s ? { id: s.id, name: (s.name ?? '').trim() || s.email } : null
}
let clock = Date.parse('2026-12-14T15:00:00Z')
const tick = () => new Date((clock += 1000)).toISOString()
const writeEvent = (db, row) => {
  const events = db.rows('lead_events')
  const e = { id: events.length + 1, from_staff_id: null, from_name: null, to_staff_id: null, to_name: null, detail: null, ...row }
  events.push(e)
  return e.id
}
const findLead = (db, id) => db.rows('leads').find((r) => r.id === id) ?? null

export const LEAD_FUNCTIONS = {
  lead_set_owner({ p_lead, p_action, p_to, p_expect, p_actor }, db) {
    if (!['claim', 'release', 'assign'].includes(p_action)) throw new Error(`lead_set_owner: unknown action ${p_action}`)
    const lead = findLead(db, p_lead)
    if (!lead) return { ok: false, reason: 'not_found' }
    const actor = p_actor?.staff_id || null
    const owner = lead.owner_staff_id ?? null
    const cur = staffRef(db, owner)
    const now = tick()
    let kind
    let target = null
    if (p_action === 'claim') {
      if (!actor || p_to !== actor) throw new Error('lead_set_owner: a claim is for the person claiming')
      if (owner === actor) return { ok: true, kind: 'none', owner: cur, claimed_at: lead.claimed_at }
      if (owner) return { ok: false, reason: 'taken', owner: cur, claimed_at: lead.claimed_at }
      target = leadRep(db, p_to)
      if (!target) return { ok: false, reason: 'not_rep', owner: cur, claimed_at: lead.claimed_at }
      kind = 'claim'
      Object.assign(lead, { owner_staff_id: p_to, claimed_at: now, owner_notice_at: null })
    } else if (p_action === 'release') {
      if (!actor || owner !== actor) return { ok: false, reason: 'not_yours', owner: cur, claimed_at: lead.claimed_at }
      kind = 'release'
      Object.assign(lead, { owner_staff_id: null, claimed_at: null, owner_notice_at: null })
    } else {
      if (owner !== (p_expect ?? null)) return { ok: false, reason: 'changed', owner: cur, claimed_at: lead.claimed_at }
      if ((p_to ?? null) === owner) return { ok: true, kind: 'none', owner: cur, claimed_at: lead.claimed_at }
      if (!p_to) {
        kind = 'unassign'
        Object.assign(lead, { owner_staff_id: null, claimed_at: null, owner_notice_at: null })
      } else {
        target = leadRep(db, p_to)
        if (!target) return { ok: false, reason: 'not_rep', owner: cur, claimed_at: lead.claimed_at }
        kind = owner ? 'reassign' : 'assign'
        Object.assign(lead, { owner_staff_id: p_to, claimed_at: now, owner_notice_at: p_to !== actor ? now : null })
      }
    }
    const eventId = writeEvent(db, {
      lead_id: p_lead, at: now, kind, actor_email: p_actor?.email ?? null, actor_name: p_actor?.name ?? null,
      from_staff_id: owner, from_name: cur?.name ?? null, to_staff_id: target?.id ?? null, to_name: target?.name ?? null,
    })
    return { ok: true, kind, owner: target, previous: cur, claimed_at: target ? now : null, event_id: eventId }
  },

  lead_set_status({ p_lead, p_status, p_actor, p_rep = null, p_only_business = false }, db) {
    if (!['new', 'contacted', 'qualified', 'quoted', 'won', 'lost', 'closed', 'spam'].includes(p_status)) {
      throw Object.assign(new Error('new row for relation "leads" violates check constraint "leads_status_check"'), { code: '23514' })
    }
    const lead = findLead(db, p_lead)
    if (!lead || (p_only_business && lead.lead_type !== 'business')) return { ok: false, reason: 'not_found' }
    if (p_rep && lead.owner_staff_id && lead.owner_staff_id !== p_rep) return { ok: false, reason: 'not_yours', owner: staffRef(db, lead.owner_staff_id) }
    if (lead.status === p_status) return { ok: true, unchanged: true, status: p_status }
    const from = lead.status
    const now = tick()
    Object.assign(lead, { status: p_status, status_changed_at: now })
    writeEvent(db, { lead_id: p_lead, at: now, kind: 'status', actor_email: p_actor?.email ?? null, actor_name: p_actor?.name ?? null, detail: { from, to: p_status } })
    return { ok: true, status: p_status, previous: from }
  },

  lead_set_referral({ p_lead, p_contractor, p_actor, p_rep = null }, db) {
    const lead = findLead(db, p_lead)
    if (!lead) return { ok: false, reason: 'not_found' }
    if (p_rep && lead.owner_staff_id && lead.owner_staff_id !== p_rep) return { ok: false, reason: 'not_yours', owner: staffRef(db, lead.owner_staff_id) }
    if ((lead.referred_contractor_id ?? null) === (p_contractor ?? null)) return { ok: true, unchanged: true }
    const name = (id) => {
      const c = db.rows('contractors').find((x) => x.id === id)
      return c ? c.company || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email : null
    }
    if (p_contractor && !db.rows('contractors').some((x) => x.id === p_contractor)) return { ok: false, reason: 'no_contractor' }
    const now = tick()
    const from = lead.referred_contractor_id ?? null
    Object.assign(lead, { referred_contractor_id: p_contractor ?? null, referred_at: p_contractor ? now : null })
    writeEvent(db, { lead_id: p_lead, at: now, kind: 'referral', actor_email: p_actor?.email ?? null, actor_name: p_actor?.name ?? null, detail: { from, from_name: name(from), to: p_contractor ?? null, to_name: name(p_contractor) } })
    return { ok: true, to_name: name(p_contractor) }
  },

  lead_mark_called({ p_lead, p_actor, p_rep = null }, db) {
    const lead = findLead(db, p_lead)
    if (!lead) return { ok: false, reason: 'not_found' }
    if (p_rep && lead.owner_staff_id && lead.owner_staff_id !== p_rep) return { ok: false, reason: 'not_yours', owner: staffRef(db, lead.owner_staff_id) }
    const now = tick()
    lead.called_at = now
    writeEvent(db, { lead_id: p_lead, at: now, kind: 'called', actor_email: p_actor?.email ?? null, actor_name: p_actor?.name ?? null })
    return { ok: true }
  },
}

export function createLeadDb(tables) {
  const db = createFakeDb({ tables: { lead_events: [], lead_settings: [], admin_preferences: [], contractors: [], outbox: [], ...tables }, functions: { ...LEAD_FUNCTIONS } })
  // A query with { count: 'exact' } answers its count (getLeads and the sidebar badges ask for one).
  db.hooks.after.push(({ query, result }) => {
    if (!query.counting || typeof result.count === 'number') return
    result.count = Array.isArray(result.data) ? result.data.length : result.data ? 1 : 0
  })
  return db
}
