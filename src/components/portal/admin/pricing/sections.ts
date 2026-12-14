import { BadgeCheck, BookOpen, ChartNoAxesColumn, History, Layers, ListChecks, SlidersHorizontal } from 'lucide-react'

/** The Pricing page's views, in tab order. The Change log is for Developers only (the page leaves it out for others). */
export const sections = {
  'price-list': { title: 'Price list', icon: ListChecks },
  margins: { title: 'Margins', icon: ChartNoAxesColumn },
  'price-book': { title: 'Price book', icon: BookOpen },
  settings: { title: 'Settings', icon: SlidersHorizontal },
  tiers: { title: 'Tiers', icon: Layers },
  qualified: { title: 'Needs Qualified', icon: BadgeCheck },
  'change-log': { title: 'Change log', icon: History },
}

export type ViewId = keyof typeof sections
