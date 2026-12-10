/**
 * A contractor asking Crazy Seal's design team for more than the brand studio
 * does (a new or cleaned-up logo, colors matched to their trucks, a custom
 * piece). It goes in as a support ticket through the portal's own Support
 * form (POST /api/pro/support/, kind "dealer_support", which emails the team
 * as it arrives), so the reply shows in their Support page and by email.
 * Plain module: the brand studio's form builds the ticket with it.
 */

export interface DesignRequestDetails {
  name: string
  email: string
  phone: string
  idea: string
}

export const DESIGN_IDEA_MAX = 2000

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** What's missing or wrong in the form, in plain words; null when it can be sent. */
export function designRequestProblem(d: DesignRequestDetails): string | null {
  if (!d.name.trim()) return 'Add your name, so our designers know who to ask for.'
  if (!EMAIL.test(d.email.trim())) return 'Add an email we can reach you at.'
  if (!d.idea.trim()) return 'Tell us a little about what you have in mind.'
  if (d.idea.trim().length > DESIGN_IDEA_MAX) return `Keep it under ${DESIGN_IDEA_MAX} characters. You can send more once our team replies.`
  return null
}

/** The ticket the Support form takes: its kind, a title naming the company, and every detail in the message. */
export function designRequestTicket(
  d: DesignRequestDetails,
  company: { name: string; segment: 'rv' | 'commercial'; slug: string; listed: boolean },
): { kind: 'dealer_support'; subject: string; body: string } {
  const lines = [
    `Custom design request from the brand studio, for ${company.name}.`,
    '',
    d.idea.trim(),
    '',
    'How to reach them:',
    `Name: ${d.name.trim()}`,
    `Email: ${d.email.trim()}`,
    `Phone: ${d.phone.trim() || 'not given'}`,
    '',
    `Company: ${company.name} (${company.segment === 'rv' ? 'RV roofing' : 'Commercial roofing'})`,
    `Their page: ${company.listed ? `https://crazyseal.com/contractor/${company.slug}/` : `not public yet (/contractor/${company.slug}/)`}`,
  ]
  return { kind: 'dealer_support', subject: `Custom design request: ${company.name}`.slice(0, 150), body: lines.join('\n').slice(0, 4000) }
}
