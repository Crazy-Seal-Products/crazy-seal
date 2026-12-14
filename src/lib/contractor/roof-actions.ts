'use server'

import { randomUUID } from 'crypto'
import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { dayKey } from '@/lib/portal/admin/format'
import { diff, logActivity } from './activity'
import { FormError, formDate, formMoney, formOneOf, formText, formWhole, getCustomer, insertCustomer, isUuid, parseCustomerInput, resolveAssignee } from './customers'
import { portalAction, type PortalResult } from './guard'
import { mediaUrl, presignMediaPut, uploadedSize } from './media'
import { getProjectRow } from './projects'
import {
  DEFICIENCY_STATUS_LABEL,
  DEFICIENCY_STATUSES,
  DOC_MAX_BYTES,
  DOCUMENT_KINDS,
  ESTIMATE_SCENARIOS,
  ESTIMATE_STATUS_LABEL,
  ESTIMATE_STATUSES,
  INSPECTION_KINDS,
  PLAN_ACTIONS,
  PLAN_STATUS_LABEL,
  PLAN_STATUSES,
  ROOF_DECKS,
  ROOF_SLOPES,
  ROOF_SYSTEMS,
  SCENARIO_LABEL,
  PRICED_DOCUMENT_KINDS,
  SEVERITIES,
  docContentType,
  docProblem,
  fileSize,
  type DeficiencyStatus,
  type EstimateStatus,
} from './roof-shared'
import {
  RoofsNotReady,
  checkRoofError,
  childForWrite,
  documentForWrite,
  facilityForWrite,
  isContractorRegistration,
  projectQuoteOptions,
  roofForWrite,
  type DeficiencyRow,
  type DocumentRow,
  type EstimateRow,
  type FacilityRow,
  type PlanRow,
  type RoofRow,
} from './roofs'
import { can } from './roles'
import { activeTeam } from './team-data'
import { ROOF_TYPES, type TeamMember } from './types'
import type { ContractorViewer } from './viewer'
import { movedCompanyMessage } from './moved'

/**
 * Writes on the Roofs pages: buildings, roofs, inspections (with the
 * problems found), deficiencies, estimates and their status, the budget plan
 * and documents. Each one checks the role (portalAction('roofs.edit'); in
 * View as, the viewed account's role), scopes the write to the viewer's contractor and to a
 * building or roof they can see (roofs.ts: a sales rep, their own), logs a
 * plain-English activity line under 'roofs' (the roof's id, or the
 * building's) and refreshes the Roofs pages.
 *
 * Documents upload like project photos: startRoofDocumentUpload returns a
 * presigned PUT under user-uploads/roof-docs/<contractor id>/, the browser
 * sends the file to S3, and finishRoofDocumentUpload checks it's there and
 * records it. Deleting a document removes the record; the S3 object stays.
 */

const SAVE_FAILED = 'That didn’t save. Try again, or call Crazy Seal if it keeps happening.'
const NOT_READY = 'Roofs is still being set up. Try again later, or call Crazy Seal.'
const ROOF_GONE = 'That roof isn’t available any more. Reload the page.'
const BUILDING_GONE = 'That building isn’t available any more. Reload the page.'

type Fail = { ok: false; error: string }

function failed(err: unknown): Fail {
  if (err instanceof FormError) return { ok: false, error: err.message }
  if (err instanceof RoofsNotReady) return { ok: false, error: NOT_READY }
  const moved = movedCompanyMessage(err)
  if (moved) return { ok: false, error: moved }
  console.error('[contractor-roofs]', err)
  return { ok: false, error: SAVE_FAILED }
}

function me(viewer: ContractorViewer): string | null {
  return viewer.hasAccount ? viewer.proUserId : null
}

function refresh(): void {
  revalidatePath('/portal/roofs', 'layout')
}

function today(): string {
  return dayKey(new Date())
}

function now(): string {
  return new Date().toISOString()
}

function str(fd: FormData, key: string): string {
  const v = fd.get(key)
  return typeof v === 'string' ? v.trim() : ''
}

function roofName(facility: Pick<FacilityRow, 'name'>, roof: Pick<RoofRow, 'name'>): string {
  return `“${facility.name} · ${roof.name}”`
}

/**
 * Estimates and budget plans are prices, so their writes take See prices as
 * well as roofs.edit (a Team member with Customers but not See prices never
 * sees them, so can't change them either).
 */
async function pricedRoofAction(): ReturnType<typeof portalAction> {
  const g = await portalAction('roofs.edit')
  if (g.ok && !can(g.viewer, 'prices.view')) return { ok: false, error: 'You don’t have access to that. Ask your company’s owner or admin.' }
  return g
}

/** Dollars, or null when empty (unlike formMoney's 0). */
function moneyOrNull(fd: FormData, key: string, label: string): number | null {
  return str(fd, key) ? formMoney(fd, key, label) : null
}

/** Who a record is assigned to: people who see the whole company pick; others keep it (or get it, when new). */
function assignee(viewer: ContractorViewer, fd: FormData, team: TeamMember[], before?: { assigned_to: string | null } | null): string | null {
  if (!can(viewer, 'sales.view_all')) return before ? before.assigned_to : me(viewer)
  return resolveAssignee(viewer, fd, 'assigned_to', team, before ? before.assigned_to : me(viewer), before?.assigned_to)
}

/** A team member picked in the form (an inspector), or null. `current` is kept as-is. */
function teamPick(fd: FormData, key: string, team: TeamMember[], label: string, current?: string | null): string | null {
  const v = str(fd, key)
  if (!v) return null
  if (current && v === current) return v
  if (!team.some((m) => m.pro_user_id === v)) throw new FormError(`Pick a ${label.toLowerCase()} on your team.`)
  return v
}

function isUniqueViolation(error: { code?: string } | null): boolean {
  return error?.code === '23505'
}

/** The next "R-1001" / "E-1001" style number for the contractor. */
async function nextNumber(table: 'roof_assets' | 'roof_estimates', column: 'tag' | 'number', prefix: string, contractorId: string): Promise<string> {
  const { data, error } = await createAdminClient().from(table).select(column).eq('contractor_id', contractorId).limit(10000)
  checkRoofError(error, table)
  const re = new RegExp(`^${prefix}-(\\d+)$`, 'i')
  let max = 1000
  for (const row of (data ?? []) as Record<string, string>[]) {
    const m = re.exec(row[column] ?? '')
    if (m) max = Math.max(max, Number(m[1]))
  }
  return `${prefix}-${max + 1}`
}

/* ============================================================ buildings */

/**
 * The building's owner from the form: an existing customer the viewer can
 * see, a new one (customer_mode=new, added once everything else checks out),
 * or none.
 */
async function parseOwner(
  viewer: ContractorViewer,
  fd: FormData,
  place: { city: string | null; state: string | null; zip: string | null },
  assignedTo: string | null,
  current?: string | null,
): Promise<{ id: string | null; create?: () => Promise<{ id: string; name: string }> }> {
  const mode = str(fd, 'customer_mode')
  if (mode === 'new') {
    if (!can(viewer, 'customers.edit')) throw new FormError('You don’t have access to add customers. Pick an existing customer instead.')
    const input = parseCustomerInput(fd, 'customer_')
    const withTown = { ...input, type: input.type ?? 'Building owner', city: input.city ?? place.city, state: input.state ?? place.state, zip: input.zip ?? place.zip }
    return {
      id: null,
      create: async () => {
        const row = await insertCustomer(viewer, withTown, assignedTo)
        return { id: row.id, name: row.name }
      },
    }
  }
  const id = str(fd, 'customer_id')
  if (mode === 'none' || !id) return { id: null }
  if (current && id === current) return { id }
  const customer = await getCustomer(viewer, id)
  if (!customer) throw new FormError('Pick a customer from the list.')
  return { id: customer.id }
}

/** Add a building (no id) or change one (id). */
export async function saveFacility(_prev: PortalResult | null, fd: FormData): Promise<PortalResult> {
  const g = await portalAction('roofs.edit')
  if (!g.ok) return g
  const viewer = g.viewer
  let result: PortalResult
  try {
    const id = str(fd, 'id')
    const before = id ? await facilityForWrite(viewer, id) : null
    if (id && !before) throw new FormError(BUILDING_GONE)
    const team = await activeTeam(viewer.contractor.id)
    const fields = {
      name: formText(fd, 'name', 'Building name', 160, true)!,
      street: formText(fd, 'street', 'Street', 200),
      city: formText(fd, 'city', 'City', 100),
      state: formText(fd, 'state', 'State', 40),
      zip: formText(fd, 'zip', 'ZIP', 20),
      notes: formText(fd, 'notes', 'Notes', 4000),
    }
    const assignedTo = assignee(viewer, fd, team, before)
    const owner = await parseOwner(viewer, fd, fields, assignedTo, before?.customer_id)
    const customerId = owner.create ? (await owner.create()).id : owner.id
    const patch = { ...fields, customer_id: customerId, assigned_to: assignedTo }
    const db = createAdminClient()

    if (before) {
      const changes = diff(before as unknown as Record<string, unknown>, patch as Record<string, unknown>)
      if (!Object.keys(changes).length) return { ok: true, message: 'Nothing changed.', id: before.id }
      const { data, error } = await db
        .from('roof_facilities')
        .update({ ...patch, updated_at: now() })
        .eq('id', before.id)
        .eq('contractor_id', viewer.contractor.id)
        .select('id')
      checkRoofError(error, 'roof_facilities')
      if (!data?.length) throw new FormError(BUILDING_GONE)
      await logActivity(viewer, { entity: 'roofs', entityId: before.id, action: 'update', summary: `Updated building “${fields.name}”`, changes })
      result = { ok: true, message: 'Saved.', id: before.id }
    } else {
      const stamp = now()
      const { data, error } = await db
        .from('roof_facilities')
        .insert({ ...patch, contractor_id: viewer.contractor.id, created_by: me(viewer), created_at: stamp, updated_at: stamp })
        .select('id')
        .single()
      checkRoofError(error, 'roof_facilities')
      const newId = (data as { id: string }).id
      await logActivity(viewer, { entity: 'roofs', entityId: newId, action: 'create', summary: `Added building “${fields.name}”` })
      result = { ok: true, message: 'Building added.', id: newId }
    }
  } catch (err) {
    return failed(err)
  }
  refresh()
  return result
}

/* ================================================================ roofs */

/** Add a roof (no id) or change one (id). */
export async function saveRoof(_prev: PortalResult | null, fd: FormData): Promise<PortalResult> {
  const g = await portalAction('roofs.edit')
  if (!g.ok) return g
  const viewer = g.viewer
  let result: PortalResult
  try {
    const id = str(fd, 'id')
    const found = id ? await roofForWrite(viewer, id) : null
    if (id && !found) throw new FormError(ROOF_GONE)
    const before = found?.roof ?? null

    // The building: a roof can move to any building the viewer may change, or stay where it is.
    const facilityId = str(fd, 'facility_id')
    if (!facilityId) throw new FormError('Pick the building this roof is on.')
    const facility = before && facilityId === before.facility_id ? found!.facility : await facilityForWrite(viewer, facilityId)
    if (!facility) throw new FormError('Pick a building from the list.')

    const team = await activeTeam(viewer.contractor.id)
    const year = formWhole(fd, 'year_installed', 'Year installed', 2100)
    if (year !== null && year < 1900) throw new FormError('Year installed looks too early.')
    const score = formWhole(fd, 'condition_score', 'Condition score', 100)

    let projectId: string | null = str(fd, 'project_id') || null
    if (projectId && projectId !== before?.project_id) {
      if (!(await getProjectRow(viewer, projectId))) throw new FormError('Pick a project from the list.')
    }
    let warrantyId: string | null = str(fd, 'warranty_registration_id') || null
    if (warrantyId && warrantyId !== before?.warranty_registration_id) {
      if (!can(viewer, 'warranties.view') || !(await isContractorRegistration(viewer.contractor.id, warrantyId))) throw new FormError('Pick a warranty registration from the list.')
    }
    // Roles that don't see warranties keep whatever is linked.
    if (!can(viewer, 'warranties.view') && before) warrantyId = before.warranty_registration_id
    if (!fd.has('project_id') && before) projectId = before.project_id

    const typedTag = formText(fd, 'tag', 'Asset tag', 40)
    const patch = {
      facility_id: facility.id,
      name: formText(fd, 'name', 'Roof name', 160, true)!,
      roof_type: formOneOf(fd, 'roof_type', 'Roof type', ROOF_TYPES, before?.roof_type),
      system: formOneOf(fd, 'system', 'System', ROOF_SYSTEMS, before?.system),
      area_sqft: formWhole(fd, 'area_sqft', 'Roof area', 50_000_000),
      slope: formOneOf(fd, 'slope', 'Slope', ROOF_SLOPES, before?.slope),
      deck: formOneOf(fd, 'deck', 'Deck', ROOF_DECKS, before?.deck),
      year_installed: year,
      condition_score: score,
      last_inspected_on: formDate(fd, 'last_inspected_on', 'Last inspected'),
      next_inspection_on: formDate(fd, 'next_inspection_on', 'Next inspection'),
      project_id: projectId,
      warranty_registration_id: warrantyId,
      notes: formText(fd, 'notes', 'Notes', 4000),
      assigned_to: assignee(viewer, fd, team, before),
    }
    const db = createAdminClient()
    const label = roofName(facility, patch)

    if (before) {
      const full = { ...patch, tag: typedTag ?? before.tag }
      const changes = diff(before as unknown as Record<string, unknown>, full as Record<string, unknown>)
      if (!Object.keys(changes).length) return { ok: true, message: 'Nothing changed.', id: before.id }
      const { data, error } = await db
        .from('roof_assets')
        .update({ ...full, updated_at: now() })
        .eq('id', before.id)
        .eq('contractor_id', viewer.contractor.id)
        .select('id')
      if (isUniqueViolation(error)) throw new FormError(`Another roof already has the tag ${full.tag}.`)
      checkRoofError(error, 'roof_assets')
      if (!data?.length) throw new FormError(ROOF_GONE)
      await logActivity(viewer, { entity: 'roofs', entityId: before.id, action: 'update', summary: `Updated roof ${label}`, changes })
      result = { ok: true, message: 'Saved.', id: before.id }
    } else {
      let newId: string | null = null
      for (let attempt = 0; attempt < 3 && !newId; attempt++) {
        const tag = typedTag ?? (await nextNumber('roof_assets', 'tag', 'R', viewer.contractor.id))
        const stamp = now()
        const { data, error } = await db
          .from('roof_assets')
          .insert({ ...patch, tag, contractor_id: viewer.contractor.id, created_by: me(viewer), created_at: stamp, updated_at: stamp })
          .select('id')
          .single()
        if (isUniqueViolation(error)) {
          if (typedTag) throw new FormError(`Another roof already has the tag ${typedTag}.`)
          continue
        }
        checkRoofError(error, 'roof_assets')
        newId = (data as { id: string }).id
      }
      if (!newId) throw new Error('roof_assets insert: no free tag')
      await logActivity(viewer, { entity: 'roofs', entityId: newId, action: 'create', summary: `Added roof ${label}` })
      result = { ok: true, message: 'Roof added.', id: newId }
    }
  } catch (err) {
    return failed(err)
  }
  refresh()
  return result
}

/* ========================================================== inspections */

interface FoundProblem {
  title: string
  severity: (typeof SEVERITIES)[number]
  location: string | null
  est_cost: number | null
}

/** The problems found, from the form's repeated def_* fields (rows without a title are skipped). */
function parseProblems(fd: FormData): FoundProblem[] {
  const titles = fd.getAll('def_title').map((v) => (typeof v === 'string' ? v.trim() : ''))
  const severities = fd.getAll('def_severity')
  const locations = fd.getAll('def_location')
  const costs = fd.getAll('def_cost')
  const out: FoundProblem[] = []
  titles.forEach((title, i) => {
    if (!title) return
    if (title.length > 160) throw new FormError(`Problem ${i + 1}: the title is too long (160 characters at most).`)
    const severity = SEVERITIES.find((s) => s === severities[i])
    if (!severity) throw new FormError(`Problem ${i + 1}: pick a severity.`)
    const location = typeof locations[i] === 'string' ? (locations[i] as string).trim().slice(0, 200) || null : null
    const rawCost = typeof costs[i] === 'string' ? (costs[i] as string).replace(/[$,\s]/g, '') : ''
    let est_cost: number | null = null
    if (rawCost) {
      const n = Number(rawCost)
      if (!Number.isFinite(n) || n < 0 || n > 1_000_000_000) throw new FormError(`Problem ${i + 1}: the estimated cost must be an amount, 0 or more.`)
      est_cost = Math.round(n * 100) / 100
    }
    out.push({ title, severity, location, est_cost })
  })
  if (out.length > 50) throw new FormError('That’s a lot of problems for one inspection. Add 50 at most, then add the rest on the roof.')
  return out
}

/** PostgREST or Postgres saying a function isn't there (its migration hasn't been applied). */
function isMissingFunction(error: { code?: string; message?: string } | null): boolean {
  return Boolean(error && (error.code === 'PGRST202' || error.code === '42883' || /could not find the function/i.test(error.message ?? '')))
}

/**
 * The inspection as three separate writes: what recordInspection did before
 * roof_record_inspection existed, kept only for a database that doesn't have
 * 044_roof_transactions.sql yet.
 */
async function recordInspectionInSteps(
  contractorId: string,
  roof: RoofRow,
  i: { kind: string; inspectedOn: string; inspector: string | null; score: number; summary: string | null; next: string | null; actor: string | null; problems: FoundProblem[] },
): Promise<string> {
  const db = createAdminClient()
  const stamp = now()
  const { data, error } = await db
    .from('roof_inspections')
    .insert({
      contractor_id: contractorId,
      roof_asset_id: roof.id,
      kind: i.kind,
      inspected_on: i.inspectedOn,
      inspector_id: i.inspector,
      condition_score: i.score,
      summary: i.summary,
      assigned_to: i.inspector ?? i.actor,
      created_by: i.actor,
      created_at: stamp,
      updated_at: stamp,
    })
    .select('id')
    .single()
  checkRoofError(error, 'roof_inspections')
  const inspectionId = (data as { id: string }).id

  if (i.problems.length) {
    const { error: dError } = await db.from('roof_deficiencies').insert(
      i.problems.map((p) => ({ ...p, contractor_id: contractorId, roof_asset_id: roof.id, inspection_id: inspectionId, status: 'open', assigned_to: i.actor, created_by: i.actor, created_at: stamp, updated_at: stamp })),
    )
    checkRoofError(dError, 'roof_deficiencies')
  }

  const roofPatch: Partial<RoofRow> = {}
  if (!roof.last_inspected_on || i.inspectedOn >= roof.last_inspected_on) {
    roofPatch.condition_score = i.score
    roofPatch.last_inspected_on = i.inspectedOn
  }
  if (i.next) roofPatch.next_inspection_on = i.next
  else if (roof.next_inspection_on && roof.next_inspection_on <= i.inspectedOn) roofPatch.next_inspection_on = null
  if (Object.keys(roofPatch).length) {
    const { error: rError } = await db.from('roof_assets').update({ ...roofPatch, updated_at: stamp }).eq('id', roof.id).eq('contractor_id', contractorId)
    checkRoofError(rError, 'roof_assets')
  }
  return inspectionId
}

/**
 * Records an inspection of a roof, and the problems found on it. When it's
 * the roof's latest inspection, the roof's condition and last inspection date
 * follow it; the next inspection date is set when one is given.
 */
export async function recordInspection(_prev: PortalResult | null, fd: FormData): Promise<PortalResult> {
  const g = await portalAction('roofs.edit')
  if (!g.ok) return g
  const viewer = g.viewer
  let result: PortalResult
  try {
    const found = await roofForWrite(viewer, str(fd, 'roof_id'))
    if (!found) throw new FormError('Pick a roof from the list.')
    const { roof, facility } = found
    const team = await activeTeam(viewer.contractor.id)
    const kind = formOneOf(fd, 'kind', 'Inspection type', INSPECTION_KINDS)
    if (!kind) throw new FormError('Pick the type of inspection.')
    const inspectedOn = formDate(fd, 'inspected_on', 'Inspection date')
    if (!inspectedOn) throw new FormError('Inspection date is required.')
    if (inspectedOn > today()) throw new FormError('The inspection date can’t be in the future. To plan one, set the roof’s next inspection date.')
    const score = formWhole(fd, 'condition_score', 'Condition score', 100)
    if (score === null) throw new FormError('Set the condition score.')
    const next = formDate(fd, 'next_inspection_on', 'Next inspection')
    if (next && next <= inspectedOn) throw new FormError('The next inspection has to be after this one.')
    const inspector = teamPick(fd, 'inspector_id', team, 'Inspector')
    const summary = formText(fd, 'summary', 'Findings', 4000)
    // Without See prices the form has no cost boxes, and none is taken from it.
    const problems = can(viewer, 'prices.view') ? parseProblems(fd) : parseProblems(fd).map((p) => ({ ...p, est_cost: null }))

    // One transaction for the inspection, its problems and the roof's summary
    // (roof_record_inspection, 044_roof_transactions.sql): all of it is saved or none of it, the
    // roof follows its latest inspection even when two are saved at once, and the form's
    // request id makes a retry return the inspection already saved.
    const requestId = isUuid(fd.get('request_id')) ? String(fd.get('request_id')) : null
    const db = createAdminClient()
    let inspectionId: string
    const saved = await db.rpc('roof_record_inspection', {
      p_contractor: viewer.contractor.id,
      p_roof: roof.id,
      p_kind: kind,
      p_inspected_on: inspectedOn,
      p_inspector: inspector,
      p_score: score,
      p_summary: summary,
      p_next: next,
      p_actor: me(viewer),
      p_problems: problems,
      p_request_id: requestId,
    })
    const latest = !roof.last_inspected_on || inspectedOn >= roof.last_inspected_on
    if (saved.error && isMissingFunction(saved.error)) {
      // Before 044 is applied: the separate writes this used to make.
      inspectionId = await recordInspectionInSteps(viewer.contractor.id, roof, { kind, inspectedOn, inspector, score, summary, next, actor: me(viewer), problems })
    } else {
      checkRoofError(saved.error, 'roof_inspections')
      const outcome = saved.data as { inspection_id: string; repeat: boolean }
      inspectionId = outcome.inspection_id
      // The same form sent twice: it is already recorded and logged.
      if (outcome.repeat) {
        refresh()
        return { ok: true, message: 'Inspection recorded.', id: inspectionId }
      }
    }

    const problemsNote = problems.length ? `, ${problems.length} problem${problems.length === 1 ? '' : 's'} found` : ''
    await logActivity(viewer, {
      entity: 'roofs',
      entityId: roof.id,
      action: 'create',
      summary: `Recorded a ${kind.toLowerCase()} inspection of ${roofName(facility, roof)}: ${score}/100${problemsNote}`,
      changes: latest ? diff({ condition_score: roof.condition_score, last_inspected_on: roof.last_inspected_on }, { condition_score: score, last_inspected_on: inspectedOn }) : null,
    })
    result = { ok: true, message: 'Inspection recorded.', id: inspectionId }
  } catch (err) {
    return failed(err)
  }
  refresh()
  return result
}

/* ========================================================= deficiencies */

/** Log a problem on a roof (roof_id), or change one (id). */
export async function saveDeficiency(_prev: PortalResult | null, fd: FormData): Promise<PortalResult> {
  const g = await portalAction('roofs.edit')
  if (!g.ok) return g
  const viewer = g.viewer
  let result: PortalResult
  try {
    const id = str(fd, 'id')
    const existing = id ? await childForWrite<DeficiencyRow>(viewer, 'roof_deficiencies', id) : null
    if (id && !existing) throw new FormError('That problem isn’t available any more. Reload the page.')
    const found = existing ?? (await roofForWrite(viewer, str(fd, 'roof_id')))
    if (!found) throw new FormError('Pick a roof from the list.')
    const before = existing?.row ?? null
    const severity = formOneOf(fd, 'severity', 'Severity', SEVERITIES)
    if (!severity) throw new FormError('Pick a severity.')
    const fields = {
      title: formText(fd, 'title', 'What’s wrong', 160, true)!,
      location: formText(fd, 'location', 'Where', 200),
      severity,
      status: (before ? (formOneOf(fd, 'status', 'Status', DEFICIENCY_STATUSES) ?? before.status) : 'open') as DeficiencyStatus,
      // Without See prices there's no cost box: a problem keeps the cost it has.
      est_cost: can(viewer, 'prices.view') ? moneyOrNull(fd, 'est_cost', 'Estimated cost') : before?.est_cost == null ? null : Number(before.est_cost),
      notes: formText(fd, 'notes', 'Notes', 4000),
    }
    const db = createAdminClient()
    const label = roofName(found.facility, found.roof)
    if (before) {
      const changes = diff({ ...before, est_cost: before.est_cost === null ? null : Number(before.est_cost) } as unknown as Record<string, unknown>, fields)
      if (!Object.keys(changes).length) return { ok: true, message: 'Nothing changed.', id: before.id }
      if (fields.status !== before.status) await checkEstimateBacked(viewer.contractor.id, found.roof.id, before.id, fields.status)
      const { data: saved, error } = await db
        .from('roof_deficiencies')
        .update({ ...fields, updated_at: now() })
        .eq('id', before.id)
        .eq('contractor_id', viewer.contractor.id)
        .eq('status', before.status)
        .select('id')
      checkRoofError(error, 'roof_deficiencies')
      if (!saved?.length) throw new FormError('This problem changed meanwhile (an estimate may have moved it). Reload the page.')
      await logActivity(viewer, { entity: 'roofs', entityId: found.roof.id, action: 'update', summary: `Updated “${fields.title}” on ${label}`, changes })
      result = { ok: true, message: 'Saved.', id: before.id }
    } else {
      const stamp = now()
      const { data, error } = await db
        .from('roof_deficiencies')
        .insert({ ...fields, contractor_id: viewer.contractor.id, roof_asset_id: found.roof.id, assigned_to: me(viewer), created_by: me(viewer), created_at: stamp, updated_at: stamp })
        .select('id')
        .single()
      checkRoofError(error, 'roof_deficiencies')
      await logActivity(viewer, { entity: 'roofs', entityId: found.roof.id, action: 'create', summary: `Logged “${fields.title}” (${severity}) on ${label}` })
      result = { ok: true, message: 'Problem logged.', id: (data as { id: string }).id }
    }
  } catch (err) {
    return failed(err)
  }
  refresh()
  return result
}

/**
 * "In an estimate" and "Scheduled" follow the roof's estimates: a problem is in
 * an estimate while a draft or sent one covers it, and scheduled once an
 * approved one does. Set by hand, they'd say so with no estimate behind them.
 */
async function checkEstimateBacked(contractorId: string, roofId: string, deficiencyId: string, status: DeficiencyStatus): Promise<void> {
  if (status !== 'scoped' && status !== 'scheduled') return
  const covering = (await liveEstimates(contractorId, roofId)).filter((e) => e.deficiency_ids.includes(deficiencyId))
  if (status === 'scoped' && !covering.some((e) => e.status === 'draft' || e.status === 'sent')) throw new FormError('Add it to an estimate to mark it in an estimate.')
  if (status === 'scheduled' && !covering.some((e) => e.status === 'approved')) throw new FormError('It’s scheduled once an estimate that covers it is approved.')
}

/** Moves a problem to another status (fields: id, status). */
export async function setDeficiencyStatus(_prev: PortalResult | null, fd: FormData): Promise<PortalResult> {
  const g = await portalAction('roofs.edit')
  if (!g.ok) return g
  const viewer = g.viewer
  let message = ''
  try {
    const found = await childForWrite<DeficiencyRow>(viewer, 'roof_deficiencies', str(fd, 'id'))
    if (!found) throw new FormError('That problem isn’t available any more. Reload the page.')
    const status = formOneOf(fd, 'status', 'Status', DEFICIENCY_STATUSES)
    if (!status) throw new FormError('Pick a status.')
    if (status === found.row.status) return { ok: true }
    await checkEstimateBacked(viewer.contractor.id, found.roof.id, found.row.id, status)
    const { data: changed, error } = await createAdminClient()
      .from('roof_deficiencies')
      .update({ status, updated_at: now() })
      .eq('id', found.row.id)
      .eq('contractor_id', viewer.contractor.id)
      .eq('status', found.row.status)
      .select('id')
    checkRoofError(error, 'roof_deficiencies')
    if (!changed?.length) throw new FormError('This problem changed meanwhile. Reload the page.')
    message = `“${found.row.title}” on ${roofName(found.facility, found.roof)}: ${DEFICIENCY_STATUS_LABEL[status]}`
    await logActivity(viewer, { entity: 'roofs', entityId: found.roof.id, action: 'update', summary: message, changes: { status: [found.row.status, status] } })
  } catch (err) {
    return failed(err)
  }
  refresh()
  return { ok: true, message }
}

/* ============================================================ estimates */

/** Moves the covered problems from one set of statuses to another. */
async function moveDeficiencies(contractorId: string, roofId: string, ids: string[], from: DeficiencyStatus[], to: DeficiencyStatus): Promise<void> {
  const list = ids.filter(isUuid)
  if (!list.length) return
  const { error } = await createAdminClient()
    .from('roof_deficiencies')
    .update({ status: to, updated_at: now() })
    .eq('contractor_id', contractorId)
    .eq('roof_asset_id', roofId)
    .in('id', list)
    .in('status', from)
  checkRoofError(error, 'roof_deficiencies')
}

/** The roof's live estimates (not declined) other than `except`, with the problems each covers. */
async function liveEstimates(contractorId: string, roofId: string, except: string | null = null): Promise<{ id: string; number: string; status: EstimateStatus; deficiency_ids: string[] }[]> {
  let q = createAdminClient().from('roof_estimates').select('id, number, status, deficiency_ids').eq('contractor_id', contractorId).eq('roof_asset_id', roofId).neq('status', 'declined')
  if (except) q = q.neq('id', except)
  const { data, error } = await q
  checkRoofError(error, 'roof_estimates')
  return ((data ?? []) as { id: string; number: string; status: EstimateStatus; deficiency_ids: string[] | null }[]).map((e) => ({ ...e, deficiency_ids: e.deficiency_ids ?? [] }))
}

/**
 * The roof's estimates (other than `except`) that hold any of these problems now: a draft or sent
 * one holds every problem it covers; an approved one only those still scheduled (a problem that was
 * fixed, or came back and was reopened, is free for a new estimate).
 */
async function estimatesHolding(contractorId: string, roofId: string, ids: string[], except: string | null): Promise<{ number: string; held: string[] }[]> {
  if (!ids.length) return []
  const live = await liveEstimates(contractorId, roofId, except)
  const { data, error } = await createAdminClient().from('roof_deficiencies').select('id, status').eq('contractor_id', contractorId).eq('roof_asset_id', roofId).in('id', ids)
  checkRoofError(error, 'roof_deficiencies')
  const scheduled = new Set(((data ?? []) as { id: string; status: DeficiencyStatus }[]).filter((d) => d.status === 'scheduled').map((d) => d.id))
  return live
    .map((e) => ({ number: e.number, held: e.deficiency_ids.filter((d) => ids.includes(d) && (e.status !== 'approved' || scheduled.has(d))) }))
    .filter((e) => e.held.length)
}

/** Of these problems, the ones no other estimate of the roof holds (safe to put back to open). */
async function coveredNowhereElse(contractorId: string, roofId: string, ids: string[], except: string): Promise<string[]> {
  const held = new Set((await estimatesHolding(contractorId, roofId, ids, except)).flatMap((e) => e.held))
  return ids.filter((id) => !held.has(id))
}

/** The covered problems from the form: the roof's own, by id. */
async function parseCovered(fd: FormData, contractorId: string, roofId: string): Promise<string[]> {
  const ids = [...new Set(fd.getAll('deficiency_ids').filter(isUuid))].slice(0, 200)
  if (!ids.length) return []
  const { data, error } = await createAdminClient().from('roof_deficiencies').select('id').eq('contractor_id', contractorId).eq('roof_asset_id', roofId).in('id', ids)
  checkRoofError(error, 'roof_deficiencies')
  const known = new Set(((data ?? []) as { id: string }[]).map((d) => d.id))
  return ids.filter((id) => known.has(id))
}

/**
 * New estimate for a roof (roof_id), saved as a draft, or changes to one (id)
 * while it's a draft or awaiting approval. The problems it covers move to
 * "In an estimate"; ones taken off go back to open.
 */
export async function saveEstimate(_prev: PortalResult | null, fd: FormData): Promise<PortalResult> {
  const g = await pricedRoofAction()
  if (!g.ok) return g
  const viewer = g.viewer
  let result: PortalResult
  try {
    const id = str(fd, 'id')
    const existing = id ? await childForWrite<EstimateRow>(viewer, 'roof_estimates', id) : null
    if (id && !existing) throw new FormError('That estimate isn’t available any more. Reload the page.')
    const found = existing ?? (await roofForWrite(viewer, str(fd, 'roof_id')))
    if (!found) throw new FormError('Pick a roof from the list.')
    const before = existing?.row ?? null
    if (before && (before.status === 'approved' || before.status === 'declined')) {
      throw new FormError(`This estimate is ${ESTIMATE_STATUS_LABEL[before.status].toLowerCase()}. Move it back to draft to change it.`)
    }
    const team = await activeTeam(viewer.contractor.id)
    const scenario = formOneOf(fd, 'scenario', 'Scenario', ESTIMATE_SCENARIOS)
    if (!scenario) throw new FormError('Pick repair, restore or replace.')
    const budgetYear = formWhole(fd, 'budget_year', 'Budget year', 2100)
    if (budgetYear !== null && budgetYear < 2000) throw new FormError('Budget year looks wrong.')
    const covered = await parseCovered(fd, viewer.contractor.id, found.roof.id)
    // A problem is in one estimate at a time, so declining or deleting one never reopens a problem
    // another estimate still covers.
    const elsewhere = await estimatesHolding(viewer.contractor.id, found.roof.id, covered, before?.id ?? null)
    if (elsewhere.length) throw new FormError(`Some of these problems are already in estimate ${elsewhere.map((e) => e.number).join(', ')}. Take them off there first.`)
    const fields = {
      scenario,
      amount: formMoney(fd, 'amount', 'Amount'),
      budget_year: budgetYear,
      assumptions: formText(fd, 'assumptions', 'Scope & assumptions', 4000),
      deficiency_ids: covered,
      assigned_to: assignee(viewer, fd, team, before),
    }
    const db = createAdminClient()
    const label = roofName(found.facility, found.roof)

    if (before) {
      const changes = diff({ ...before, amount: Number(before.amount) } as unknown as Record<string, unknown>, fields as Record<string, unknown>)
      if (!Object.keys(changes).length) return { ok: true, message: 'Nothing changed.', id: before.id }
      // Only over the estimate as it was read: a status change or another edit made meanwhile isn't undone.
      const { data: saved, error } = await db
        .from('roof_estimates')
        .update({ ...fields, updated_at: now() })
        .eq('id', before.id)
        .eq('contractor_id', viewer.contractor.id)
        .eq('status', before.status)
        .eq('updated_at', before.updated_at)
        .select('id')
      checkRoofError(error, 'roof_estimates')
      if (!saved?.length) throw new FormError('This estimate changed while you were editing. Reload the page and try again.')
      const was = before.deficiency_ids ?? []
      await moveDeficiencies(viewer.contractor.id, found.roof.id, covered, ['open'], 'scoped')
      // Problems taken off go back to open, unless another estimate still holds them.
      await moveDeficiencies(viewer.contractor.id, found.roof.id, await coveredNowhereElse(viewer.contractor.id, found.roof.id, was.filter((d) => !covered.includes(d)), before.id), ['scoped'], 'open')
      await logActivity(viewer, { entity: 'roofs', entityId: found.roof.id, action: 'update', summary: `Updated estimate ${before.number} for ${label}`, changes })
      result = { ok: true, message: 'Saved.', id: before.id }
    } else {
      let newId: string | null = null
      let number = ''
      for (let attempt = 0; attempt < 3 && !newId; attempt++) {
        number = await nextNumber('roof_estimates', 'number', 'E', viewer.contractor.id)
        const stamp = now()
        const { data, error } = await db
          .from('roof_estimates')
          .insert({ ...fields, number, status: 'draft', contractor_id: viewer.contractor.id, roof_asset_id: found.roof.id, created_by: me(viewer), created_at: stamp, updated_at: stamp })
          .select('id')
          .single()
        if (isUniqueViolation(error)) continue
        checkRoofError(error, 'roof_estimates')
        newId = (data as { id: string }).id
      }
      if (!newId) throw new Error('roof_estimates insert: no free number')
      await moveDeficiencies(viewer.contractor.id, found.roof.id, covered, ['open'], 'scoped')
      await logActivity(viewer, {
        entity: 'roofs',
        entityId: found.roof.id,
        action: 'create',
        summary: `Drafted ${SCENARIO_LABEL[scenario].toLowerCase()} estimate ${number} for ${label}`,
      })
      result = { ok: true, message: `Estimate ${number} saved as a draft.`, id: newId }
    }
  } catch (err) {
    return failed(err)
  }
  refresh()
  return result
}

/** Where an estimate can go from each status. */
const ESTIMATE_MOVES: Record<EstimateStatus, readonly EstimateStatus[]> = {
  draft: ['sent'],
  sent: ['approved', 'declined', 'draft'],
  approved: ['sent'],
  declined: ['draft'],
}

/**
 * Moves an estimate along draft -> sent -> approved / declined (fields: id,
 * status, approval_note). Approving schedules the problems it covers;
 * declining puts them back to open; reopening undoes either.
 */
export async function setEstimateStatus(_prev: PortalResult | null, fd: FormData): Promise<PortalResult> {
  const g = await pricedRoofAction()
  if (!g.ok) return g
  const viewer = g.viewer
  let message = ''
  try {
    const found = await childForWrite<EstimateRow>(viewer, 'roof_estimates', str(fd, 'id'))
    if (!found) throw new FormError('That estimate isn’t available any more. Reload the page.')
    const est = found.row
    const status = formOneOf(fd, 'status', 'Status', ESTIMATE_STATUSES)
    if (!status) throw new FormError('Pick a status.')
    if (status === est.status) return { ok: true }
    if (!ESTIMATE_MOVES[est.status].includes(status)) {
      throw new FormError(`An estimate that’s ${ESTIMATE_STATUS_LABEL[est.status].toLowerCase()} can’t be marked ${ESTIMATE_STATUS_LABEL[status].toLowerCase()}.`)
    }
    if (status === 'draft' && est.status === 'declined') {
      // Back to draft takes its problems again: not while another estimate has taken them since.
      const elsewhere = await estimatesHolding(viewer.contractor.id, found.roof.id, est.deficiency_ids ?? [], est.id)
      if (elsewhere.length) throw new FormError(`Some of its problems are in estimate ${elsewhere.map((e) => e.number).join(', ')} now. Take them off there first.`)
    }
    const decided = status === 'approved' || status === 'declined'
    const note = decided ? formText(fd, 'approval_note', 'Note', 2000) : null
    const cid = viewer.contractor.id
    // The status and the problems the estimate covers change together, and only if the estimate
    // is still in the status this page showed (roof_set_estimate_status: 044_roof_transactions.sql,
    // and 056, where a declined estimate leaves alone the problems another estimate still holds).
    const moved = await createAdminClient().rpc('roof_set_estimate_status', { p_contractor: cid, p_estimate: est.id, p_from: est.status, p_to: status, p_note: note })
    if (moved.error && isMissingFunction(moved.error)) {
      // Before 044 is applied: the separate writes this used to make, the status only from the one
      // read here, so approving and declining at the same moment can't both land.
      const patch = { status, approved_at: decided ? now() : null, approval_note: note }
      const { data: changed, error } = await createAdminClient()
        .from('roof_estimates')
        .update({ ...patch, updated_at: now() })
        .eq('id', est.id)
        .eq('contractor_id', cid)
        .eq('status', est.status)
        .select('id')
      checkRoofError(error, 'roof_estimates')
      if (!changed?.length) throw new FormError('Someone else changed this estimate while you were working. Reload the page.')
      const covered = est.deficiency_ids ?? []
      const roofId = found.roof.id
      if (status === 'approved') await moveDeficiencies(cid, roofId, covered, ['open', 'scoped'], 'scheduled')
      if (status === 'declined') await moveDeficiencies(cid, roofId, await coveredNowhereElse(cid, roofId, covered, est.id), ['scoped'], 'open')
      if (status === 'sent' && est.status === 'approved') await moveDeficiencies(cid, roofId, covered, ['scheduled'], 'scoped')
      if (status === 'draft' && est.status === 'declined') await moveDeficiencies(cid, roofId, covered, ['open'], 'scoped')
    } else {
      checkRoofError(moved.error, 'roof_estimates')
      if (!(moved.data as { ok: boolean }).ok) throw new FormError('Someone else changed this estimate while you were working. Reload the page.')
    }

    const label = roofName(found.facility, found.roof)
    message =
      status === 'sent'
        ? est.status === 'approved'
          ? `Reopened estimate ${est.number} for ${label}`
          : `Sent estimate ${est.number} for ${label} to the customer`
        : status === 'draft'
          ? `Moved estimate ${est.number} for ${label} back to draft`
          : `Estimate ${est.number} for ${label} ${status}${note ? `: “${note}”` : ''}`
    await logActivity(viewer, { entity: 'roofs', entityId: found.roof.id, action: 'update', summary: message, changes: { status: [est.status, status] } })
  } catch (err) {
    return failed(err)
  }
  refresh()
  return { ok: true, message }
}

/** Links a materials quote on the roof's project to an estimate, or unlinks it (fields: id, quote_id). */
export async function linkEstimateQuote(_prev: PortalResult | null, fd: FormData): Promise<PortalResult> {
  const g = await pricedRoofAction()
  if (!g.ok) return g
  const viewer = g.viewer
  try {
    const found = await childForWrite<EstimateRow>(viewer, 'roof_estimates', str(fd, 'id'))
    if (!found) throw new FormError('That estimate isn’t available any more. Reload the page.')
    const quoteId = str(fd, 'quote_id') || null
    if (quoteId === found.row.quote_id) return { ok: true }
    let quoteNumber = ''
    if (quoteId) {
      if (!found.roof.project_id) throw new FormError('Link the roof to a project first: quotes are made on a project.')
      const options = await projectQuoteOptions(viewer, found.roof.project_id)
      const quote = options.find((q) => q.id === quoteId)
      if (!quote) throw new FormError('Pick a quote from the list.')
      quoteNumber = quote.number
    }
    const { error } = await createAdminClient()
      .from('roof_estimates')
      .update({ quote_id: quoteId, updated_at: now() })
      .eq('id', found.row.id)
      .eq('contractor_id', viewer.contractor.id)
    checkRoofError(error, 'roof_estimates')
    await logActivity(viewer, {
      entity: 'roofs',
      entityId: found.roof.id,
      action: 'update',
      summary: quoteId ? `Linked materials quote ${quoteNumber} to estimate ${found.row.number}` : `Unlinked the materials quote from estimate ${found.row.number}`,
    })
  } catch (err) {
    return failed(err)
  }
  refresh()
  return { ok: true, message: 'Saved.' }
}

/** Deletes a draft estimate (field: id); the problems it covered go back to open. */
export async function deleteEstimate(_prev: PortalResult | null, fd: FormData): Promise<PortalResult> {
  const g = await pricedRoofAction()
  if (!g.ok) return g
  const viewer = g.viewer
  try {
    const found = await childForWrite<EstimateRow>(viewer, 'roof_estimates', str(fd, 'id'))
    if (!found) return { ok: true }
    if (found.row.status !== 'draft') throw new FormError('Only drafts can be deleted. Mark it declined instead.')
    const { data: gone, error } = await createAdminClient().from('roof_estimates').delete().eq('id', found.row.id).eq('contractor_id', viewer.contractor.id).eq('status', 'draft').select('id')
    checkRoofError(error, 'roof_estimates')
    if (!gone?.length) throw new FormError('This estimate changed meanwhile (it may have been sent). Reload the page.')
    await moveDeficiencies(viewer.contractor.id, found.roof.id, await coveredNowhereElse(viewer.contractor.id, found.roof.id, found.row.deficiency_ids ?? [], found.row.id), ['scoped'], 'open')
    await logActivity(viewer, { entity: 'roofs', entityId: found.roof.id, action: 'delete', summary: `Deleted draft estimate ${found.row.number} for ${roofName(found.facility, found.roof)}` })
  } catch (err) {
    return failed(err)
  }
  refresh()
  return { ok: true, message: 'Deleted.' }
}

/* ================================================================ plans */

/** Adds an item to a roof's budget plan (roof_id), or changes one (id). */
export async function savePlanItem(_prev: PortalResult | null, fd: FormData): Promise<PortalResult> {
  const g = await pricedRoofAction()
  if (!g.ok) return g
  const viewer = g.viewer
  let result: PortalResult
  try {
    const id = str(fd, 'id')
    const existing = id ? await childForWrite<PlanRow>(viewer, 'roof_plans', id) : null
    if (id && !existing) throw new FormError('That plan item isn’t available any more. Reload the page.')
    const found = existing ?? (await roofForWrite(viewer, str(fd, 'roof_id')))
    if (!found) throw new FormError('Pick a roof from the list.')
    const before = existing?.row ?? null
    const year = formWhole(fd, 'year', 'Year', 2100)
    if (year === null || year < 2000) throw new FormError('Pick a year.')
    const action = formOneOf(fd, 'action', 'Action', PLAN_ACTIONS)
    if (!action) throw new FormError('Pick an action.')
    const fields = {
      year,
      action,
      est_cost: formMoney(fd, 'est_cost', 'Estimated cost'),
      status: formOneOf(fd, 'status', 'Status', PLAN_STATUSES) ?? before?.status ?? 'proposed',
      notes: formText(fd, 'notes', 'Notes', 2000),
    }
    const db = createAdminClient()
    const label = roofName(found.facility, found.roof)
    if (before) {
      const changes = diff({ ...before, est_cost: Number(before.est_cost) } as unknown as Record<string, unknown>, fields)
      if (!Object.keys(changes).length) return { ok: true, message: 'Nothing changed.', id: before.id }
      const { error } = await db.from('roof_plans').update({ ...fields, updated_at: now() }).eq('id', before.id).eq('contractor_id', viewer.contractor.id)
      checkRoofError(error, 'roof_plans')
      await logActivity(viewer, { entity: 'roofs', entityId: found.roof.id, action: 'update', summary: `Updated the ${year} ${action.toLowerCase()} plan for ${label}`, changes })
      result = { ok: true, message: 'Saved.', id: before.id }
    } else {
      const stamp = now()
      const { data, error } = await db
        .from('roof_plans')
        .insert({ ...fields, contractor_id: viewer.contractor.id, roof_asset_id: found.roof.id, assigned_to: me(viewer), created_by: me(viewer), created_at: stamp, updated_at: stamp })
        .select('id')
        .single()
      checkRoofError(error, 'roof_plans')
      await logActivity(viewer, { entity: 'roofs', entityId: found.roof.id, action: 'create', summary: `Planned ${action.toLowerCase()} in ${year} for ${label}` })
      result = { ok: true, message: 'Added to the plan.', id: (data as { id: string }).id }
    }
  } catch (err) {
    return failed(err)
  }
  refresh()
  return result
}

/** Moves a plan item to another status (fields: id, status). */
export async function setPlanStatus(_prev: PortalResult | null, fd: FormData): Promise<PortalResult> {
  const g = await pricedRoofAction()
  if (!g.ok) return g
  const viewer = g.viewer
  let message = ''
  try {
    const found = await childForWrite<PlanRow>(viewer, 'roof_plans', str(fd, 'id'))
    if (!found) throw new FormError('That plan item isn’t available any more. Reload the page.')
    const status = formOneOf(fd, 'status', 'Status', PLAN_STATUSES)
    if (!status) throw new FormError('Pick a status.')
    if (status === found.row.status) return { ok: true }
    const { error } = await createAdminClient().from('roof_plans').update({ status, updated_at: now() }).eq('id', found.row.id).eq('contractor_id', viewer.contractor.id)
    checkRoofError(error, 'roof_plans')
    message = `${found.row.year} ${found.row.action.toLowerCase()} for ${roofName(found.facility, found.roof)}: ${PLAN_STATUS_LABEL[status]}`
    await logActivity(viewer, { entity: 'roofs', entityId: found.roof.id, action: 'update', summary: message, changes: { status: [found.row.status, status] } })
  } catch (err) {
    return failed(err)
  }
  refresh()
  return { ok: true, message }
}

/** Removes an item from a roof's plan (field: id). */
export async function deletePlanItem(_prev: PortalResult | null, fd: FormData): Promise<PortalResult> {
  const g = await pricedRoofAction()
  if (!g.ok) return g
  const viewer = g.viewer
  try {
    const found = await childForWrite<PlanRow>(viewer, 'roof_plans', str(fd, 'id'))
    if (!found) return { ok: true }
    const { error } = await createAdminClient().from('roof_plans').delete().eq('id', found.row.id).eq('contractor_id', viewer.contractor.id)
    checkRoofError(error, 'roof_plans')
    await logActivity(viewer, {
      entity: 'roofs',
      entityId: found.roof.id,
      action: 'delete',
      summary: `Removed the ${found.row.year} ${found.row.action.toLowerCase()} plan for ${roofName(found.facility, found.roof)}`,
    })
  } catch (err) {
    return failed(err)
  }
  refresh()
  return { ok: true, message: 'Removed from the plan.' }
}

/* ============================================================ documents */

export type StartDocUploadResult = { ok: true; uploadUrl: string; key: string; contentType: string } | Fail

const DOC_PREFIX = 'user-uploads/roof-docs'

/**
 * "Roof survey (2).PDF" -> "Roof_survey_2_.pdf": safe in a key, at most 80
 * characters, ending in the lowercased extension the file was accepted by
 * (docContentType only takes known extensions, and the link is signed for
 * that extension's Content-Type).
 */
function safeName(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  const ext = (dot > 0 ? fileName.slice(dot + 1) : '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const stem = (dot > 0 ? fileName.slice(0, dot) : fileName).replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').slice(0, 80 - ext.length - 1) || 'file'
  return `${stem}.${ext}`
}

/** Checks a document can be uploaded and returns where the browser PUTs it. */
export async function startRoofDocumentUpload(input: { fileName: string; bytes: number }): Promise<StartDocUploadResult> {
  const g = await portalAction('roofs.edit')
  if (!g.ok) return g
  const viewer = g.viewer
  try {
    const fileName = String(input?.fileName ?? '').trim().slice(0, 200) || 'file'
    const bytes = Math.floor(Number(input?.bytes))
    const problem = docProblem(fileName, bytes)
    if (problem) return { ok: false, error: problem }
    // The table has to be there before anything goes to S3.
    const { error } = await createAdminClient().from('roof_documents').select('id').eq('contractor_id', viewer.contractor.id).limit(1)
    checkRoofError(error, 'roof_documents')
    const contentType = docContentType(fileName)!
    const key = `${DOC_PREFIX}/${viewer.contractor.id}/${Date.now()}-${randomUUID().slice(0, 8)}-${safeName(fileName)}`
    // Signed for this exact type and size: S3 refuses anything else.
    const uploadUrl = await presignMediaPut(key, contentType, bytes)
    return { ok: true, uploadUrl, key, contentType }
  } catch (err) {
    return failed(err)
  }
}

/** The document's links from a form or an upload: a roof (and its building), a building, a project. */
async function parseLinks(
  viewer: ContractorViewer,
  input: { roofId?: string | null; facilityId?: string | null; projectId?: string | null },
  before?: DocumentRow | null,
): Promise<{ roof_asset_id: string | null; facility_id: string | null; project_id: string | null; label: string | null }> {
  const roofId = input.roofId || null
  let facilityId = input.facilityId || null
  const projectId = input.projectId || null
  let label: string | null = null
  if (roofId) {
    const found = await roofForWrite(viewer, roofId)
    if (found) {
      // A document on a roof is on its building too.
      facilityId = found.facility.id
      label = roofName(found.facility, found.roof)
    } else if (roofId !== before?.roof_asset_id) {
      throw new FormError('Pick a roof from the list.')
    }
  } else if (facilityId && facilityId !== before?.facility_id) {
    const facility = await facilityForWrite(viewer, facilityId)
    if (!facility) throw new FormError('Pick a building from the list.')
    label = `“${facility.name}”`
  }
  if (projectId && projectId !== before?.project_id) {
    const project = await getProjectRow(viewer, projectId)
    if (!project) throw new FormError('Pick a project from the list.')
    label = label ?? `“${project.name}”`
  }
  return { roof_asset_id: roofId, facility_id: facilityId, project_id: projectId, label }
}

/**
 * After the browser's PUT: checks the file reached S3 under this contractor's
 * documents and within the size limit, and records it with its title, kind
 * and links.
 */
export async function finishRoofDocumentUpload(input: {
  key: string
  fileName: string
  title: string
  kind: string
  roofId?: string | null
  facilityId?: string | null
  projectId?: string | null
}): Promise<PortalResult> {
  const g = await portalAction('roofs.edit')
  if (!g.ok) return g
  const viewer = g.viewer
  let id = ''
  try {
    const key = String(input?.key ?? '')
    const prefix = `${DOC_PREFIX}/${viewer.contractor.id}/`
    if (!key.startsWith(prefix) || key.includes('..') || key.length > 400 || key.slice(prefix.length).includes('/')) throw new FormError('That upload didn’t work. Try it again.')
    const contentType = docContentType(key)
    if (!contentType) throw new FormError('That upload didn’t work. Try it again.')
    const title = String(input.title ?? '').trim().slice(0, 200)
    if (!title) throw new FormError('Give the document a title.')
    const kind = DOCUMENT_KINDS.find((k) => k === input.kind)
    if (!kind) throw new FormError('Pick what kind of document it is.')
    if (PRICED_DOCUMENT_KINDS.includes(kind) && !can(viewer, 'prices.view')) throw new FormError('Invoices take See prices. Ask your company’s owner or admin, or pick another kind.')
    const links = await parseLinks(viewer, { roofId: input.roofId, facilityId: input.facilityId, projectId: input.projectId })

    const size = await uploadedSize(key)
    const name = String(input.fileName ?? '').trim() || 'That file'
    if (size === 'missing') throw new FormError(`${name} didn’t finish uploading. Try it again.`)
    if (typeof size === 'number' && size > DOC_MAX_BYTES) throw new FormError(`${name} is ${fileSize(size)}, over the ${fileSize(DOC_MAX_BYTES)} limit.`)

    const db = createAdminClient()
    const stamp = now()
    const { data, error } = await db
      .from('roof_documents')
      .insert({
        contractor_id: viewer.contractor.id,
        facility_id: links.facility_id,
        roof_asset_id: links.roof_asset_id,
        project_id: links.project_id,
        title,
        kind,
        s3_key: key,
        url: mediaUrl(key),
        mime: contentType,
        bytes: typeof size === 'number' ? size : null,
        uploaded_by: me(viewer),
        assigned_to: me(viewer),
        created_by: me(viewer),
        created_at: stamp,
        updated_at: stamp,
      })
      .select('id')
      .single()
    // Sent twice (a retried finish): it's already recorded.
    if (isUniqueViolation(error)) return { ok: true, message: 'Uploaded.' }
    checkRoofError(error, 'roof_documents')
    id = (data as { id: string }).id
    await logActivity(viewer, {
      entity: 'roofs',
      entityId: links.roof_asset_id ?? links.facility_id ?? id,
      action: 'create',
      summary: `Uploaded “${title}” (${kind.toLowerCase()})${links.label ? ` to ${links.label}` : ''}`,
    })
  } catch (err) {
    return failed(err)
  }
  refresh()
  return { ok: true, message: 'Uploaded.', id }
}

/** Changes a document's title, kind or links (fields: id, title, kind, roof_id, facility_id, project_id). */
export async function updateRoofDocument(_prev: PortalResult | null, fd: FormData): Promise<PortalResult> {
  const g = await portalAction('roofs.edit')
  if (!g.ok) return g
  const viewer = g.viewer
  try {
    const before = await documentForWrite(viewer, str(fd, 'id'))
    if (!before) throw new FormError('That document isn’t available any more. Reload the page.')
    const kind = formOneOf(fd, 'kind', 'Kind', DOCUMENT_KINDS)
    if (!kind) throw new FormError('Pick what kind of document it is.')
    // An invoice is an amount (and documentForWrite already refused an existing one): no relabelling a file as one.
    if (PRICED_DOCUMENT_KINDS.includes(kind) && !can(viewer, 'prices.view')) throw new FormError('Invoices take See prices. Ask your company’s owner or admin, or pick another kind.')
    const links = await parseLinks(viewer, { roofId: str(fd, 'roof_id'), facilityId: str(fd, 'facility_id'), projectId: str(fd, 'project_id') }, before)
    const patch = {
      title: formText(fd, 'title', 'Title', 200, true)!,
      kind,
      roof_asset_id: links.roof_asset_id,
      facility_id: links.facility_id,
      project_id: links.project_id,
    }
    const changes = diff(before as unknown as Record<string, unknown>, patch)
    if (!Object.keys(changes).length) return { ok: true, message: 'Nothing changed.' }
    const { error } = await createAdminClient().from('roof_documents').update({ ...patch, updated_at: now() }).eq('id', before.id).eq('contractor_id', viewer.contractor.id)
    checkRoofError(error, 'roof_documents')
    await logActivity(viewer, {
      entity: 'roofs',
      entityId: patch.roof_asset_id ?? patch.facility_id ?? before.id,
      action: 'update',
      summary: `Updated document “${patch.title}”`,
      changes,
    })
  } catch (err) {
    return failed(err)
  }
  refresh()
  return { ok: true, message: 'Saved.' }
}

/** Deletes a document's record (field: id). The file stays in S3, as project photos do. */
export async function deleteRoofDocument(_prev: PortalResult | null, fd: FormData): Promise<PortalResult> {
  const g = await portalAction('roofs.edit')
  if (!g.ok) return g
  const viewer = g.viewer
  try {
    const before = await documentForWrite(viewer, str(fd, 'id'))
    if (!before) return { ok: true }
    const { error } = await createAdminClient().from('roof_documents').delete().eq('id', before.id).eq('contractor_id', viewer.contractor.id)
    checkRoofError(error, 'roof_documents')
    await logActivity(viewer, {
      entity: 'roofs',
      entityId: before.roof_asset_id ?? before.facility_id ?? before.id,
      action: 'delete',
      summary: `Deleted document “${before.title}”`,
    })
  } catch (err) {
    return failed(err)
  }
  refresh()
  return { ok: true, message: 'Deleted.' }
}
