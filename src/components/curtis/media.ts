/**
 * What this browser can record, and in which format. Pure functions of a
 * small description of the browser (MediaEnv), so each browser's path is
 * unit-tested (tests/agent/media.test.mjs) without one; browserEnv() reads
 * the real one.
 *
 * - Screen: getDisplayMedia + MediaRecorder. Desktop Chrome, Edge, Firefox
 *   and Safari (13+). Not iPhone or iPad Safari, and not Android browsers,
 *   which either lack getDisplayMedia or have one that always fails.
 * - Camera: getUserMedia + MediaRecorder. Phones and tablets (iOS 14.5+,
 *   Android Chrome), and desktops with a camera.
 * - Pick a file: <input type="file" accept="video/*">. Every browser. On an
 *   iPhone or iPad it also offers "Take Video", and it's how someone attaches
 *   a recording made with Control Center's Screen Recording.
 *
 * Format: MP4 (H.264) where the recorder can make it, because it plays
 * everywhere, iPhones included; otherwise WebM (Firefox, older Chrome),
 * which plays on desktop browsers and recent iPhones.
 */

export interface MediaEnv {
  userAgent: string
  /** navigator.maxTouchPoints: iPadOS reports a Mac user agent but has touch. */
  maxTouchPoints: number
  hasGetDisplayMedia: boolean
  hasGetUserMedia: boolean
  hasMediaRecorder: boolean
  /** MediaRecorder.isTypeSupported. */
  isTypeSupported: (mime: string) => boolean
  /** A secure page (https or localhost): browsers only allow capture there. */
  secure: boolean
}

export type Platform = 'ios' | 'android' | 'desktop'

export interface RecordOptions {
  platform: Platform
  /** Record the screen (desktop). */
  screen: boolean
  /** Record with the camera in the page. */
  camera: boolean
  /** Choose a video file, or take one with the phone's camera app. Always true. */
  pickFile: true
  /** The format the in-page recorder will use, or null when it can't record. */
  mime: string | null
  /** A short reason when neither screen nor camera recording is possible. */
  why: string | null
}

export function platformOf(env: Pick<MediaEnv, 'userAgent' | 'maxTouchPoints'>): Platform {
  const ua = env.userAgent
  if (/iPhone|iPad|iPod/.test(ua)) return 'ios'
  // iPadOS 13+ asks for desktop sites: a Mac user agent, but a touch screen.
  if (/Macintosh/.test(ua) && env.maxTouchPoints > 1) return 'ios'
  if (/Android/.test(ua)) return 'android'
  return 'desktop'
}

/** Recorder formats, best first. Codec strings are the ones browsers recognise. */
export const RECORDER_TYPES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1,opus',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
] as const

/** The first format the recorder supports, or null. A browser that throws on the question supports none. */
export function pickRecorderType(isTypeSupported: (mime: string) => boolean): string | null {
  for (const type of RECORDER_TYPES) {
    try {
      if (isTypeSupported(type)) return type
    } catch {
      return null
    }
  }
  return null
}

export function recordOptions(env: MediaEnv): RecordOptions {
  const platform = platformOf(env)
  const mime = env.hasMediaRecorder ? pickRecorderType(env.isTypeSupported) : null
  const canRecord = env.secure && env.hasMediaRecorder && mime !== null
  const screen = canRecord && platform === 'desktop' && env.hasGetDisplayMedia
  const camera = canRecord && env.hasGetUserMedia
  let why: string | null = null
  if (!screen && !camera) {
    why = !env.secure
      ? 'This page isn’t secure, so the browser won’t record. Choose a video instead.'
      : !env.hasMediaRecorder || !mime
        ? 'This browser can’t record in the page. Take or choose a video instead.'
        : 'This browser can’t reach a camera or the screen. Take or choose a video instead.'
  }
  return { platform, screen, camera, pickFile: true, mime, why }
}

/** The real browser, read when needed (client only). */
export function browserEnv(): MediaEnv {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined
  const md = nav?.mediaDevices
  const MR = typeof window !== 'undefined' ? (window as unknown as { MediaRecorder?: { isTypeSupported?: (t: string) => boolean } }).MediaRecorder : undefined
  return {
    userAgent: nav?.userAgent ?? '',
    maxTouchPoints: nav?.maxTouchPoints ?? 0,
    hasGetDisplayMedia: typeof md?.getDisplayMedia === 'function',
    hasGetUserMedia: typeof md?.getUserMedia === 'function',
    hasMediaRecorder: typeof MR === 'function',
    isTypeSupported: (t) => (typeof MR?.isTypeSupported === 'function' ? MR.isTypeSupported(t) : false),
    secure: typeof window !== 'undefined' ? window.isSecureContext : false,
  }
}

/** The plain type to upload a recording as: "video/webm;codecs=vp9" → "video/webm". */
export function baseType(mime: string): string {
  return mime.split(';')[0].trim().toLowerCase()
}

/** Bits per second for a recording: enough for readable text on a screen, small enough for 3 minutes on a phone's connection. */
export function bitrateFor(source: 'screen' | 'camera'): number {
  return source === 'screen' ? 2_500_000 : 2_000_000
}

/** A plain message for why capture failed, from the error the browser threw. */
/** What the admin pages' Permissions-Policy turns on for recording (next.config.ts). */
export const CAPTURE_FEATURES = ['camera', 'microphone', 'display-capture'] as const
export type CaptureFeature = (typeof CAPTURE_FEATURES)[number]

type PolicyApi = { allowsFeature(feature: string): boolean; features?(): string[] }

/**
 * Whether this page's Permissions-Policy lets it use a capture feature. The
 * policy is fixed when a page loads: an admin page reached by an in-app
 * navigation (signing in redirects that way) keeps the policy of the page it
 * started on, where the camera and microphone are off. Null where the browser
 * can't say (Safari and Firefox have no such API) or doesn't know the feature.
 */
export function policyAllows(doc: unknown, feature: CaptureFeature): boolean | null {
  // Not in TypeScript's DOM types: document.permissionsPolicy (newer) and document.featurePolicy (Chromium).
  const d = doc as { permissionsPolicy?: PolicyApi; featurePolicy?: PolicyApi } | null | undefined
  const api = d?.permissionsPolicy ?? d?.featurePolicy
  if (!api || typeof api.allowsFeature !== 'function') return null
  try {
    if (typeof api.features === 'function' && !api.features().includes(feature)) return null
    return api.allowsFeature(feature)
  } catch {
    return null
  }
}

/**
 * Whether an admin page should reload itself so the admin's Permissions-Policy applies to it: the
 * browser loaded it as another page (sign-in, a public page) and it was reached by an in-app
 * navigation. `loadedAs` is the path the page was loaded at (the navigation entry, which in-app
 * navigations don't change); `blocked` is whether the browser reports capture as blocked (null:
 * it can't say, as in Safari and Firefox, so reload to be safe). Once reloaded the page was loaded
 * as an admin page, so this can't loop.
 */
export function needsPolicyReload(loadedAs: string | null, blocked: boolean | null): boolean {
  if (!loadedAs || loadedAs.startsWith('/portal/admin')) return false
  return blocked !== false
}

/**
 * The contractor portal's needsPolicyReload (PortalCurtis.tsx): every /portal/ page allows the
 * microphone, for Crazy Curtis's voice button (next.config.ts), but a portal page reached by an
 * in-app navigation from another page (a public page's link to sign in, the Pro Hub's sign-in)
 * keeps that page's microphone-off policy until it reloads. `here` is the page's path now: only a
 * portal page reloads, so after one reload it was loaded as itself and this can't loop. `blocked`
 * is policyAllows(document, 'microphone') === false, or null when the browser can't say.
 */
export function needsPortalMicReload(loadedAs: string | null, here: string, blocked: boolean | null): boolean {
  const portal = (path: string) => path === '/portal' || path.startsWith('/portal/')
  if (!loadedAs || portal(loadedAs) || !portal(here)) return false
  return blocked !== false
}

/** policyAllows() for every capture feature, as one answer: blocked, allowed, or unknown (null). */
export function captureBlocked(doc: unknown): boolean | null {
  const answers = CAPTURE_FEATURES.map((f) => policyAllows(doc, f))
  if (answers.includes(false)) return true
  return answers.every((a) => a === null) ? null : false
}

const RELOAD = 'This page has to be reloaded before it can record. Reload it and try again.'

/**
 * A capture error in plain words. `policy` is policyAllows() for the feature:
 * false means the page itself blocks it (reloading fixes that); null means the
 * browser can't say, so reloading is suggested as well.
 */
export function captureError(err: unknown, source: 'screen' | 'camera' | 'mic', policy: boolean | null = true): string {
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : ''
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    if (policy === false) return source === 'mic' ? `The microphone was blocked, so this recording has no sound. ${RELOAD}` : RELOAD
    const orReload = policy === null ? ' If you just signed in, reload the page first.' : ''
    return source === 'screen'
      ? `Screen recording was blocked or cancelled. Try again, and pick a tab, window or screen to share.${orReload}`
      : source === 'mic'
        ? `The microphone was blocked, so this recording has no sound. Allow the microphone in your browser’s settings to add your voice.${orReload}`
        : `The camera was blocked. Allow the camera for this site in your browser’s settings, or choose a video instead.${orReload}`
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') {
    return source === 'mic' ? 'No microphone was found, so this recording has no sound.' : 'No camera was found. Choose a video instead.'
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Another app is using the camera or microphone. Close it and try again.'
  }
  if (name === 'AbortError') return 'The recording was cancelled.'
  return 'The recording couldn’t start. Try again, or choose a video instead.'
}
