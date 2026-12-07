'use client'

import { useEffect, useRef, type ReactNode } from 'react'

/**
 * A sideways-scrolling row that, on load, scrolls its current item (the one with
 * aria-current="page") into the middle, so a phone shows the page you're on rather
 * than the start of the row.
 */
export function ScrollToCurrent({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const row = ref.current
    const current = row?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!row || !current || row.scrollWidth <= row.clientWidth) return
    // Scroll the row only (scrollIntoView would also move the page).
    const left = current.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft
    row.scrollLeft = left - (row.clientWidth - current.offsetWidth) / 2
  }, [])

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  )
}
