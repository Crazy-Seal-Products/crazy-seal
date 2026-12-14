/**
 * The onboarding's editable content: the portal's welcome video, kept on
 * accelerator_program (065) and edited in Admin > Contractors > Training.
 * Plain module: the admin editor and the portal use the same checks.
 */

// ─── The welcome video ──────────────────────────────────────────────────────

/**
 * The welcome video staff uploaded. Null: "coming soon". Only a video file
 * (an upload), never a YouTube or Vimeo link: the portal has to see how much
 * of it each person played, since half of it opens their portal
 * (src/lib/onboarding/intro.ts).
 */
export interface IntroVideo {
  url: string
  title: string
  /** A picture to show before it plays (optional). */
  poster: string | null
  /** Its length in seconds, read from the file when staff saved it (null when it couldn't be read). */
  duration: number | null
  updatedAt: string | null
  updatedBy: string | null
}

/** What the portal gets about the video: never who saved it (a staff name or email). */
export type PortalIntroVideo = Pick<IntroVideo, 'url' | 'title' | 'poster' | 'duration'>

export function portalVideo(video: IntroVideo | null): PortalIntroVideo | null {
  return video ? { url: video.url, title: video.title, poster: video.poster, duration: video.duration } : null
}

export const INTRO_VIDEO_TITLE = 'Welcome to the Crazy Seal dealer portal'

/** Half of the video, played (not skipped past), opens the portal. */
export const INTRO_WATCH_SHARE = 0.5

/** A video length the portal believes: 5 seconds to 2 hours. */
export function introDuration(raw: unknown): number | null {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN
  return Number.isFinite(n) && n >= 5 && n <= 7200 ? Math.round(n * 10) / 10 : null
}

// MP4 and WebM play on every phone and browser; MOV (an iPhone's own format) doesn't, so it's refused here as at upload.
const FILE_TYPES = /\.(mp4|m4v|webm)$/i

/** The welcome video's file link (an upload, on a secure link), or null for anything else. */
export function introVideoFile(raw: string | null | undefined): string | null {
  const text = (raw ?? '').trim()
  if (!text) return null
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || !FILE_TYPES.test(url.pathname)) return null
  return url.toString()
}

export function normalizeIntroVideo(raw: unknown): IntroVideo | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const url = introVideoFile(typeof r.url === 'string' ? r.url : null)
  if (!url) return null
  const poster = typeof r.poster === 'string' && /^https:\/\//.test(r.poster.trim()) ? r.poster.trim() : null
  const title = typeof r.title === 'string' && r.title.trim() ? r.title.trim().slice(0, 120) : INTRO_VIDEO_TITLE
  return {
    url,
    title,
    poster,
    duration: introDuration(r.duration),
    updatedAt: typeof r.updated_at === 'string' ? r.updated_at : null,
    updatedBy: typeof r.updated_by === 'string' ? r.updated_by : null,
  }
}

/**
 * Seconds of a video element actually played: its played ranges added up, so
 * skipping ahead doesn't count, and watching a part twice counts it once.
 */
export function playedSeconds(played: { length: number; start(i: number): number; end(i: number): number } | null | undefined): number {
  if (!played) return 0
  let total = 0
  for (let i = 0; i < played.length; i++) total += Math.max(0, played.end(i) - played.start(i))
  return total
}
