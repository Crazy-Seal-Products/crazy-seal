/**
 * What the site chat does with the answer to reopening a saved chat
 * (GET /api/assistant/chat/): only "no such chat" (403/404) means the saved
 * chat is gone and is forgotten. A rate limit (429) or a server problem keeps
 * it, so a busy moment, or someone else on the same connection, never wipes a
 * customer's chat and the team's replies in it.
 */
export function reopenOutcome(status: number): 'show' | 'forget' | 'keep' {
  if (status >= 200 && status < 300) return 'show'
  if (status === 403 || status === 404) return 'forget'
  return 'keep'
}
