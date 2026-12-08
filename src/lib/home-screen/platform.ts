/**
 * How this phone, tablet or computer can put Crazy Seal on its home screen (or desktop, or Dock).
 * Pure: the browser facts go in (the hook in src/components/home-screen reads them), so each case is
 * unit-tested against real browsers' user agents (tests/home-screen/platform.test.mjs).
 *
 * - Android Chrome, Edge and Samsung Internet, and Chrome and Edge on a computer, offer the browser's
 *   own one-tap install (the `beforeinstallprompt` event): `one-tap`.
 * - iPhone and iPad never do: Share, then Add to Home Screen. Safari always can; since iOS 16.4
 *   Chrome, Edge and Firefox can too, from their own Share button. Browsers inside other apps
 *   (Facebook, Instagram, the Google app, Gmail's) can't: `needsSafari` (Android: browser `in-app`).
 * - Android browsers that didn't offer the one tap, and Chrome, Edge or Safari on a computer: steps
 *   through the browser's menu.
 * - Anything else (Firefox on a computer, say) can't install a web app: `none`, and the menu item hides.
 */

export type IosBrowser = 'safari' | 'chrome' | 'edge' | 'firefox' | 'other'
/** 'in-app': a link opened inside another app (Facebook, Gmail…), whose browser can't install; open it in Chrome. */
export type AndroidBrowser = 'chrome' | 'samsung' | 'edge' | 'firefox' | 'other' | 'in-app'
export type DesktopBrowser = 'chrome' | 'edge' | 'safari'

export type HomeScreenWay =
  /** Running as the home screen app now. */
  | { kind: 'installed' }
  /** The browser's own install prompt is ready: one tap. */
  | { kind: 'one-tap'; touch: boolean }
  /** iPhone or iPad. `needsSafari`: this browser can't add to the home screen; open the page in Safari. */
  | { kind: 'ios'; device: 'iphone' | 'ipad'; browser: IosBrowser; needsSafari: boolean }
  | { kind: 'android'; browser: AndroidBrowser }
  | { kind: 'desktop'; browser: DesktopBrowser }
  | { kind: 'none' }

export interface DeviceFacts {
  userAgent: string
  /** navigator.platform: an iPad asking for desktop sites says "MacIntel". */
  platform?: string
  /** navigator.maxTouchPoints: how that iPad gives itself away (a Mac has none). */
  maxTouchPoints?: number
  /** The main pointer is a finger ((pointer: coarse)): an Android tablet asking for desktop sites says Linux. */
  coarse?: boolean
}

export interface BrowserFacts extends DeviceFacts {
  /** Open as the home screen app: display-mode standalone (or fullscreen, minimal-ui), or navigator.standalone on iOS. */
  standalone: boolean
  /** The browser handed us its install prompt (beforeinstallprompt). */
  canPrompt: boolean
}

type Os = { os: 'ios'; device: 'iphone' | 'ipad'; version: number | null } | { os: 'android' } | { os: 'desktop' } | { os: 'other' }

function detectOs({ userAgent: ua, platform = '', maxTouchPoints = 0 }: DeviceFacts): Os {
  const ios = /\b(iPhone|iPod|iPad)\b/.exec(ua)
  if (ios) {
    const v = /\bOS (\d+)[_.](\d+)/.exec(ua)
    return { os: 'ios', device: ios[1] === 'iPad' ? 'ipad' : 'iphone', version: v ? Number(v[1]) + Number(v[2]) / 100 : null }
  }
  // iPadOS 13+ asks for desktop sites by default and calls itself a Mac; a Mac has no touch screen.
  if (/\bMacintosh\b/.test(ua) && (platform === 'MacIntel' || platform === '') && maxTouchPoints > 1) return { os: 'ios', device: 'ipad', version: null }
  if (/\bAndroid\b/.test(ua)) return { os: 'android' }
  if (/\b(Windows NT|Macintosh|CrOS|X11|Linux x86_64)\b/.test(ua)) return { os: 'desktop' }
  return { os: 'other' }
}

/** A phone or tablet (where the pop-up appears), not a computer. */
export function isPhoneOrTablet(d: DeviceFacts): boolean {
  const { os } = detectOs(d)
  if (os === 'ios' || os === 'android') return true
  // Chrome on a big Android tablet (or a Chromebook used as one) asks for desktop sites and says
  // Linux or CrOS; its finger-first screen gives it away. Windows touch laptops stay computers.
  if (os === 'desktop') return Boolean(d.coarse) && /\b(X11; Linux|CrOS)\b/.test(d.userAgent)
  return os === 'other' && /\b(Mobi|Tablet)\b/i.test(d.userAgent)
}

/** An iPhone or iPad, whose home screen apps keep their own sign-in, apart from Safari's. */
export function isAppleMobile(d: DeviceFacts): boolean {
  return detectOs(d).os === 'ios'
}

/** In-app browsers: links opened inside Facebook, Instagram, the Google app, Gmail and the like. */
const IN_APP = /\b(FBAN|FBAV|FB_IAB|Instagram|GSA|Line|Snapchat|Twitter|LinkedInApp|Pinterest|MicroMessenger)\b/

function iosBrowser(ua: string): { browser: IosBrowser; inApp: boolean } {
  if (IN_APP.test(ua)) return { browser: 'other', inApp: true }
  if (/\bCriOS\//.test(ua)) return { browser: 'chrome', inApp: false }
  if (/\bEdgiOS\//.test(ua)) return { browser: 'edge', inApp: false }
  if (/\bFxiOS\//.test(ua)) return { browser: 'firefox', inApp: false }
  // Safari says "Version/… Mobile/… Safari/…"; an app's built-in browser usually leaves out "Safari/".
  if (/\bSafari\//.test(ua) && /\bVersion\//.test(ua) && !/\b(OPiOS|YaBrowser|DuckDuckGo|Ddg)\//.test(ua)) return { browser: 'safari', inApp: false }
  if (!/\bSafari\//.test(ua)) return { browser: 'other', inApp: true }
  return { browser: 'other', inApp: false }
}

function androidBrowser(ua: string): AndroidBrowser {
  if (IN_APP.test(ua) || /; wv\)/.test(ua)) return 'in-app'
  if (/\bSamsungBrowser\//.test(ua)) return 'samsung'
  if (/\bEdgA\//.test(ua)) return 'edge'
  if (/\bFirefox\//.test(ua)) return 'firefox'
  if (/\b(OPR|Opera|YaBrowser|UCBrowser|MiuiBrowser|HuaweiBrowser)\//.test(ua)) return 'other'
  if (/\bChrome\//.test(ua)) return 'chrome'
  return 'other'
}

function desktopBrowser(ua: string): DesktopBrowser | null {
  if (/\bEdg\//.test(ua)) return 'edge'
  if (/\b(OPR|Opera|Vivaldi|YaBrowser|Firefox)\//.test(ua)) return null
  if (/\bChrome\//.test(ua)) return 'chrome'
  // Safari 17 (macOS Sonoma) and later: File, then Add to Dock.
  const safari = /\bMacintosh\b/.test(ua) && /\bVersion\/(\d+)/.exec(ua)
  if (safari && /\bSafari\//.test(ua) && Number(safari[1]) >= 17) return 'safari'
  return null
}

export function homeScreenWay(f: BrowserFacts): HomeScreenWay {
  if (f.standalone) return { kind: 'installed' }
  const os = detectOs(f)
  if (f.canPrompt) return { kind: 'one-tap', touch: isPhoneOrTablet(f) }
  if (os.os === 'ios') {
    const { browser, inApp } = iosBrowser(f.userAgent)
    // Before iOS 16.4 only Safari could add to the home screen. An iPad asking for desktop sites
    // doesn't say its version: it is iPadOS 13 or later, so the browser decides.
    const oldIos = os.version !== null && os.version < 16.04
    const needsSafari = browser !== 'safari' && (inApp || oldIos)
    return { kind: 'ios', device: os.device, browser, needsSafari }
  }
  if (os.os === 'android') return { kind: 'android', browser: androidBrowser(f.userAgent) }
  if (os.os === 'desktop') {
    const browser = desktopBrowser(f.userAgent)
    return browser ? { kind: 'desktop', browser } : { kind: 'none' }
  }
  return { kind: 'none' }
}

/** Whether there's anything to offer: a way to add it, or steps to get to one. */
export function canOffer(way: HomeScreenWay): boolean {
  return way.kind !== 'installed' && way.kind !== 'none'
}

/** A browser inside another app, which can't add to the home screen itself: the menu explains, the pop-up stays away. */
export function needsOtherBrowser(way: HomeScreenWay): boolean {
  return (way.kind === 'ios' && way.needsSafari) || (way.kind === 'android' && way.browser === 'in-app')
}
