import type { ReactElement } from 'react'
import { brandColors, initialsOf } from './theme'
import type { PublicContractor } from './types'

/** The tab icon's size in pixels (sharp on high-density screens; browsers scale it down). */
export const PAGE_ICON_SIZE = 64

/**
 * The browser-tab icon of a contractor's page (/contractor/<slug>): white-label, so their initials
 * on their accent color, as their page shows them when they have no logo (BrandMark), not Crazy
 * Seal's icon. A page that isn't found (or not public) gets a plain tile with no letters. Drawn by
 * next/og (src/app/contractor/[slug]/icon.tsx), so: flex layout, one string per text element.
 */
export function pageIconElement(c: Pick<PublicContractor, 'name' | 'brand'> | null): ReactElement {
  const s = PAGE_ICON_SIZE
  if (!c) {
    return <div style={{ display: 'flex', width: s, height: s, borderRadius: s * 0.22, backgroundColor: '#334155' }} />
  }
  const colors = brandColors(c.brand)
  const letters = initialsOf(c.name) || ([...c.name.trim()][0] ?? '').toUpperCase()
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: s,
        height: s,
        borderRadius: s * 0.22,
        backgroundColor: colors.accent,
        color: colors.onAccent,
        fontSize: letters.length > 1 ? s * 0.46 : s * 0.58,
        fontWeight: 700,
        letterSpacing: -s * 0.01,
      }}
    >
      {letters}
    </div>
  )
}
