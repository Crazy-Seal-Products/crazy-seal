/**
 * The onboarding's editable content: the portal's welcome video, kept on
 * accelerator_program (065) and edited in Admin > Contractors > Training.
 * Plain module: the admin editor and the portal use the same checks.
 */

// ─── The welcome video ──────────────────────────────────────────────────────

/**
 * The welcome video staff uploaded. Null: "coming soon". Only a video file
 * (an upload) with its length, never a YouTube or Vimeo link: the portal has
 * to see how much of it each person played, since a quarter of it opens
 * their portal (src/lib/onboarding/intro.ts), and the server checks that
 * quarter against the length saved here. A file whose length couldn't be read isn't
 * used (admin can't save one), so nobody can be held on the welcome page by a
 * player that never knows the length.
 */
export interface IntroVideo {
  url: string
  title: string
  /** A picture to show before it plays (optional). */
  poster: string | null
  /** Its length in seconds, read from the file when staff saved it. */
  duration: number
  updatedAt: string | null
  updatedBy: string | null
}

/** What the portal gets about the video: never who saved it (a staff name or email). */
export type PortalIntroVideo = Pick<IntroVideo, 'url' | 'title' | 'poster' | 'duration'>

export function portalVideo(video: IntroVideo | null): PortalIntroVideo | null {
  return video ? { url: video.url, title: video.title, poster: video.poster, duration: video.duration } : null
}

export const INTRO_VIDEO_TITLE = 'Welcome to the Crazy Seal dealer portal'

/**
 * A quarter of the video, played (not skipped past), opens the portal. The
 * user, 2026-12-14: "I think they'll get the point by 25%" (it was half).
 * The player (TrackedVideo), the welcome page's bar and the server's check
 * (finishIntroVideo) all read this one number.
 */
export const INTRO_WATCH_SHARE = 0.25

/** A video length the portal believes: 5 seconds to 2 hours. */
export function introDuration(raw: unknown): number | null {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN
  return Number.isFinite(n) && n >= 5 && n <= 7200 ? Math.round(n * 10) / 10 : null
}

// An MP4 (H.264) plays on every phone and browser. WebM doesn't play on older iPhones, and MOV (an iPhone's own
// format) or an HEVC MP4 fails in some browsers: MOV is refused here as at upload, and admin suggests H.264 MP4.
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
  const duration = introDuration(r.duration)
  if (!url || !duration) return null
  const poster = typeof r.poster === 'string' && /^https:\/\//.test(r.poster.trim()) ? r.poster.trim() : null
  const title = typeof r.title === 'string' && r.title.trim() ? r.title.trim().slice(0, 120) : INTRO_VIDEO_TITLE
  return {
    url,
    title,
    poster,
    duration,
    updatedAt: typeof r.updated_at === 'string' ? r.updated_at : null,
    updatedBy: typeof r.updated_by === 'string' ? r.updated_by : null,
  }
}

type Ranges = { length: number; start(i: number): number; end(i: number): number }

/** A video element's played ranges, as [start, end] pairs in seconds. */
export function rangesOf(played: Ranges | null | undefined): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; played && i < played.length; i++) out.push([played.start(i), played.end(i)])
  return out
}

/**
 * Seconds of the video actually played: the played ranges joined up, so
 * skipping ahead doesn't count and a part watched twice counts once. It takes
 * ranges from before a reload of the video too (a reload clears the player's
 * own), joined with today's so nothing is counted twice.
 */
export function playedSeconds(played: Ranges | [number, number][] | null | undefined): number {
  const ranges = (Array.isArray(played) ? [...played] : rangesOf(played)).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])
  let total = 0
  let end = -Infinity
  for (const [a, b] of ranges) {
    if (b <= end) continue
    total += b - Math.max(a, end)
    end = b
  }
  return total
}
