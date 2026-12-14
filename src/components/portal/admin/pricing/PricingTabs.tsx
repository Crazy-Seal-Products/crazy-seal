'use client'

import React, { createContext, useContext, useEffect, useId, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { twMerge } from 'tailwind-merge'
import { InfoTip, type Help } from '../InfoTip'
import { OpenPagePanel } from '../PagePanel'
import { sections, type ViewId } from './sections'

/**
 * Admin > Pricing: one box whose blue title bar names the view you're on and holds the tabs
 * that switch it. Every view stays loaded while hidden, so unsaved changes survive a switch.
 * The address remembers the view (#settings), for a reload, a shared link or a link in the
 * Pricing summary panel. The title bar sticks under the top bar while you scroll a long view.
 */

export type PricingView = { id: ViewId; meta?: string; help: Help }

const ViewContext = createContext<ViewId>('price-list')

/** The view the tabs are showing. The Price list editor uses it to show its boxes or its margins. */
export const usePricingView = () => useContext(ViewContext)

/** Margins is the Price list editor's other half (it shows prices you haven't saved yet), so the two views share its panel. */
const panelOf = (id: ViewId): ViewId => (id === 'margins' ? 'price-list' : id)

/** Shown or hidden with a short fade; hidden stays in the page (and keeps its state). */
export function ViewPane({ show, children, ...rest }: { show: boolean; children: React.ReactNode } & Omit<React.ComponentProps<typeof motion.div>, 'children'>) {
  const reduce = useReducedMotion()
  return (
    <motion.div
      {...rest}
      hidden={!show}
      initial={false}
      animate={show ? { opacity: 1, y: 0 } : { opacity: 0, y: 6 }}
      transition={{ duration: reduce ? 0 : 0.2, ease: 'easeOut' }}
    >
      {children}
    </motion.div>
  )
}

export function PricingTabs({ views, panels }: { views: PricingView[]; panels: Partial<Record<ViewId, React.ReactNode>> }) {
  const [active, setActive] = useState<ViewId>(views[0].id)
  const reduce = useReducedMotion()
  const box = useRef<HTMLElement>(null)
  const row = useRef<HTMLDivElement>(null)
  const uid = useId()
  const known = views.map((v) => v.id).join(' ')

  // Start the new view from its top if you had scrolled down into the old one (the bar stays stuck).
  const toTop = React.useCallback(() => {
    const top = box.current?.getBoundingClientRect().top ?? 0
    if (top < 48) window.scrollTo({ top: window.scrollY + top - 60, behavior: reduce ? 'auto' : 'smooth' })
  }, [reduce])

  // The view in the address: on load, and when a link (like the summary panel's) changes it.
  useEffect(() => {
    const fromHash = () => {
      const id = location.hash.slice(1)
      if (!known.split(' ').includes(id)) return
      setActive(id as ViewId)
      toTop()
    }
    fromHash()
    window.addEventListener('hashchange', fromHash)
    return () => window.removeEventListener('hashchange', fromHash)
  }, [known, toTop])

  // Keep the chosen tab in sight when the tabs scroll sideways (phones).
  useEffect(() => {
    const tabs = row.current
    const tab = tabs?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!tabs || !tab) return
    tabs.scrollTo({ left: tab.offsetLeft - (tabs.clientWidth - tab.offsetWidth) / 2, behavior: reduce ? 'auto' : 'smooth' })
  }, [active, reduce])

  const show = (id: ViewId) => {
    setActive(id)
    if (location.hash !== `#${id}`) history.replaceState(history.state, '', `#${id}`)
    toTop()
  }

  // Arrow keys, Home and End move between tabs (the usual tab-list keys).
  const onKeyDown = (e: React.KeyboardEvent) => {
    const at = views.findIndex((v) => v.id === active)
    const next = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? views.length - 1 : null
    if (next === null) return
    e.preventDefault()
    const id = views[(next + views.length) % views.length].id
    show(id)
    row.current?.querySelector<HTMLElement>(`[data-view="${id}"]`)?.focus()
  }

  const view = views.find((v) => v.id === active) ?? views[0]
  const { title, icon: Icon } = sections[view.id]

  return (
    <ViewContext.Provider value={view.id}>
      {/* overflow-clip, not -hidden: it rounds the corners without stopping the title bar and Save rows from sticking. */}
      <section ref={box} aria-label="Pricing" className="adm-glass @container min-w-0 overflow-clip rounded-xl">
        {/* Not stuck on a phone held sideways, where it would cover half the screen. */}
        <header className="top-[calc(3rem+var(--adm-view-bar,0px))] z-20 bg-primary text-white shadow-[0_12px_24px_-20px_rgb(0_0_0/0.8)] [@media(min-height:501px)]:sticky">
          <div className="flex items-start gap-3 px-4 pt-4 @lg:px-6">
            <Icon aria-hidden className="mt-1 size-6 shrink-0 text-adm-gold-bright" />
            <div className="min-w-0 flex-1">
              <h2 className="flex items-center gap-1 text-xl font-semibold leading-8 tracking-tight @lg:text-2xl">
                <motion.span key={view.id} initial={reduce ? false : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="truncate">
                  {title}
                </motion.span>
                <InfoTip label={title} help={view.help} size="md" tone="light" />
              </h2>
              {view.meta && <p className="mt-0.5 hidden text-sm text-blue-100 @xl:block">{view.meta}</p>}
            </div>
            <OpenPagePanel label="Summary" />
          </div>
          {/* On narrow screens the tabs scroll sideways; the faded edges hint that there are more. */}
          <div
            ref={row}
            role="tablist"
            aria-label="Pricing views"
            onKeyDown={onKeyDown}
            className="scrollbar-none flex gap-1 overflow-x-auto px-3 py-3 [mask-image:linear-gradient(to_right,transparent,#000_14px,#000_calc(100%_-_14px),transparent)] @lg:px-5 @3xl:[mask-image:none]"
          >
            {views.map((v) => {
              const { title: label, icon: TabIcon } = sections[v.id]
              const on = v.id === view.id
              return (
                <button
                  key={v.id}
                  type="button"
                  role="tab"
                  data-view={v.id}
                  id={`${uid}-tab-${v.id}`}
                  aria-selected={on}
                  aria-controls={`${uid}-panel-${panelOf(v.id)}`}
                  tabIndex={on ? 0 : -1}
                  onClick={() => show(v.id)}
                  className={twMerge(
                    'relative flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-adm-gold motion-reduce:transition-none @3xl:text-sm',
                    on ? 'text-primary' : 'text-blue-100 hover:bg-white/10 hover:text-white',
                  )}
                >
                  {on && (
                    <motion.span
                      layoutId={`${uid}-tab`}
                      aria-hidden
                      className="pointer-events-none absolute inset-0 rounded-lg bg-white shadow-sm"
                      transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 480, damping: 38 }}
                    />
                  )}
                  <TabIcon aria-hidden className="relative size-4" />
                  <span className="relative">{label}</span>
                </button>
              )
            })}
          </div>
        </header>

        {(Object.keys(panels) as ViewId[]).map((id) => (
          <ViewPane key={id} show={panelOf(view.id) === id} id={`${uid}-panel-${id}`} role="tabpanel" aria-labelledby={`${uid}-tab-${id === 'price-list' && view.id === 'margins' ? 'margins' : id}`}>
            {panels[id]}
          </ViewPane>
        ))}
      </section>
    </ViewContext.Provider>
  )
}
