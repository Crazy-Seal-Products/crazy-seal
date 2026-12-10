/**
 * Crazy Seal Pro accounts — naming and status labels. Pro Hub became the
 * contractor portal (/portal); /pro keeps the sign-in pages (open to anyone;
 * status pills are how dealers feel special).
 */

export const PRO_HUB_NAME = 'Crazy Seal Pro Portal'
export const PRO_HUB_PATH = '/pro'
export const SESSION_COOKIE = 'cs_pro_session'
/**
 * How long a sign-in lasts unused. Using it renews it (at most once a day; renewSession in
 * ./auth), so someone who opens the portal at least this often stays signed in.
 */
export const SESSION_DAYS = 30
/**
 * The longest one sign-in lasts however much it's used: renewing never goes past this many days
 * after signing in, and the browser's cookie ends then too. Then it asks for the password (or an
 * emailed link) once more.
 */
export const SESSION_MAX_DAYS = 365
export const MAGIC_LINK_MINUTES = 20
export const MAGIC_LINK_COOLDOWN_SECONDS = 60
export const MIN_PASSWORD_LENGTH = 8

/** Shopify order count at or above this earns the High Volume pill. */
export const HIGH_VOLUME_ORDER_THRESHOLD = 5

/** Shown on the home meter until rebates are automated. */
export const REBATE_MILESTONES = [5, 10, 25, 50] as const

export const SUPPORT_PHONE = '(800) 963-0131'
export const SUPPORT_PHONE_TEL = '8009630131'
export const SUPPORT_EMAIL = 'info@crazyseal.com'

export const PRO_STATUSES = ['member', 'pro', 'commercial', 'high_volume'] as const
export type ProStatus = (typeof PRO_STATUSES)[number]

export const PRO_STATUS_LABEL: Record<ProStatus, string> = {
  member: 'Member',
  pro: 'Pro',
  commercial: 'Commercial',
  high_volume: 'High Volume',
}
