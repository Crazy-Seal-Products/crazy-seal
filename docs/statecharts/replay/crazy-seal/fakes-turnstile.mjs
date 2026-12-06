// src/lib/turnstile.ts for the portal replays: the bot check passes (pro-signup-guard.test.mjs
// replays the real one). Lets a replay run a route as production does (NODE_ENV=production) without
// a Cloudflare token.
export async function verifyTurnstile() {
  return true
}
export async function passesTurnstile() {
  return true
}
