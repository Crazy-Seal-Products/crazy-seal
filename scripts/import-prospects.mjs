#!/usr/bin/env node
/**
 * Loads a prospect list (Admin > Marketing > Prospects) into the prospects and
 * prospect_contacts tables (supabase/migrations/069_prospects.sql).
 *
 * The list is the roofing-contacts spreadsheet saved as CSV (Excel: File > Save As > CSV UTF-8),
 * one row per contact, with the columns it came with: maps_url, title, category, services,
 * primary_service, home_trade, address, phoneNumber, website, root_domain, rating, ratingCount,
 * latitude, longitude, employee_count, Source, Full name, Position, level, Email, Email type,
 * email_category, LinkedIn URL, LinkedIn match.
 *
 *   node scripts/import-prospects.mjs <list.csv> --dry
 *       Reads and cleans the list and prints what it would load (companies, contacts, states,
 *       fit tiers and a sample of the Strong ones). Touches no database.
 *   node scripts/import-prospects.mjs <list.csv> [--batch "Roofing contacts 2026-12"]
 *       Loads it into the database in DATABASE_URL (.env.local: production), or
 *       MIGRATE_DATABASE_URL for a local one (PGSSLMODE=disable for no SSL).
 *
 * Safe to run again with the same or a newer list: a company is matched on its Google Maps place
 * id and a contact on its email (else LinkedIn profile, else name and title). The list's facts and
 * the fit guess are refreshed; what staff did (stage, research, do not contact, a corrected
 * employee count or LinkedIn page) is never touched, nor when the company was first loaded. Nothing
 * is deleted.
 *
 * Needs `pg`, which isn't one of the app's dependencies: `npm install --no-save pg@8` first.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parse } from 'csv-parse/sync'
import {
  clean,
  cleanDomain,
  cleanLinkedin,
  cleanWebsite,
  compareContacts,
  contactKey,
  emailKind,
  formatPhone,
  FREE_MAIL,
  isDecisionMaker,
  linkedinMatch,
  parseAddress,
  parseLevel,
  stateFromPhone,
} from '../src/lib/prospects/parse.ts'
import { scoreFit } from '../src/lib/prospects/fit.ts'

const args = process.argv.slice(2)
const file = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--batch')
const dry = args.includes('--dry')
const batchName = args.includes('--batch') ? args[args.indexOf('--batch') + 1] : null
if (!file) {
  console.error('Usage: node scripts/import-prospects.mjs <list.csv> [--dry] [--batch "name"]')
  process.exit(1)
}

// ─── Read and clean ───────────────────────────────────────────────────────────────────────────

const started = Date.now()
const rows = parse(readFileSync(file), { columns: true, bom: true, skip_empty_lines: true, relax_column_count: true })
const get = (r, ...names) => {
  for (const n of names) if (r[n] != null && String(r[n]).trim() !== '') return String(r[n])
  return ''
}

/** The place id from "https://www.google.com/maps?cid=9021159029012309094". */
function placeId(r) {
  const url = get(r, 'maps_url')
  const m = /[?&]cid=(\d{1,24})/.exec(url)
  return m ? m[1] : null
}

const toNumber = (v) => {
  const n = Number(String(v ?? '').replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

const companies = new Map()
let skippedRows = 0
for (const r of rows) {
  const id = placeId(r)
  const name = clean(get(r, 'title'))
  if (!id || !name) {
    skippedRows++
    continue
  }
  let c = companies.get(id)
  if (!c) {
    const website = cleanWebsite(get(r, 'website'))
    const addr = parseAddress(get(r, 'address'))
    const employees = toNumber(get(r, 'employee_count'))
    const lat = toNumber(get(r, 'latitude'))
    const lng = toNumber(get(r, 'longitude'))
    const rating = toNumber(get(r, 'rating'))
    c = {
      place_id: id,
      name: name.slice(0, 300),
      category: clean(get(r, 'category')) || null,
      services: clean(get(r, 'services')).split('|').map((s) => s.trim()).filter(Boolean),
      primary_service: clean(get(r, 'primary_service')) || null,
      home_trade: clean(get(r, 'home_trade')) || null,
      address: addr.address,
      city: addr.city,
      state: addr.state,
      state_guessed: false,
      zip: addr.zip,
      phone: formatPhone(get(r, 'phoneNumber')),
      website,
      domain: cleanDomain(get(r, 'root_domain'), website),
      rating: rating != null && rating >= 0 && rating <= 5 ? Math.round(rating * 10) / 10 : null,
      reviews: toNumber(get(r, 'ratingCount')) ?? null,
      // A pin far outside the US and its territories is a bad geocode: leave it off.
      latitude: lat != null && lng != null && lat > 13 && lat < 72 && lng > -180 && lng < -60 ? lat : null,
      longitude: lat != null && lng != null && lat > 13 && lat < 72 && lng > -180 && lng < -60 ? lng : null,
      employees: employees && employees > 0 ? Math.round(employees) : null,
      contacts: new Map(),
    }
    companies.set(id, c)
  }
  const fullName = clean(get(r, 'Full name')) || null
  const email = clean(get(r, 'Email')).toLowerCase() || null
  const contact = {
    full_name: fullName?.slice(0, 200) ?? null,
    position: clean(get(r, 'Position')).slice(0, 200) || null,
    level: parseLevel(get(r, 'level')),
    email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email.slice(0, 200) : null,
    email_kind: email ? emailKind(get(r, 'email_category'), get(r, 'Email type')) : null,
    linkedin_url: cleanLinkedin(get(r, 'LinkedIn URL')),
    linkedin_match: linkedinMatch(get(r, 'LinkedIn match')),
    source: clean(get(r, 'Source')).slice(0, 80) || null,
  }
  const key = contactKey(contact)
  if (key && !c.contacts.has(key)) c.contacts.set(key, { ...contact, contact_key: key })
}

// ─── States the list didn't give ─────────────────────────────────────────────────────────────
// From the map pin (the state most of the 5 nearest companies with a known state are in, within
// about 60 km), else from the phone's area code. Marked as guessed.

const CELL = 0.5
const grid = new Map()
for (const c of companies.values()) {
  if (!c.state || c.latitude == null) continue
  const k = `${Math.floor(c.latitude / CELL)}:${Math.floor(c.longitude / CELL)}`
  if (!grid.has(k)) grid.set(k, [])
  grid.get(k).push(c)
}
function stateFromPin(lat, lng) {
  const near = []
  const gy = Math.floor(lat / CELL)
  const gx = Math.floor(lng / CELL)
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++)
      for (const o of grid.get(`${gy + dy}:${gx + dx}`) ?? []) {
        const km = Math.hypot((o.latitude - lat) * 111, (o.longitude - lng) * 111 * Math.cos((lat * Math.PI) / 180))
        if (km <= 60) near.push([km, o.state])
      }
  if (!near.length) return null
  const votes = new Map()
  for (const [, s] of near.sort((a, b) => a[0] - b[0]).slice(0, 5)) votes.set(s, (votes.get(s) ?? 0) + 1)
  return [...votes.entries()].sort((a, b) => b[1] - a[1])[0][0]
}
let byPin = 0
let byPhone = 0
for (const c of companies.values()) {
  if (c.state) continue
  const guess = (c.latitude != null && stateFromPin(c.latitude, c.longitude)) || null
  if (guess) {
    c.state = guess
    c.state_guessed = true
    byPin++
    continue
  }
  const fromPhone = stateFromPhone(c.phone)
  if (fromPhone) {
    c.state = fromPhone
    c.state_guessed = true
    byPhone++
  }
}

// ─── Contacts, counts, fit ───────────────────────────────────────────────────────────────────

const records = []
for (const c of companies.values()) {
  const contacts = [...c.contacts.values()].sort(compareContacts).map((x, i) => ({ ...x, rank: i + 1 }))
  const top = contacts.find((x) => x.full_name)
  const fit = scoreFit({
    name: c.name,
    domain: c.domain,
    category: c.category,
    services: c.services,
    homeTrade: c.home_trade,
    employees: c.employees,
    positions: contacts.map((x) => x.position ?? '').filter(Boolean),
    contacts: contacts.length,
    linkedinMatched: contacts.filter((x) => x.linkedin_url && (x.linkedin_match === 'domain' || x.linkedin_match === 'exact_name')).length,
  })
  const search = [c.name, c.domain, c.city, c.state, c.zip, (c.phone ?? '').replace(/\D/g, ''), ...contacts.flatMap((x) => [x.full_name, x.email])]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    // Curly apostrophes as straight ones, so "Abe's" finds "Abe’s" (the search box does the same).
    .replace(/[’‘`´]/g, "'")
    .slice(0, 6000)
  records.push({
    company: {
      place_id: c.place_id,
      name: c.name,
      category: c.category,
      services: c.services,
      primary_service: c.primary_service,
      address: c.address,
      city: c.city,
      state: c.state,
      state_guessed: c.state_guessed,
      zip: c.zip,
      phone: c.phone,
      website: c.website,
      domain: c.domain,
      rating: c.rating,
      reviews: c.reviews,
      latitude: c.latitude,
      longitude: c.longitude,
      employees: c.employees,
      fit_score: fit.score,
      fit: fit.fit,
      fit_reasons: fit.reasons,
      contacts_count: contacts.length,
      people_count: contacts.filter((x) => x.full_name).length,
      emails_count: contacts.filter((x) => x.email).length,
      linkedin_count: contacts.filter((x) => x.linkedin_url).length,
      decision_makers: contacts.filter((x) => x.full_name && isDecisionMaker(x)).length,
      top_contact_name: top?.full_name ?? null,
      top_contact_title: top?.position ?? null,
      search,
    },
    contacts,
  })
}

const count = (pred) => records.filter(pred).length
const tiers = { strong: 0, possible: 0, unlikely: 0 }
for (const r of records) tiers[r.company.fit]++
console.log(`Read ${rows.length.toLocaleString()} rows${skippedRows ? ` (${skippedRows} without a place id or name skipped)` : ''}`)
console.log(`  ${records.length.toLocaleString()} companies, ${records.reduce((n, r) => n + r.contacts.length, 0).toLocaleString()} contacts`)
console.log(`  state: ${count((r) => r.company.state && !r.company.state_guessed).toLocaleString()} from the address, ${byPin.toLocaleString()} from the map pin, ${byPhone.toLocaleString()} from the area code, ${count((r) => !r.company.state).toLocaleString()} unknown`)
console.log(`  employees known: ${count((r) => r.company.employees != null).toLocaleString()}`)
console.log(`  fit: ${tiers.strong.toLocaleString()} strong, ${tiers.possible.toLocaleString()} possible, ${tiers.unlikely.toLocaleString()} unlikely`)

if (dry) {
  const atLeast = [70, 60, 50, 45, 40, 35, 30, 25, 20].map((s) => `${s}+: ${count((r) => r.company.fit_score >= s).toLocaleString()}`)
  console.log(`  scores ${atLeast.join(' · ')}`)
  const strong = records.filter((r) => r.company.fit === 'strong').sort((a, b) => b.company.fit_score - a.company.fit_score)
  const sample = (list, n) => list.filter((_, i) => i % Math.max(1, Math.floor(list.length / n)) === 0).slice(0, n)
  console.log('\nA sample of Strong:')
  for (const r of sample(strong, 25)) console.log(`  ${String(r.company.fit_score).padStart(3)}  ${r.company.name} (${r.company.state ?? '??'}, ${r.company.employees ?? '?'} staff) – ${r.company.fit_reasons.join(', ')}`)
  const possible = records.filter((r) => r.company.fit === 'possible')
  console.log('\nA sample of Possible:')
  for (const r of sample(possible, 12)) console.log(`  ${String(r.company.fit_score).padStart(3)}  ${r.company.name} (${r.company.state ?? '??'}, ${r.company.employees ?? '?'} staff) – ${r.company.fit_reasons.join(', ')}`)
  console.log(`\nDry run: nothing written (${((Date.now() - started) / 1000).toFixed(1)}s).`)
  process.exit(0)
}

// ─── Write ───────────────────────────────────────────────────────────────────────────────────

let pg
try {
  pg = (await import('pg')).default
} catch {
  console.error('This needs pg: run `npm install --no-save pg@8` first.')
  process.exit(1)
}
let url = process.env.MIGRATE_DATABASE_URL
if (!url) {
  const env = readFileSync(path.resolve(import.meta.dirname, '../.env.local'), 'utf8')
  url = env.split('\n').find((l) => l.startsWith('DATABASE_URL='))?.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '')
}
if (!url) {
  console.error('No DATABASE_URL in .env.local (or MIGRATE_DATABASE_URL).')
  process.exit(1)
}
const db = new pg.Client({ connectionString: url, ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false } })
await db.connect()
if (!(await db.query("select to_regclass('public.prospects') is not null as there")).rows[0].there) {
  console.error('The prospects table is missing: apply supabase/migrations/069_prospects.sql first.')
  process.exit(1)
}

// Crazy Seal contractors with the same website or (company) email domain: marked, and kept out of "Research next".
const contractorByDomain = new Map()
for (const k of (await db.query('select id, website, email from public.contractors')).rows) {
  const domains = [cleanDomain('', cleanWebsite(k.website ?? '')), String(k.email ?? '').toLowerCase().split('@')[1]]
  for (const d of domains) if (d && !FREE_MAIL.has(d) && !contractorByDomain.has(d)) contractorByDomain.set(d, k.id)
}
for (const r of records) r.company.contractor_id = (r.company.domain && contractorByDomain.get(r.company.domain)) || null

const batch = batchName || `${path.basename(file)} ${new Date().toISOString().slice(0, 10)}`
const COMPANY_COLUMNS = `place_id text, name text, category text, services text[], primary_service text, address text, city text, state text,
  state_guessed boolean, zip text, phone text, website text, domain text, rating numeric, reviews integer, latitude double precision,
  longitude double precision, employees integer, fit_score smallint, fit text, fit_reasons text[], contacts_count integer, people_count integer,
  emails_count integer, linkedin_count integer, decision_makers integer, top_contact_name text, top_contact_title text, search text, contractor_id uuid`
const names = COMPANY_COLUMNS.split(',').map((c) => c.trim().split(/\s+/)[0])
// The list's facts and the guess; never stage, research, do not contact, or what research corrected.
const refreshed = names
  .filter((n) => n !== 'place_id')
  .map((n) =>
    n === 'employees'
      ? `employees = CASE WHEN p.employees_source = 'research' THEN p.employees ELSE EXCLUDED.employees END`
      : n === 'contractor_id'
        ? `contractor_id = COALESCE(p.contractor_id, EXCLUDED.contractor_id)`
        : `${n} = EXCLUDED.${n}`,
  )
  .join(', ')

let written = 0
let contactsWritten = 0
const SIZE = 500
await db.query('BEGIN')
try {
  for (let i = 0; i < records.length; i += SIZE) {
    const chunk = records.slice(i, i + SIZE)
    const { rows: ids } = await db.query(
      `INSERT INTO public.prospects AS p (${names.join(', ')}, import_batch)
       SELECT ${names.map((n) => `x.${n}`).join(', ')}, $2 FROM jsonb_to_recordset($1::jsonb) AS x(${COMPANY_COLUMNS})
       ON CONFLICT (place_id) DO UPDATE SET ${refreshed}, import_batch = EXCLUDED.import_batch, updated_at = NOW()
       RETURNING id, place_id`,
      [JSON.stringify(chunk.map((r) => r.company)), batch],
    )
    const idOf = new Map(ids.map((r) => [r.place_id, r.id]))
    const contacts = chunk.flatMap((r) => r.contacts.map((c) => ({ ...c, prospect_id: idOf.get(r.company.place_id) })))
    for (let j = 0; j < contacts.length; j += 2000) {
      const part = contacts.slice(j, j + 2000)
      await db.query(
        `INSERT INTO public.prospect_contacts (prospect_id, contact_key, full_name, position, level, email, email_kind, linkedin_url, linkedin_match, source, rank)
         SELECT x.prospect_id, x.contact_key, x.full_name, x.position, x.level, x.email, x.email_kind, x.linkedin_url, x.linkedin_match, x.source, x.rank
         FROM jsonb_to_recordset($1::jsonb) AS x(prospect_id bigint, contact_key text, full_name text, position text, level smallint, email text,
           email_kind text, linkedin_url text, linkedin_match text, source text, rank integer)
         ON CONFLICT (prospect_id, contact_key) DO UPDATE SET full_name = EXCLUDED.full_name, position = EXCLUDED.position, level = EXCLUDED.level,
           email = EXCLUDED.email, email_kind = EXCLUDED.email_kind, linkedin_url = EXCLUDED.linkedin_url, linkedin_match = EXCLUDED.linkedin_match,
           source = EXCLUDED.source, rank = EXCLUDED.rank`,
        [JSON.stringify(part)],
      )
      contactsWritten += part.length
    }
    written += chunk.length
    if ((i / SIZE) % 20 === 0) process.stdout.write(`  ${written.toLocaleString()} companies…\r`)
  }
  await db.query('COMMIT')
} catch (e) {
  await db.query('ROLLBACK')
  console.error(`\nStopped, nothing saved: ${e.message}`)
  process.exit(1)
}
const marked = records.filter((r) => r.company.contractor_id).length
console.log(`Saved ${written.toLocaleString()} companies and ${contactsWritten.toLocaleString()} contacts as "${batch}" (${marked} already Crazy Seal contractors) in ${((Date.now() - started) / 1000).toFixed(1)}s.`)
await db.end()
