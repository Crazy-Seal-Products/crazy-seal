import { createAdminClient } from '@/lib/supabase/admin'
import { roofSummary } from '@/lib/pricing/engine'
import { MISSING_LABEL } from '@/lib/pricing/types'
import { toQuote } from '@/lib/quotes/data'
import { quoteStatusPill } from '@/components/quotes/portal-quote-rows'
import { isUuid, viewerSees } from './customers'
import { RECENT_COMPLETE_DAYS } from './jobs'
import { OPEN_QUOTE_STATUSES, PIPELINE_STAGES, QUOTE_STATES, placeOf, quoteState, type PipelineData, type PipelineProject, type PipelineQuote, type QuoteState } from './pipeline-shared'
import { listProjects, type ProjectListItem } from './projects'
import { can } from './roles'
import type { ContractorViewer } from './viewer'

/**
 * The portal's Leads & quotes page (/portal/pipeline/): a contractor's leads,
 * their open Crazy Seal quotes and their jobs on one screen, read for one
 * viewer. Everything goes through the same rules as the pages it summarizes:
 * projects through listProjects (a sales rep sees only the projects assigned
 * to them or that they made), quotes as getPortalQuote does (a role without
 * sales.view_all sees the quotes they made), and a customer's phone and email
 * only when the viewer may open that customer. Server only.
 */

type Contact = { phone: string | null; email: string | null }

function toItem(p: ProjectListItem, contact: Map<string, Contact>, me: string | null): PipelineProject {
  const c = p.customer_id ? contact.get(p.customer_id) : undefined
  return {
    id: p.id,
    name: p.name,
    stage: p.stage,
    installStep: p.install_step,
    customerName: p.customer_name,
    value: Number(p.value) || 0,
    roofType: p.roof_type,
    sqft: p.sqft,
    place: placeOf(p.site),
    assigneeName: p.assignee_name,
    fromWebsite: p.source === 'Crazy Seal page' || Boolean(p.lead_id),
    expectedClose: p.expected_close,
    completedOn: p.completed_on,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    phone: c?.phone ?? null,
    email: c?.email ?? null,
    quoteIds: [],
    teammateQuotes: 0,
    mine: Boolean(me && (p.assigned_to === me || p.created_by === me)),
  }
}

const CHUNK = 150

/** The phone and email of the projects' customers this viewer may open (customers.view, and a sales rep's own). */
async function customerContacts(viewer: ContractorViewer, projects: ProjectListItem[]): Promise<Map<string, Contact>> {
  const out = new Map<string, Contact>()
  if (!can(viewer.role, 'customers.view')) return out
  const ids = [...new Set(projects.map((p) => p.customer_id).filter((id): id is string => isUuid(id)))]
  const db = createAdminClient()
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await db
      .from('contractor_customers')
      .select('id, phone, email, assigned_to, created_by')
      .eq('contractor_id', viewer.contractor.id)
      .in('id', ids.slice(i, i + CHUNK))
    if (error) throw new Error(`contractor_customers: ${error.message}`)
    for (const c of (data ?? []) as { id: string; phone: string | null; email: string | null; assigned_to: string | null; created_by: string | null }[]) {
      if (viewerSees(viewer, c)) out.set(c.id, { phone: c.phone?.trim() || null, email: c.email?.trim() || null })
    }
  }
  return out
}

/** The viewer's open quotes (open or at checkout), as the Quotes list scopes them: a role without sales.view_all gets the quotes they made. */
async function openQuotes(viewer: ContractorViewer): Promise<ReturnType<typeof toQuote>[]> {
  let q = createAdminClient()
    .from('quotes')
    .select('id, number, status, total, expires_at, project_id, inputs, missing, created_by_pro_user, created_at, updated_at')
    .eq('contractor_id', viewer.contractor.id)
    .in('status', [...OPEN_QUOTE_STATUSES])
    .order('created_at', { ascending: false })
    .limit(500)
  if (!can(viewer.role, 'sales.view_all')) q = q.eq('created_by_pro_user', isUuid(viewer.proUserId) ? viewer.proUserId : '00000000-0000-0000-0000-000000000000')
  const { data, error } = await q
  if (error) throw new Error(`quotes: ${error.message}`)
  return (data ?? []).map((r) => toQuote(r as Record<string, unknown>))
}

/**
 * For a role that sees only its own quotes: how many open quotes a teammate made on each of these
 * projects (a count, nothing about the quotes), so the page doesn't offer to price a job twice.
 */
async function teammateQuoteCounts(viewer: ContractorViewer, projectIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (can(viewer.role, 'sales.view_all') || !projectIds.length) return out
  const db = createAdminClient()
  for (let i = 0; i < projectIds.length; i += CHUNK) {
    const { data, error } = await db
      .from('quotes')
      .select('project_id, created_by_pro_user')
      .eq('contractor_id', viewer.contractor.id)
      .in('status', [...OPEN_QUOTE_STATUSES])
      .in('project_id', projectIds.slice(i, i + CHUNK))
    if (error) throw new Error(`quotes: ${error.message}`)
    for (const q of (data ?? []) as { project_id: string; created_by_pro_user: string | null }[]) {
      if (q.created_by_pro_user !== viewer.proUserId) out.set(q.project_id, (out.get(q.project_id) ?? 0) + 1)
    }
  }
  return out
}

/**
 * Everything the Leads & quotes page shows for this viewer. Each item says
 * whether it's the viewer's own, so a whole-company role can switch to Mine
 * on the page without loading it again.
 */
export async function getPipeline(viewer: ContractorViewer): Promise<PipelineData> {
  const now = Date.now()
  // A View as with no account behind it has no "own" records.
  const me = viewer.hasAccount && isUuid(viewer.proUserId) ? viewer.proUserId : null
  // Operations order but don't sell: they open a quote to order it, as from a project.
  const seesQuotes = can(viewer.role, 'quotes.view') || can(viewer.role, 'orders.create')
  const [projects, quoteRows] = await Promise.all([
    can(viewer.role, 'projects.view') ? listProjects(viewer, { stages: PIPELINE_STAGES }) : Promise.resolve([] as ProjectListItem[]),
    seesQuotes ? openQuotes(viewer) : Promise.resolve(null),
  ])
  // Complete jobs stay for RECENT_COMPLETE_DAYS after they finished, as on the Jobs page.
  const doneSince = now - RECENT_COMPLETE_DAYS * 86_400_000
  const shown = projects.filter((p) => p.stage !== 'complete' || Date.parse(p.completed_on ? `${p.completed_on}T12:00:00Z` : p.updated_at) >= doneSince)
  const [contacts, teammates] = await Promise.all([
    customerContacts(viewer, shown),
    // Only the stages that offer Price it / Price materials.
    teammateQuoteCounts(
      viewer,
      shown.filter((p) => p.stage === 'lead' || p.stage === 'quoted' || p.stage === 'won').map((p) => p.id),
    ),
  ])
  const items = new Map(shown.map((p) => [p.id, { ...toItem(p, contacts, me), teammateQuotes: teammates.get(p.id) ?? 0 }]))

  let quotes: PipelineQuote[] | null = null
  if (quoteRows) {
    const rank = (s: QuoteState) => QUOTE_STATES.indexOf(s)
    quotes = quoteRows
      .map((q): PipelineQuote | null => {
        const state = quoteState(q, now)
        if (!state) return null
        const project = q.project_id ? items.get(q.project_id) : undefined
        const { pill, label } = quoteStatusPill(q, now)
        return {
          id: q.id,
          number: q.number,
          roof: roofSummary(q.inputs),
          total: q.total,
          state,
          pill,
          pillLabel: label,
          expiresAt: q.expires_at,
          missing: q.missing.map((m) => MISSING_LABEL[m]).filter(Boolean),
          project: project ? { id: project.id, name: project.name } : null,
          createdAt: q.created_at,
          updatedAt: q.updated_at,
          mine: Boolean(me && q.created_by_pro_user === me),
        }
      })
      .filter((q): q is PipelineQuote => Boolean(q))
      // Ready first, soonest to run out first; then at checkout; then expired, most recent first.
      .sort((a, b) => {
        if (a.state !== b.state) return rank(a.state) - rank(b.state)
        if (a.state === 'ready') return Date.parse(a.expiresAt) - Date.parse(b.expiresAt)
        if (a.state === 'expired') return Date.parse(b.expiresAt) - Date.parse(a.expiresAt)
        return Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
      })
    for (const q of quotes) if (q.project) items.get(q.project.id)?.quoteIds.push(q.id)
  }

  return {
    now,
    projects: [...items.values()],
    quotes,
    recentDays: RECENT_COMPLETE_DAYS,
    can: {
      createQuote: can(viewer.role, 'quotes.create'),
      order: can(viewer.role, 'orders.create'),
      editProjects: can(viewer.role, 'projects.edit'),
      customers: can(viewer.role, 'customers.view'),
    },
  }
}
