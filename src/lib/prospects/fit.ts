/**
 * The fit guess for a prospect: how likely a company on the list is a commercial flat-roof
 * contractor (the kind Crazy Seal wants), from what the list says about it. Worked out once at
 * import (scripts/import-prospects.mjs) and stored as prospects.fit_score, fit and fit_reasons.
 * It is only a guess to sort the research queue: research always wins, and the guess never
 * moves a company to another stage.
 *
 * No imports, so the import script can load this file with Node as is.
 */

export type FitTier = 'strong' | 'possible' | 'unlikely'

export interface FitInput {
  name: string
  domain: string | null
  category: string | null
  services: string[]
  /** The list's home_trade (roofing, contracting, other, hvac, plumbing, electrical). */
  homeTrade: string | null
  /** Null when the list didn't know (it said 0). */
  employees: number | null
  /** Every contact's job title. */
  positions: string[]
  contacts: number
  /** Contacts whose LinkedIn profile the list tied to this company by its website or exact name. */
  linkedinMatched: number
}

/** Each reason: what it adds or takes away, and the words staff see on the company. */
export const FIT_REASONS = {
  says_commercial: { points: 35, label: 'Says commercial' },
  says_flat: { points: 35, label: 'Flat-roof words (TPO, EPDM…)' },
  says_coatings: { points: 30, label: 'Coatings or waterproofing' },
  commercial_title: { points: 15, label: '“Commercial” job title' },
  crew_titles: { points: 8, label: 'Estimators, PMs, supers' },
  staff_10: { points: 10, label: '10–24 staff' },
  staff_25: { points: 15, label: '25–49 staff' },
  staff_50: { points: 20, label: '50–249 staff' },
  staff_250: { points: 15, label: '250+ staff' },
  staff_tiny: { points: -5, label: '1–4 staff' },
  many_contacts: { points: 5, label: '5+ contacts' },
  lots_of_contacts: { points: 10, label: '10+ contacts' },
  roofing_category: { points: 10, label: 'Listed as a roofer' },
  builder_category: { points: 3, label: 'Listed as a builder' },
  roofing_only: { points: 8, label: 'Roofing only' },
  home_services: { points: -4, label: 'Home services too' },
  says_residential: { points: -15, label: 'Sounds homes-only' },
  other_trade: { points: -15, label: 'Mainly another trade' },
  on_linkedin: { points: 5, label: 'Team on LinkedIn' },
} as const

export type FitReason = keyof typeof FIT_REASONS

/** Scores from here up are Strong, and from POSSIBLE up to it Possible. */
export const STRONG = 45
export const POSSIBLE = 20

const COMMERCIAL = /\b(commercial|industrial)\b/i
const FLAT = /\b(flat[- ]?roof(s|ing)?|low[- ]slope|tpo|epdm|pvc|single[- ]ply|built[- ]up|modified bitumen|mod[- ]bit|membranes?)\b/i
const COATINGS = /\b(coatings?|silicone|elastomeric|spray[- ]?foam|spf|waterproofing|roof restoration)\b/i
/** In a website name the words run together, so only long, unmistakable ones count there. */
const DOMAIN_COMMERCIAL = /(commercial|industrial)/
const DOMAIN_FLAT = /(flatroof|lowslope|singleply)/
const DOMAIN_COATINGS = /(coating|sprayfoam|waterproof)/
const RESIDENTIAL = /\b(home|homes|residential|exteriors?|remodel(ing|ers?)?|handyman|storm|kitchen|bath|renovations?)\b/i
const DOMAIN_RESIDENTIAL = /(homes?|residential|exterior|remodel|handyman|storm)/
const COMMERCIAL_TITLE = /commercial/i
const CREW_TITLE = /(estimat|project manager|superintendent|foreman|operations)/i

const ROOFING_CATEGORIES = new Set(['roofing contractor', 'sheet metal contractor', 'waterproofing service', 'roofing supply store'])
const BUILDER_CATEGORIES = new Set(['general contractor', 'construction company', 'contractor', 'building firm', 'metal construction company', 'building restoration service'])
const HOME_CATEGORIES = new Set([
  'remodeler', 'kitchen remodeler', 'bathroom remodeler', 'handyman/handywoman/handyperson', 'home builder', 'custom home builder', 'siding contractor',
  'gutter cleaning service', 'gutter service', 'window installation service', 'deck builder', 'fence contractor', 'painter', 'painting',
  'landscaper', 'pool cleaning service', 'house cleaning service', 'interior construction contractor', 'carpenter', 'property maintenance',
])
const OTHER_TRADE_CATEGORIES = /(hvac|air conditioning|plumb|electric|solar|pest|septic|chimney|water damage|fire damage|insulation|concrete|masonry)/
const HOME_SERVICES = new Set(['siding', 'gutters', 'windows_doors', 'remodeling', 'painting', 'fencing_decks', 'flooring', 'landscaping', 'handyman', 'pool', 'cleaning'])

export function tierFor(score: number): FitTier {
  return score >= STRONG ? 'strong' : score >= POSSIBLE ? 'possible' : 'unlikely'
}

/** The guess: 0 to 100, its tier, and the reasons behind it (biggest first). */
export function scoreFit(input: FitInput): { score: number; fit: FitTier; reasons: FitReason[] } {
  const reasons: FitReason[] = []
  const name = input.name ?? ''
  const domain = (input.domain ?? '').toLowerCase().split('.')[0]
  const text = `${name} ${input.category ?? ''} ${input.services.join(' ').replace(/_/g, ' ')}`

  if (COMMERCIAL.test(text) || DOMAIN_COMMERCIAL.test(domain)) reasons.push('says_commercial')
  if (FLAT.test(name) || DOMAIN_FLAT.test(domain)) reasons.push('says_flat')
  if (COATINGS.test(name) || DOMAIN_COATINGS.test(domain)) reasons.push('says_coatings')
  if (input.positions.some((p) => COMMERCIAL_TITLE.test(p))) reasons.push('commercial_title')
  else if (input.positions.some((p) => CREW_TITLE.test(p))) reasons.push('crew_titles')

  const e = input.employees
  if (e != null && e > 0) {
    if (e >= 250) reasons.push('staff_250')
    else if (e >= 50) reasons.push('staff_50')
    else if (e >= 25) reasons.push('staff_25')
    else if (e >= 10) reasons.push('staff_10')
    else if (e <= 4) reasons.push('staff_tiny')
  }
  if (input.contacts >= 10) reasons.push('lots_of_contacts')
  else if (input.contacts >= 5) reasons.push('many_contacts')

  const category = (input.category ?? '').toLowerCase()
  const trade = (input.homeTrade ?? '').toLowerCase()
  if (ROOFING_CATEGORIES.has(category)) reasons.push('roofing_category')
  else if (BUILDER_CATEGORIES.has(category)) reasons.push('builder_category')
  if (OTHER_TRADE_CATEGORIES.test(category) || ['hvac', 'plumbing', 'electrical'].includes(trade)) reasons.push('other_trade')

  const services = new Set(input.services.map((s) => s.toLowerCase()))
  const homeServices = [...services].filter((s) => HOME_SERVICES.has(s)).length
  if (services.size === 1 && services.has('roofing')) reasons.push('roofing_only')
  if (homeServices >= 1 || HOME_CATEGORIES.has(category)) reasons.push('home_services')
  if (RESIDENTIAL.test(name) || DOMAIN_RESIDENTIAL.test(domain)) reasons.push('says_residential')
  if (input.linkedinMatched > 0) reasons.push('on_linkedin')

  let score = 0
  // Saying it in the name counts once in full; a second kind of wording adds a little more.
  const words = reasons.filter((r) => r === 'says_commercial' || r === 'says_flat' || r === 'says_coatings').map((r) => FIT_REASONS[r].points)
  if (words.length) score += Math.max(...words) + 10 * (words.length - 1)
  for (const r of reasons) {
    if (r === 'says_commercial' || r === 'says_flat' || r === 'says_coatings') continue
    // Each home service takes away a little, up to 15 in all; a home-services category counts as three.
    if (r === 'home_services') score -= Math.min(15, 4 * Math.max(homeServices, HOME_CATEGORIES.has(category) ? 3 : 0))
    else score += FIT_REASONS[r].points
  }
  score = Math.max(0, Math.min(100, Math.round(score)))
  const order = (r: FitReason) => -Math.abs(r === 'home_services' ? 4 * homeServices : FIT_REASONS[r].points)
  return { score, fit: tierFor(score), reasons: [...reasons].sort((a, b) => order(a) - order(b)) }
}
