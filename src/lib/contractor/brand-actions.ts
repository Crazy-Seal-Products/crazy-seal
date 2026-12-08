'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { isHex, isThemeKey } from '@/lib/contractors/theme'
import { diff, logActivity } from './activity'
import { portalAction, type PortalResult } from './guard'

/**
 * The brand studio's "Publish brand": the contractor edits their public page
 * (/contractor/<slug>) and the marketing kit from the portal: palette and
 * colors, logo, tagline, phone and their own website. Same checks as the
 * admin's editor (src/lib/portal/admin/contractor-actions.ts), and the same
 * edited_fields bookkeeping: a dealer-list field changed here (the phone) is
 * recorded so a later import leaves it alone. The website (067) is not a
 * dealer-list field; until 067 is applied it is left out and logged.
 */

export interface BrandInput {
  theme: string
  primary: string
  accent: string
  logoUrl: string
  tagline: string
  phone: string
  /** Their own website, printed on the marketing kit. Optional so older callers still save. */
  website?: string
}

/** The fields the dealer-list import writes (LIST_FIELDS in contractor-actions). Only `phone` is on this page. */
const LIST_FIELDS = [
  'segment',
  'company',
  'first_name',
  'goes_by',
  'last_name',
  'phone',
  'phone_alt',
  'email',
  'street',
  'city',
  'state',
  'zip',
  'service_states',
  'service_mode',
  'notes',
] as const

const text = (v: unknown, max = 120) => String(v ?? '').trim().slice(0, max) || null

function phone(v: unknown): string | null {
  const raw = text(v, 40)
  const digits = raw?.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '') ?? ''
  return digits.length === 10 ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : raw
}

/**
 * Their own website as stored: an http(s) address, https:// added when they typed just the
 * domain. Undefined when it isn't a web address (a typo, an email, a script).
 */
export function normalizeWebsite(v: unknown): string | null | undefined {
  const raw = String(v ?? '').trim()
  if (!raw) return null
  if (raw.length > 200 || /\s/.test(raw)) return undefined
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`
  try {
    const url = new URL(withScheme)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
    if (url.username || url.password || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(url.hostname)) return undefined
    // Just the domain stays as typed (no trailing slash added).
    return url.pathname === '/' && !url.search && !url.hash ? `${url.protocol}//${url.host}` : url.toString()
  } catch {
    return undefined
  }
}

function httpsUrl(v: string | null): boolean {
  if (!v) return true
  try {
    return new URL(v).protocol === 'https:'
  } catch {
    return false
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

const LABELS: Record<string, string> = {
  theme: 'palette',
  color_primary: 'main color',
  color_accent: 'accent color',
  logo_url: 'logo',
  tagline: 'tagline',
  phone: 'phone',
  website: 'website',
}

interface BrandRow {
  slug: string
  theme: string
  color_primary: string | null
  color_accent: string | null
  logo_url: string | null
  tagline: string | null
  phone: string | null
  website?: string | null
  edited_fields: string[] | null
}

const BRAND_COLUMNS = 'slug, theme, color_primary, color_accent, logo_url, tagline, phone, edited_fields'

/** A read or write PostgREST refused because contractors.website isn't there yet (067 not applied). */
export function missingWebsiteColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return (error.code === '42703' || error.code === 'PGRST204' || /column/i.test(error.message ?? '')) && /website/.test(error.message ?? '')
}

/** On success, `saved` is the page as stored (the phone formatted, blanks cleared). */
export type BrandResult = PortalResult & { saved?: BrandInput }

export async function saveBrand(input: BrandInput): Promise<BrandResult> {
  const g = await portalAction('brand.manage')
  if (!g.ok) return g
  const viewer = g.viewer

  const primary = text(input?.primary, 7)?.toLowerCase() ?? null
  const accent = text(input?.accent, 7)?.toLowerCase() ?? null
  if ((primary && !isHex(primary)) || (accent && !isHex(accent))) return { ok: false, error: 'Colors need to be hex, like #003365.' }
  const logoUrl = text(input?.logoUrl, 500)
  if (!httpsUrl(logoUrl)) return { ok: false, error: 'The logo needs an https:// address.' }
  const tagline = text(input?.tagline, 90)
  const phoneValue = phone(input?.phone)
  // Older callers (and the admin's own tools) send no website: theirs stays as it is.
  const sendsWebsite = input?.website !== undefined
  const website = sendsWebsite ? normalizeWebsite(input.website) : null
  if (website === undefined) return { ok: false, error: 'Your website needs to be a web address, like yourcompany.com.' }

  const row: {
    theme: string
    color_primary: string | null
    color_accent: string | null
    logo_url: string | null
    tagline: string | null
    phone: string | null
    website?: string | null
  } = {
    theme: isThemeKey(input?.theme) ? input.theme : 'seal',
    color_primary: primary,
    color_accent: accent,
    logo_url: logoUrl,
    tagline,
    phone: phoneValue,
  }

  const db = createAdminClient()
  // The row with its website; without it while 067 isn't applied.
  let hasWebsite = true
  let read = await db.from('contractors').select(`${BRAND_COLUMNS}, website`).eq('id', viewer.contractor.id).maybeSingle<BrandRow>()
  if (missingWebsiteColumn(read.error)) {
    console.warn('[contractor-brand] contractors.website is missing (067_contractor_website.sql not applied); saving without the website')
    hasWebsite = false
    read = await db.from('contractors').select(BRAND_COLUMNS).eq('id', viewer.contractor.id).maybeSingle<BrandRow>()
  }
  const { data: before, error: readError } = read
  if (readError || !before) return { ok: false, error: 'Could not load your page. Try again.' }
  if (hasWebsite && sendsWebsite) row.website = website

  const savedRow = () => ({
    theme: row.theme,
    primary: row.color_primary ?? '',
    accent: row.color_accent ?? '',
    logoUrl: row.logo_url ?? '',
    tagline: row.tagline ?? '',
    phone: row.phone ?? '',
    website: (hasWebsite ? ('website' in row ? row.website : before.website) : null) ?? '',
  })
  const saved: BrandInput = savedRow()
  const changes = diff(before as unknown as Record<string, unknown>, row)
  const websiteNote = sendsWebsite && website && !hasWebsite ? ' Your website couldn’t be saved yet; try it again later.' : ''
  if (!Object.keys(changes).length) return { ok: true, message: `No changes to save.${websiteNote}`, saved }

  // A dealer-list field changed here is the contractor's now: the import won't overwrite it.
  const changedListFields = LIST_FIELDS.filter((f) => f in row && !same(row[f as keyof typeof row], before[f as keyof BrandRow]))
  const edited = [...new Set([...(before.edited_fields ?? []), ...changedListFields])]

  let { error } = await db
    .from('contractors')
    .update({ ...row, edited_fields: edited, updated_at: new Date().toISOString() })
    .eq('id', viewer.contractor.id)
  // The column went away between the read and the write (a rolled-back 067): save the rest.
  if (error && 'website' in row && missingWebsiteColumn(error)) {
    console.warn('[contractor-brand] contractors.website is missing (067_contractor_website.sql not applied); saving without the website')
    hasWebsite = false
    delete row.website
    delete changes.website
    ;({ error } = await db
      .from('contractors')
      .update({ ...row, edited_fields: edited, updated_at: new Date().toISOString() })
      .eq('id', viewer.contractor.id))
  }
  if (error) {
    console.error('[contractor-brand] save', error.message)
    return { ok: false, error: 'Could not save. Try again.' }
  }

  revalidatePath(`/contractor/${before.slug}`)
  revalidatePath('/contractor')
  revalidatePath('/portal', 'layout')
  revalidatePath('/portal/admin/dealers/contractors', 'layout')
  if (Object.keys(changes).length) {
    await logActivity(viewer, {
      entity: 'brand',
      entityId: viewer.contractor.id,
      action: 'update',
      summary: `${viewer.firstName} updated your brand: ${Object.keys(changes)
        .map((k) => LABELS[k] ?? k)
        .join(', ')}`,
      changes,
    })
  }
  const note = sendsWebsite && website && !hasWebsite ? ' Your website couldn’t be saved yet; try it again later.' : ''
  return { ok: true, message: `Brand published to your page and your marketing kit.${note}`, saved: savedRow() }
}
