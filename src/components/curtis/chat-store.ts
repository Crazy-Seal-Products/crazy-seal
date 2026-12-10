/**
 * Which chat a tab carries on with (sessionStorage, per staff member), and when it was last used.
 * A chat left alone for FRESH_AFTER_MS starts fresh: the panel opens empty, with the suggestions,
 * instead of on yesterday's conversation. The old chat stays in the database (and its tickets under
 * My tickets); only this tab forgets it.
 */

/** How long a chat can sit unused before the panel starts a new one. */
export const FRESH_AFTER_MS = 2 * 60 * 60 * 1000

export interface StoredChat {
  id: string
  /** Last used (a message sent or answered), in ms since the epoch. */
  at: number
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const keyFor = (email: string) => `cs_curtis:${email}`

/** The chat to bring back, or null when there is none, it can't be read, or it has sat too long. */
export function readChat(storage: Store | null, email: string, now = Date.now()): StoredChat | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(keyFor(email))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredChat>
    if (typeof parsed?.id === 'string' && parsed.id && typeof parsed.at === 'number' && isFresh(parsed.at, now)) {
      return { id: parsed.id, at: parsed.at }
    }
    storage.removeItem(keyFor(email))
    return null
  } catch {
    // Blocked storage, or something else in the slot (an older format): start fresh.
    try {
      storage.removeItem(keyFor(email))
    } catch {}
    return null
  }
}

/** Remembers the chat as used now (null forgets it). */
export function saveChat(storage: Store | null, email: string, id: string | null, now = Date.now()): void {
  if (!storage) return
  try {
    if (id) storage.setItem(keyFor(email), JSON.stringify({ id, at: now } satisfies StoredChat))
    else storage.removeItem(keyFor(email))
  } catch {
    // Blocked storage: the chat just won't come back after a reload.
  }
}

/** Whether a chat last used at `at` is still the one to show. */
export function isFresh(at: number, now = Date.now()): boolean {
  return now - at < FRESH_AFTER_MS
}

/** sessionStorage, or null where the browser blocks it. */
export function sessionStore(): Store | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}
