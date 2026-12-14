import { FRESH_AFTER_MS } from '../chat-store'
import { cleanWork, type WorkItem } from '@/lib/agent/live/work'

/**
 * Which Curtis Live conversation a tab carries on with, and its work board
 * (sessionStorage, per staff member). Like the support Curtis's chat
 * (../chat-store.ts): left unused for FRESH_AFTER_MS it starts fresh. What was
 * saved, sent or logged stays in the admin either way; only the board forgets it.
 */

export interface StoredLive {
  id: string | null
  at: number
  work: WorkItem[]
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const keyFor = (email: string) => `cs_curtis_live:${email}`

export function readLive(storage: Store | null, email: string, now = Date.now()): StoredLive | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(keyFor(email))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredLive>
    if (typeof parsed?.at === 'number' && now - parsed.at < FRESH_AFTER_MS) {
      return { id: typeof parsed.id === 'string' && parsed.id ? parsed.id : null, at: parsed.at, work: cleanWorkForBoard(parsed.work) }
    }
    storage.removeItem(keyFor(email))
    return null
  } catch {
    try {
      storage.removeItem(keyFor(email))
    } catch {}
    return null
  }
}

export function saveLive(storage: Store | null, email: string, value: { id: string | null; work: WorkItem[] } | null, now = Date.now()): void {
  if (!storage) return
  try {
    // Record lookups are only for this visit. Never restore a customer's details from a stale permission check.
    const work = value?.work.filter((w) => !('rows' in w)) ?? []
    if (value && (value.id || work.length)) storage.setItem(keyFor(email), JSON.stringify({ id: value.id, at: now, work } satisfies StoredLive))
    else storage.removeItem(keyFor(email))
  } catch {
    // Blocked or full storage: the board just won't come back after a reload.
  }
}

/**
 * The board as stored: cleaned like anything sent to the server, but keeping
 * what only the board shows (the kit and price, what's missing, links), which
 * cleanWork drops because the server works it out again.
 */
function cleanWorkForBoard(raw: unknown): WorkItem[] {
  const cleaned = cleanWork(raw).filter((w) => !('rows' in w))
  const byId = new Map((Array.isArray(raw) ? raw : []).map((r) => [(r as { id?: unknown })?.id, r as Record<string, unknown>]))
  return cleaned.map((w) => {
    const r = byId.get(w.id)
    if (!r) return w
    if (w.kind === 'quote') {
      return {
        ...w,
        preview: r.preview && typeof r.preview === 'object' ? (r.preview as typeof w.preview) : null,
        missing: Array.isArray(r.missing) ? (r.missing.filter((m) => typeof m === 'string') as string[]) : [],
        problem: typeof r.problem === 'string' ? r.problem : null,
      }
    }
    if (w.kind === 'log') {
      const about = (r.about ?? {}) as Record<string, unknown>
      return { ...w, about: { ...w.about, href: typeof about.href === 'string' && about.href.startsWith('/portal/admin/') ? about.href : null } }
    }
    return w
  })
}
