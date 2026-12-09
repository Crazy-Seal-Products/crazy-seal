/**
 * When the "Add Crazy Seal to your home screen" pop-up appears, in the contractor portal and the
 * admin. Change a number here to change it for everyone (the next deploy).
 *
 * The rule, in words: it can first appear on someone's third visit on a phone, tablet or computer, at
 * least two days after their first visit there, two minutes into that visit, and never while the
 * welcome tour or another pop-up is open. "No thanks" ends it. "Later" brings it back once more, a
 * week or more later; that second time has no Later. Adding Crazy Seal to the home screen ends it,
 * and it never appears inside the home screen app itself. On a computer it offers the phone: a code
 * to scan that opens the portal on the phone with the steps; Done ends it there. Visits are counted
 * per person on each device; Later and No thanks (and having added it) are remembered per device, so
 * they hold there for everyone who uses it (src/lib/home-screen/finished.ts).
 *
 * The "Add to home screen" item in the account menu is always there for anyone who wants it sooner.
 */
export interface HomeScreenPopupSettings {
  /** The visit it can first appear on (a visit starts when someone opens the portal after a break). */
  fromVisit: number
  /** No sooner than this many days after their first visit on this phone or tablet. */
  daysAfterFirstVisit: number
  /** How many minutes into the visit, so it never greets someone the moment they arrive. */
  minutesIntoVisit: number
  /** A new visit starts when nothing has been opened for this many minutes. */
  newVisitAfterMinutes: number
  /** "Later" brings it back once, no sooner than this many days later. */
  laterDays: number
  /** The most times it appears for one person on one phone or tablet: the first, and once after Later. */
  maxTimes: number
  /** On computers too, where it offers to put it on their phone (a code to scan) or on the computer. */
  onComputers: boolean
}

export const HOME_SCREEN_POPUP: HomeScreenPopupSettings = {
  fromVisit: 3,
  daysAfterFirstVisit: 2,
  minutesIntoVisit: 2,
  newVisitAfterMinutes: 30,
  laterDays: 7,
  maxTimes: 2,
  onComputers: true,
}

/**
 * Pages where it never appears, whatever the timing: getting started (onboarding's practice steps,
 * the welcome video and quiz) and training, where someone is working through steps or watching a
 * video. Any page can also hold it off by putting `data-hold-popups` on an element while it needs
 * the screen; an open pop-up (`aria-modal="true"`) or menu (`role="menu"`) holds it off too.
 */
export const QUIET_PATHS: readonly string[] = ['/portal/get-started/', '/portal/training/', '/portal/modules/']

/**
 * Address settings that make any page quiet: onboarding's practice steps open ordinary pages
 * (Resources, Customer view) with ?practice=1.
 */
export const QUIET_PARAMS: Readonly<Record<string, string>> = { practice: '1' }
