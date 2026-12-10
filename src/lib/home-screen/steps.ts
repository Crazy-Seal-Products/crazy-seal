import type { HomeScreenWay } from './platform'

/**
 * The steps to put Crazy Seal on the home screen, for each phone, tablet and browser, with a small
 * picture of each (drawn by src/components/home-screen/StepPicture.tsx from these descriptions).
 * Plain text for someone who has never done it. Data only, so tests check every case.
 */

export type PictureIcon = 'share' | 'dots' | 'dots-vertical' | 'menu' | 'add-square' | 'install' | 'phone' | 'dock' | 'file'

export type StepPicture =
  /** The browser's bar, at the top or bottom of the screen, with the button to tap lit up. */
  | { kind: 'bar'; at: 'top' | 'bottom'; icon: PictureIcon }
  /** A list (the Share sheet or a menu) with the row to tap lit up. */
  | { kind: 'menu'; icon: PictureIcon; label: string }
  /** The last box: the app's icon and name, and the button that adds it. */
  | { kind: 'confirm'; button: string; webAppSwitch?: boolean }
  /** The finished home screen, with Crazy Seal on it. */
  | { kind: 'home' }

export interface HomeScreenStep {
  text: string
  picture: StepPicture | null
}

export interface HomeScreenSteps {
  /** The heading over the steps. */
  title: string
  steps: HomeScreenStep[]
  /** One line under the steps: what to expect when they open it. */
  note: string | null
  /** This browser can't do it: copy the link and open it in Safari (iPhone) or Chrome (Android). */
  openIn: 'Safari' | 'Chrome' | null
}

export interface AppLabels {
  /** The name under the icon on the home screen: "Crazy Seal", "CS Admin". */
  iconName: string
  /** What it opens, in a sentence: "your portal", "the admin". */
  opens: string
  /** Signed-in note for iPhones and iPads, where the app may ask once. */
  signInOnce: string
  /** Where "Add to home screen" is, as the end of a sentence: "tap the round button … then Add to home screen". */
  findIt: string
  /** The same on a computer, where the item reads "Add to your phone". */
  findItOnComputer: string
}

const iosShare = (device: 'iphone' | 'ipad', browser: string): HomeScreenStep => {
  switch (browser) {
    case 'chrome':
      return { text: 'Tap the Share button at the right end of the address bar, at the top. It’s a square with an arrow pointing up.', picture: { kind: 'bar', at: 'top', icon: 'share' } }
    case 'edge':
      return { text: 'Tap the ••• button at the bottom of the screen, then tap Share.', picture: { kind: 'bar', at: 'bottom', icon: 'dots' } }
    case 'firefox':
      return { text: 'Tap the menu button (three lines) at the bottom of the screen, then tap Share.', picture: { kind: 'bar', at: 'bottom', icon: 'menu' } }
    case 'safari':
      return device === 'ipad'
        ? { text: 'Tap the Share button at the top right of the screen. It’s a square with an arrow pointing up. Don’t see it? Tap ••• first.', picture: { kind: 'bar', at: 'top', icon: 'share' } }
        : { text: 'Tap the Share button at the bottom of the screen. It’s a square with an arrow pointing up. Don’t see it? Tap ••• first, then Share.', picture: { kind: 'bar', at: 'bottom', icon: 'share' } }
    default:
      return { text: 'Tap your browser’s Share button. It’s a square with an arrow pointing up.', picture: { kind: 'bar', at: 'bottom', icon: 'share' } }
  }
}

export function homeScreenSteps(way: HomeScreenWay, app: AppLabels): HomeScreenSteps | null {
  const home: HomeScreenStep = { text: `${app.iconName} is now on your home screen. Tap it any time to open ${app.opens}.`, picture: { kind: 'home' } }
  const openedSignedIn = `It opens ${app.opens} already signed in, the same as this browser.`

  switch (way.kind) {
    case 'installed':
    case 'none':
      return null

    case 'one-tap':
      // The browser asks; nothing to explain unless it doesn't (handled by the caller).
      return null

    case 'ios': {
      if (way.needsSafari) {
        return {
          title: 'Open this page in Safari first',
          steps: [
            { text: 'This browser can’t add to the home screen. Tap Copy link below.', picture: null },
            { text: 'Open Safari, tap the address bar, and paste the link.', picture: null },
            { text: `Then ${app.findIt}.`, picture: null },
          ],
          note: null,
          openIn: 'Safari',
        }
      }
      return {
        title: way.device === 'ipad' ? 'Add it to your iPad’s home screen' : 'Add it to your iPhone’s home screen',
        steps: [
          iosShare(way.device, way.browser),
          {
            text: 'Scroll down the list and tap Add to Home Screen. Not in the list? Tap More (or Edit Actions) at the bottom to find it.',
            picture: { kind: 'menu', icon: 'add-square', label: 'Add to Home Screen' },
          },
          { text: 'Leave “Open as Web App” switched on if you see it, then tap Add at the top right.', picture: { kind: 'confirm', button: 'Add', webAppSwitch: true } },
          home,
        ],
        note: app.signInOnce,
        openIn: way.browser === 'other' ? 'Safari' : null,
      }
    }

    case 'android': {
      if (way.browser === 'in-app') {
        return {
          title: 'Open this page in Chrome first',
          steps: [
            { text: 'This app’s browser can’t add to the home screen. Tap Copy link below.', picture: null },
            { text: 'Open Chrome, tap the address bar, and paste the link.', picture: null },
            { text: `Then ${app.findIt}.`, picture: null },
          ],
          note: null,
          openIn: 'Chrome',
        }
      }
      const menu: Record<string, { first: HomeScreenStep; item: string; icon: 'install' | 'add-square' | 'phone'; confirm: string }> = {
        chrome: {
          first: { text: 'Tap the menu button (three dots) at the top right of Chrome.', picture: { kind: 'bar', at: 'top', icon: 'dots-vertical' } },
          item: 'Add to home screen',
          icon: 'install',
          confirm: 'Install',
        },
        samsung: {
          first: { text: 'Tap the menu button (three lines) at the bottom right of the screen.', picture: { kind: 'bar', at: 'bottom', icon: 'menu' } },
          item: 'Add page to',
          icon: 'add-square',
          confirm: 'Add',
        },
        edge: {
          first: { text: 'Tap the ••• button at the bottom of the screen.', picture: { kind: 'bar', at: 'bottom', icon: 'dots' } },
          item: 'Add to phone',
          icon: 'phone',
          confirm: 'Install',
        },
        firefox: {
          first: { text: 'Tap the menu button (three dots) next to the address bar.', picture: { kind: 'bar', at: 'top', icon: 'dots-vertical' } },
          item: 'Add app to Home screen',
          icon: 'install',
          confirm: 'Add',
        },
      }
      const m = menu[way.browser]
      if (!m) {
        return {
          title: 'Add it to your home screen',
          steps: [
            { text: 'Open your browser’s menu: the three dots or three lines at the top or bottom of the screen.', picture: { kind: 'bar', at: 'top', icon: 'dots-vertical' } },
            { text: 'Tap Add to Home screen, or Install app.', picture: { kind: 'menu', icon: 'install', label: 'Add to Home screen' } },
            home,
          ],
          note: 'Not in the menu? Open this page in Chrome and try again there.',
          openIn: 'Chrome',
        }
      }
      const second =
        way.browser === 'samsung'
          ? 'Tap Add page to, then Home screen.'
          : way.browser === 'chrome'
            ? 'Tap Add to home screen (on some phones it says Install app).'
            : `Tap ${m.item}.`
      return {
        title: 'Add it to your home screen',
        steps: [
          m.first,
          { text: second, picture: { kind: 'menu', icon: m.icon, label: m.item } },
          { text: `Tap ${m.confirm}.`, picture: { kind: 'confirm', button: m.confirm } },
          home,
        ],
        note: openedSignedIn,
        openIn: null,
      }
    }

    case 'desktop': {
      const done: HomeScreenStep = {
        text: `${app.iconName} opens in its own window. Find it later in your Start menu, Launchpad or Dock, like any other program.`,
        picture: null,
      }
      if (way.browser === 'safari') {
        return {
          title: 'Add it to your Dock',
          steps: [
            { text: 'Click File in the menu bar at the very top of the screen.', picture: { kind: 'bar', at: 'top', icon: 'file' } },
            { text: 'Click Add to Dock.', picture: { kind: 'menu', icon: 'dock', label: 'Add to Dock…' } },
            { text: 'Click Add.', picture: { kind: 'confirm', button: 'Add' } },
            done,
          ],
          note: openedSignedIn,
          openIn: null,
        }
      }
      const edge = way.browser === 'edge'
      return {
        title: 'Install it on this computer',
        steps: [
          {
            text: edge ? 'Click the ••• button at the top right of Edge.' : 'Click the menu button (three dots) at the top right of Chrome.',
            picture: { kind: 'bar', at: 'top', icon: edge ? 'dots' : 'dots-vertical' },
          },
          {
            text: edge ? 'Click Apps, then Install this site as an app.' : 'Click Cast, save and share, then Install page as app. (If it’s already installed, Chrome shows Open in app here instead.)',
            picture: { kind: 'menu', icon: 'install', label: edge ? 'Install this site as an app' : 'Install page as app…' },
          },
          { text: 'Click Install.', picture: { kind: 'confirm', button: 'Install' } },
          done,
        ],
        note: openedSignedIn,
        openIn: null,
      }
    }
  }
}
