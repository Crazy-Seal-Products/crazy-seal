'use client'

/* eslint-disable @next/next/no-img-element -- the contractor's own logo, and Crazy Seal's */

import { motion } from 'framer-motion'
import { Phone } from 'lucide-react'
import { SEGMENT_COPY } from '@/lib/contractors/content'
import type { StudioBrand } from '@/lib/brand-studio/brand'
import { CRAZY_SEAL_LOGO } from '@/lib/brand-studio/catalog'
import { rgba } from '@/lib/brand-studio/templates'
import { useLogoAspect } from './DesignPreview'

/**
 * Thermo's live preview: the top of the contractor's page in a browser
 * window, its colors easing to each change. Crazy Seal's content (the page's
 * own headline, their logo, tagline and phone, the system's promises) in
 * place of Thermo's private-label products.
 */
export function LivePreview({ brand, host }: { brand: StudioBrand; host: string }) {
  const copy = SEGMENT_COPY[brand.segment]
  const aspect = useLogoAspect(brand.logoUrl)
  const soft = rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.72)
  const tile = rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.08)
  const address = brand.pageLabel ?? `${host.replace(/^www\./, '')}/contractor/… (not public yet)`
  return (
    <motion.div
      className="portal-own-colors overflow-hidden rounded-xl border border-black/10 shadow-2xl"
      initial={false}
      animate={{ backgroundColor: brand.primary }}
      transition={{ duration: 0.45 }}
      aria-label="Preview of the top of your page"
      role="img"
    >
      <div className="flex items-center gap-2 border-b px-4 py-2.5" style={{ borderColor: tile, background: 'rgba(0,0,0,0.18)' }}>
        <span className="h-2 w-2 rounded-full bg-[#FF5F57]/80" />
        <span className="h-2 w-2 rounded-full bg-[#FEBC2E]/80" />
        <span className="h-2 w-2 rounded-full bg-[#28C840]/80" />
        <span className="ml-2 min-w-0 truncate font-mono text-[12px]" style={{ color: soft }}>
          {address}
        </span>
      </div>
      <div className="relative overflow-hidden px-6 py-7">
        <motion.div className="absolute -right-20 -top-20 h-64 w-64 rounded-full blur-3xl" initial={false} animate={{ backgroundColor: rgba(brand.accent, 0.33) }} />
        <div className="relative flex items-center gap-3">
          {brand.logoUrl ? (
            <span className="grid h-12 shrink-0 place-items-center rounded-xl bg-[#fff] px-1.5 shadow-md" style={{ width: Math.min(Math.max(48 * (aspect ?? 1.4), 48), 150) }}>
              <img src={brand.logoUrl} alt="" className="max-h-[80%] max-w-full object-contain" />
            </span>
          ) : (
            <motion.span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl text-sm font-black shadow-md" initial={false} animate={{ backgroundColor: brand.accent, color: brand.onAccent }}>
              {brand.initials}
            </motion.span>
          )}
          <span className="min-w-0">
            <span className="block truncate text-base font-extrabold" style={{ color: brand.onPrimary }}>
              {brand.name}
            </span>
            <span className="block text-[10px] font-semibold uppercase tracking-[0.16em]" style={{ color: soft }}>
              Certified Crazy Seal installer
            </span>
          </span>
        </div>
        <h3 className="relative mt-8 font-[family-name:var(--font-display)] text-3xl font-black leading-tight" style={{ color: brand.onPrimary }}>
          {copy.heroLines[0]}
          <motion.span className="block" initial={false} animate={{ color: brand.accent }}>
            {copy.heroLines[1]}
          </motion.span>
        </h3>
        {brand.tagline && (
          <p className="relative mt-2 text-sm font-semibold" style={{ color: soft }}>
            {brand.tagline}
          </p>
        )}
        <motion.span
          className="relative mt-6 inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-semibold"
          initial={false}
          animate={{ backgroundColor: brand.accent, color: brand.onAccent }}
        >
          <Phone className="h-4 w-4" /> Call {brand.phone ?? 'us'}
        </motion.span>
        <div className="relative mt-8 grid grid-cols-2 gap-2">
          {copy.trust.slice(0, 3).map((t) => (
            <div key={t} className="rounded-lg p-3" style={{ background: tile }}>
              <p className="text-sm font-bold" style={{ color: brand.onPrimary }}>
                {t}
              </p>
            </div>
          ))}
          <div className="rounded-lg p-3" style={{ background: tile }}>
            <p className="text-sm font-bold" style={{ color: brand.onPrimary }}>
              {copy.traits.slice(0, 2).join(', ')}
            </p>
          </div>
        </div>
        <p className="relative mt-6 flex items-center gap-1.5 text-[11px]" style={{ color: soft }}>
          <img src={CRAZY_SEAL_LOGO} alt="" className="h-4 w-auto" /> Powered by Crazy Seal
        </p>
      </div>
    </motion.div>
  )
}
