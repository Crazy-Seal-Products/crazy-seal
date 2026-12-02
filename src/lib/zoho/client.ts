const ZOHO_API_DOMAIN = process.env.ZOHO_API_DOMAIN || 'https://www.zohoapis.com'

// One access token is good for an hour. It is kept for this server instance, so a burst of leads
// doesn't ask Zoho for a new token each time (Zoho caps how many it issues per minute).
let cachedToken: { value: string; expiresAt: number } | null = null

/** For tests, and after Zoho says a token is no longer valid. */
export function forgetZohoToken(): void {
  cachedToken = null
}

async function getAccessToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt) return cachedToken.value

  const clientId = process.env.ZOHO_CLIENT_ID
  const clientSecret = process.env.ZOHO_CLIENT_SECRET
  const refreshToken = process.env.ZOHO_REFRESH_TOKEN

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('Zoho CRM credentials not configured')
  }

  const response = await fetch('https://accounts.zoho.com/oauth/v2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
    }),
  })

  if (!response.ok) {
    throw new Error(`Zoho token refresh failed: ${response.status}`)
  }

  const data = await response.json()
  if (!data.access_token) {
    throw new Error('No access token in Zoho response')
  }

  // Kept until a minute before Zoho says it expires (an hour when it doesn't say).
  const lifetime = Number(data.expires_in) > 0 ? Number(data.expires_in) : 3600
  cachedToken = { value: data.access_token, expiresAt: Date.now() + Math.max(lifetime - 60, 60) * 1000 }
  return data.access_token
}

/** Gets an access token from Zoho (the health check). Throws when the credentials don't work. */
export async function verifyZohoAccess(): Promise<void> {
  forgetZohoToken()
  await getAccessToken()
}

/** A Zoho API call with the cached token; one more try with a fresh token when Zoho says it expired. */
async function zohoFetch(path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  const call = async () =>
    fetch(`${ZOHO_API_DOMAIN}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Zoho-oauthtoken ${await getAccessToken()}`,
        ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    })
  const first = await call()
  if (first.status !== 401) return first
  const text = await first.clone().text()
  if (!/INVALID_TOKEN|AUTHENTICATION_FAILURE/i.test(text)) return first
  forgetZohoToken()
  return call()
}

export interface ZohoLeadData {
  // Standard Zoho fields
  First_Name?: string
  Last_Name: string
  Email: string
  Phone?: string
  Street?: string
  City?: string
  State?: string
  Zip_Code?: string
  Lead_Source?: string
  Lead_Status?: string
  Owner?: string

  // Custom fields — API names must match Zoho CRM Leads module exactly
  How_did_you_hear_about_us?: string
  What_type_of_RV_roof_do_you_have?: string
  Lead_Form_Comments?: string
  How_old_is_your_roof?: string
  RV_Make?: string
  RV_Model?: string
  How_long_is_your_RV?: string
  Travel_South?: string
  States_Traveled_To?: string
  Do_you_have_roof_damage_or_an_existing_roof_leak?: string
  Photo_URLS?: string
  Tech_Application_Date?: string
  Tech_Application_PDF?: string

  // Attribution (new — not in legacy WP feed)
  UTM_Source?: string
  UTM_Medium?: string
  UTM_Campaign?: string
  Landing_Page?: string
  Referrer?: string
}

/**
 * What happened to a lead sent to Zoho:
 * - created: a new Zoho lead, with its id.
 * - duplicate: Zoho already has a lead with this email (the Leads module
 *   doesn't allow two), with the existing lead's id.
 * - failed: nothing was saved. `retryable` says whether trying again later
 *   can help (Zoho was down or busy) or not (Zoho refused the data).
 */
export type ZohoLeadResult =
  | { ok: true; id: string; duplicate: boolean }
  | { ok: false; error: string; retryable: boolean }

/**
 * Creates the lead in Zoho CRM. Never throws.
 *
 * A repeat enquiry from an email Zoho already has comes back as
 * DUPLICATE_DATA with the existing lead's id: that is a result, not a
 * failure (it used to be logged and dropped, so repeat customers never
 * reached the CRM). The insert API has no "update if it exists" switch, and
 * overwriting the existing lead would reset its status and owner, so the
 * caller links to it and adds a note instead (addZohoLeadNote).
 */
export async function createZohoLead(leadData: ZohoLeadData): Promise<ZohoLeadResult> {
  try {
    const payload = {
      ...leadData,
      Lead_Status: leadData.Lead_Status || 'Not Contacted',
      Owner: leadData.Owner || process.env.ZOHO_LEAD_OWNER_ID || undefined,
    }

    const response = await zohoFetch('/crm/v7/Leads', {
      method: 'POST',
      body: { data: [payload], trigger: ['workflow'] },
    })
    const text = await response.text()
    let result: { data?: Array<{ status?: string; code?: string; message?: string; details?: { id?: string; api_name?: string } }>; code?: string; message?: string } = {}
    try {
      result = text ? JSON.parse(text) : {}
    } catch {
      // not JSON (an error page)
    }
    const row = result.data?.[0]

    if (row?.status === 'success' && row.details?.id) return { ok: true, id: String(row.details.id), duplicate: false }
    if (row?.code === 'DUPLICATE_DATA' && row.details?.id) return { ok: true, id: String(row.details.id), duplicate: true }

    const code = row?.code || result.code || `HTTP ${response.status}`
    const field = row?.details?.api_name ? ` (${row.details.api_name})` : ''
    const error = `${code}${field}: ${row?.message || result.message || text.slice(0, 200) || 'no details'}`
    console.error('[Zoho] Create lead failed:', response.status, error)
    // Zoho down, busy or unreachable is worth another try; a refusal of this data is not.
    const retryable = response.status >= 500 || response.status === 429 || response.status === 401 || response.status === 408
    return { ok: false, error, retryable }
  } catch (error) {
    console.error('[Zoho] Error creating lead:', error)
    return { ok: false, error: error instanceof Error ? error.message : String(error), retryable: true }
  }
}

/** Adds a note to a Zoho lead (a repeat enquiry on a lead Zoho already has). Never throws. */
export async function addZohoLeadNote(leadId: string, title: string, content: string): Promise<{ ok: boolean; error?: string; retryable?: boolean }> {
  try {
    const response = await zohoFetch(`/crm/v7/Leads/${encodeURIComponent(leadId)}/Notes`, {
      method: 'POST',
      body: { data: [{ Note_Title: title.slice(0, 120), Note_Content: content.slice(0, 30000) }] },
    })
    const text = await response.text()
    if (response.ok && /"status"\s*:\s*"success"/.test(text)) return { ok: true }
    const scope = /OAUTH_SCOPE_MISMATCH|invalid oauth scope/i.test(text)
    const error = scope
      ? 'The Zoho token cannot add notes. It needs the ZohoCRM.modules.notes.CREATE scope (scripts/zoho-setup.mjs).'
      : `HTTP ${response.status}: ${text.slice(0, 200)}`
    console.error('[Zoho] Add note failed:', error)
    // Zoho being down or busy may pass; a refusal (a missing scope, bad data) won't.
    return { ok: false, error, retryable: !scope && (response.status >= 500 || response.status === 429) }
  } catch (error) {
    console.error('[Zoho] Error adding note:', error)
    return { ok: false, error: error instanceof Error ? error.message : String(error), retryable: true }
  }
}

export class ZohoScopeError extends Error {
  constructor(message = 'Zoho token is missing Contacts module scopes') {
    super(message)
    this.name = 'ZohoScopeError'
  }
}

function assertContactsScope(status: number, body: string) {
  if (status === 401 && /OAUTH_SCOPE_MISMATCH|invalid oauth scope/i.test(body)) {
    throw new ZohoScopeError(
      'Zoho token cannot read Contacts. Generate a new Self Client grant with scopes ZohoCRM.modules.contacts.READ,ZohoCRM.modules.contacts.UPDATE (plus the existing Leads scopes) and exchange it via scripts/zoho-setup.mjs.'
    )
  }
}

export interface ZohoContactReview {
  id: string
  email: string
  name: string | null
  reviews_for_marketing: string | null
}

async function zohoGet(path: string) {
  const response = await zohoFetch(path)
  const text = await response.text()
  assertContactsScope(response.status, text)
  let json: Record<string, unknown> = {}
  try { json = text ? JSON.parse(text) : {} } catch { /* non-JSON error page */ }
  return { ok: response.ok, status: response.status, json, text }
}

/**
 * Page through Contacts that have a Reviews_for_Marketing picklist value set.
 * One search per picklist option (Zoho search cannot easily exclude "-None-").
 */
export async function listContactMarketingReviews(values: readonly string[]): Promise<ZohoContactReview[]> {
  const byEmail = new Map<string, ZohoContactReview>()

  for (const value of values) {
    for (let page = 1; page <= 10; page++) {
      const criteria = encodeURIComponent(`(Reviews_for_Marketing:equals:${value})`)
      const { ok, status, json, text } = await zohoGet(
        `/crm/v7/Contacts/search?criteria=${criteria}&fields=Email,Full_Name,Reviews_for_Marketing&page=${page}&per_page=200`
      )
      if (status === 204 || (json as { data?: unknown }).data == null) break
      if (!ok) {
        throw new Error(`Zoho Contacts search failed (${status}): ${text.slice(0, 400)}`)
      }
      const rows = (json as { data?: Array<Record<string, string | null>> }).data || []
      for (const row of rows) {
        const email = row.Email?.trim().toLowerCase()
        if (!email) continue
        byEmail.set(email, {
          id: String(row.id),
          email,
          name: row.Full_Name || null,
          reviews_for_marketing: row.Reviews_for_Marketing || value,
        })
      }
      const more = (json as { info?: { more_records?: boolean } }).info?.more_records
      if (!more || rows.length < 200) break
    }
  }

  return [...byEmail.values()]
}

export async function updateContactMarketingReview(email: string, value: string | null): Promise<boolean> {
  const criteria = encodeURIComponent(`(Email:equals:${email.trim()})`)
  const found = await zohoGet(
    `/crm/v7/Contacts/search?criteria=${criteria}&fields=id,Email,Reviews_for_Marketing&per_page=2`
  )
  if (found.status === 204 || !found.ok) return false
  const contact = (found.json as { data?: Array<{ id: string }> }).data?.[0]
  if (!contact?.id) return false

  const response = await zohoFetch('/crm/v7/Contacts', {
    method: 'PUT',
    body: { data: [{ id: contact.id, Reviews_for_Marketing: value || null }] },
  })
  const text = await response.text()
  assertContactsScope(response.status, text)
  if (!response.ok) {
    console.error('[Zoho] Update contact review failed:', response.status, text.slice(0, 400))
    return false
  }
  return true
}
