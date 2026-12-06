import type { ZohoLeadData } from './client'

/**
 * The Zoho lead for a row of the leads table, for sending a lead to Zoho
 * again from the admin. /api/leads builds the same thing from the form when
 * the lead is new (it has the street address, which the table doesn't keep);
 * this is what can be rebuilt afterwards.
 */

export interface LeadRowForZoho {
  id: string
  name: string
  email: string
  phone: string | null
  location: string | null
  lead_type: string | null
  how_heard: string | null
  project_type: string | null
  rv_length: string | null
  square_footage: string | null
  business_name: string | null
  business_type: string | null
  message: string | null
  photo_urls: string[] | null
  first_utm_source: string | null
  first_utm_medium: string | null
  first_utm_campaign: string | null
  first_landing_page: string | null
  first_referrer: string | null
}

export const LEAD_COLUMNS_FOR_ZOHO =
  'id, name, email, phone, location, lead_type, how_heard, project_type, rv_length, square_footage, business_name, business_type, message, photo_urls, first_utm_source, first_utm_medium, first_utm_campaign, first_landing_page, first_referrer'

export function zohoLeadFromRow(lead: LeadRowForZoho): ZohoLeadData {
  const parts = lead.name.trim().split(/\s+/)
  const type = lead.lead_type || 'contact'
  return {
    First_Name: parts[0] || '',
    Last_Name: parts.slice(1).join(' ') || lead.name,
    Email: lead.email,
    Phone: lead.phone || undefined,
    Lead_Source: type === 'business' ? 'Website - Dealer Inquiry' : 'Website - Purchase Quote',
    How_did_you_hear_about_us: lead.how_heard || undefined,
    Lead_Form_Comments:
      [
        `Lead type: ${type}`,
        lead.location ? `Location: ${lead.location}` : null,
        lead.project_type ? `Project type: ${lead.project_type}` : null,
        lead.rv_length ? `RV length: ${lead.rv_length} ft` : null,
        lead.square_footage ? `Square footage: ${lead.square_footage}` : null,
        lead.business_name ? `Business: ${lead.business_name} (${lead.business_type || 'n/a'})` : null,
        lead.message || null,
      ]
        .filter(Boolean)
        .join('\n') || undefined,
    Photo_URLS: lead.photo_urls?.length ? lead.photo_urls.join('\n') : undefined,
    UTM_Source: lead.first_utm_source || undefined,
    UTM_Medium: lead.first_utm_medium || undefined,
    UTM_Campaign: lead.first_utm_campaign || undefined,
    Landing_Page: lead.first_landing_page || undefined,
    Referrer: lead.first_referrer || undefined,
  }
}
