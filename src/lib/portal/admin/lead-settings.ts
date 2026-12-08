import { createAdminClient } from '@/lib/supabase/admin'
import { memo } from './cache'
import type { HotSettings } from './lead-stages'

/**
 * Leads settings (lead_settings, migration 058, one row): what makes a lead
 * "hot", and the alerts sales reps get. Admins change them on Leads >
 * Settings. Until 058 is applied the defaults below apply and alerts are off.
 */

export type AlertChannel = 'email' | 'text'
export type AlertLeads = 'quote' | 'all'

export interface LeadSettings extends HotSettings {
  /** New-lead alerts to every active Sales rep. */
  alertsOn: boolean
  alertChannel: AlertChannel
  alertLeads: AlertLeads
  /** Email a rep when someone else assigns them a lead. */
  assignEmail: boolean
  /** False until migration 058: these are the defaults and can't be saved. */
  stored: boolean
  updatedBy: string | null
  updatedAt: string | null
}

export const DEFAULT_LEAD_SETTINGS: LeadSettings = {
  hotWantsCall: true,
  hotQuoteOver: 2500,
  hotExpiringHours: 24,
  alertsOn: false,
  alertChannel: 'email',
  alertLeads: 'quote',
  assignEmail: false,
  stored: false,
  updatedBy: null,
  updatedAt: null,
}

export const LEAD_SETTINGS_KEY = 'lead-settings'

/** Postgres and PostgREST codes for a table or column a migration hasn't added yet. */
export function isNotMigrated(error: { code?: string } | null | undefined): boolean {
  return ['42P01', 'PGRST205', '42703', 'PGRST204', 'PGRST202', '42883'].includes(error?.code ?? '')
}

export function getLeadSettings(): Promise<LeadSettings> {
  return memo(LEAD_SETTINGS_KEY, 30_000, async () => {
    const { data, error } = await createAdminClient().from('lead_settings').select('*').eq('id', true).maybeSingle()
    if (error) {
      if (!isNotMigrated(error)) console.error('[leads] settings could not be read; using the defaults', error.message)
      return DEFAULT_LEAD_SETTINGS
    }
    if (!data) return { ...DEFAULT_LEAD_SETTINGS, stored: true }
    const n = (v: unknown, fallback: number) => (Number.isFinite(Number(v)) ? Number(v) : fallback)
    return {
      hotWantsCall: data.hot_wants_call !== false,
      hotQuoteOver: n(data.hot_quote_over, DEFAULT_LEAD_SETTINGS.hotQuoteOver),
      hotExpiringHours: n(data.hot_expiring_hours, DEFAULT_LEAD_SETTINGS.hotExpiringHours),
      alertsOn: data.alerts_on === true,
      alertChannel: data.alert_channel === 'text' ? 'text' : 'email',
      alertLeads: data.alert_leads === 'all' ? 'all' : 'quote',
      assignEmail: data.assign_email === true,
      stored: true,
      updatedBy: (data.updated_by as string | null) ?? null,
      updatedAt: (data.updated_at as string | null) ?? null,
    }
  })
}
