'use client'

import { createContext } from 'react'

/** Let the Live page show or hide admin panels without navigating or changing preferences. */
export const LivePanels = createContext<{
  sidebar: boolean
  activity: boolean
  desktopNav: boolean | null
  desktopRail: boolean
  change: (panel: 'sidebar' | 'activity', open: boolean) => void
}>({ sidebar: false, activity: false, desktopNav: false, desktopRail: false, change: () => {} })
