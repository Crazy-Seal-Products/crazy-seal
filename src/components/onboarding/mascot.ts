/**
 * Crazy Curtis, Crazy Seal's mascot (the seal with the cap, sunglasses and
 * roller on /installation and the warranty certificate), as the guide on the
 * admin's and the contractor portal's welcome tours.
 *
 * Each pose moves differently in the tour (a wave, a lean towards what's lit
 * up, a hop, a celebration). They share the one drawing for now; a pose with
 * its own drawing just needs its file here (public/onboarding/, transparent
 * PNG, about 900px on the long side).
 */
export type MascotPose = 'wave' | 'point' | 'thumbs' | 'celebrate'

export const MASCOT_NAME = 'Crazy Curtis'

const CLASSIC = '/onboarding/seal-classic.png'

export const MASCOT_POSES: Record<MascotPose, string> = {
  wave: CLASSIC,
  point: CLASSIC,
  thumbs: CLASSIC,
  celebrate: CLASSIC,
}

/** His head, for the small round Tour button. */
export const MASCOT_HEAD = '/onboarding/seal-head.png'

/** Starts loading the drawings, so the seal is there the moment the tour opens. */
export function preloadMascot() {
  if (typeof window === 'undefined') return
  for (const src of new Set(Object.values(MASCOT_POSES))) {
    const img = new window.Image()
    img.src = src
  }
}
