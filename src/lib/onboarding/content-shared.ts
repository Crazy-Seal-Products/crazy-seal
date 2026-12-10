/**
 * The onboarding's editable content: the portal's welcome video, kept on
 * accelerator_program (065) and edited in Admin > Contractors > Training.
 * Plain module: the admin editor and the portal use the same checks.
 */

// ─── The welcome video ──────────────────────────────────────────────────────

/** The welcome video staff added: a YouTube or Vimeo link, or an uploaded file. Null: "coming soon". */
export interface IntroVideo {
  url: string
  title: string
  /** A picture to show before it plays (optional). */
  poster: string | null
  updatedAt: string | null
  updatedBy: string | null
}

/** What the portal gets about the video: never who saved it (a staff name or email). */
export type PortalIntroVideo = Pick<IntroVideo, 'url' | 'title' | 'poster'>

export function portalVideo(video: IntroVideo | null): PortalIntroVideo | null {
  return video ? { url: video.url, title: video.title, poster: video.poster } : null
}

export const INTRO_VIDEO_TITLE = 'Welcome to the Crazy Seal dealer portal'

export type VideoSource = { kind: 'youtube'; id: string } | { kind: 'vimeo'; id: string } | { kind: 'file'; src: string }

// MP4 and WebM play on every phone and browser; MOV (an iPhone's own format) doesn't, so it's refused here as at upload.
const FILE_TYPES = /\.(mp4|m4v|webm)$/i

/**
 * What a video link plays: a YouTube or Vimeo video by its id, or a video
 * file on a secure link (an upload). Null for anything else.
 */
export function parseVideo(raw: string | null | undefined): VideoSource | null {
  const text = (raw ?? '').trim()
  if (!text) return null
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  const host = url.hostname.replace(/^(www|m)\./, '').toLowerCase()
  const id = (s: string | null | undefined) => (s && /^[A-Za-z0-9_-]{6,20}$/.test(s) ? s : null)
  if (host === 'youtu.be') {
    const v = id(url.pathname.split('/')[1])
    return v ? { kind: 'youtube', id: v } : null
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const [, first, second] = url.pathname.split('/')
    const v = id(first === 'watch' || !first ? url.searchParams.get('v') : ['embed', 'shorts', 'live', 'v'].includes(first) ? second : null)
    return v ? { kind: 'youtube', id: v } : null
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const v = url.pathname.split('/').find((part) => /^\d{5,12}$/.test(part))
    return v ? { kind: 'vimeo', id: v } : null
  }
  if (FILE_TYPES.test(url.pathname)) return { kind: 'file', src: url.toString() }
  return null
}

export function normalizeIntroVideo(raw: unknown): IntroVideo | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const url = typeof r.url === 'string' ? r.url.trim() : ''
  if (!parseVideo(url)) return null
  const poster = typeof r.poster === 'string' && /^https:\/\//.test(r.poster.trim()) ? r.poster.trim() : null
  const title = typeof r.title === 'string' && r.title.trim() ? r.title.trim().slice(0, 120) : INTRO_VIDEO_TITLE
  return {
    url,
    title,
    poster,
    updatedAt: typeof r.updated_at === 'string' ? r.updated_at : null,
    updatedBy: typeof r.updated_by === 'string' ? r.updated_by : null,
  }
}
