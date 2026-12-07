import type { LucideIcon } from 'lucide-react'
import type { MascotPose } from './mascot'

/** One row in a step's list, like a menu group and what it holds. */
export interface TourItem {
  label: string
  text?: string
  icon?: LucideIcon
}

/**
 * One stop on a guided tour. With a `target` the tour dims the page, lights up
 * what it points at and puts its card beside it; without one the card pops up
 * in the middle of the screen.
 */
export interface TourStep {
  id: string
  /**
   * CSS selectors tried in order (usually `[data-tour="…"]`); the first one
   * that's on screen gets the spotlight. Several, so a phone can point at the
   * row of buttons where a computer has a sidebar.
   */
  target?: string[]
  /**
   * Leave the step out when nothing it points at is on this screen, like the
   * home page's numbers. A step that isn't optional shows as a centred pop-up
   * instead.
   */
  optional?: boolean
  /** `welcome` is the big first pop-up; `finish` ends the tour with confetti. */
  kind?: 'welcome' | 'finish'
  /** Small line above a welcome's title. */
  kicker?: string
  /** How long the tour takes, shown on the welcome. */
  duration?: string
  title: string
  body: string
  items?: TourItem[]
  pose?: MascotPose
}
