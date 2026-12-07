'use client'

import { useEffect, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { twMerge } from 'tailwind-merge'
import type { PartnerBrand } from '@/lib/portal/brand'
import { EASE_OUT_EXPO } from '@/components/motion'
import { BrandPreview } from '../BrandPreview'

/** Three sample partner brands, to show the range of styles. */
const BRANDS: PartnerBrand[] = [
  {
    companyName: 'Summit Roofing Co.',
    tagline: 'Flat roofs, sealed for good.',
    phone: '(865) 555-0142',
    website: 'summitroofing.example',
    primary: '#7A1F2B',
    accent: '#E0A23B',
    template: 'bold',
    coBrand: true,
  },
  {
    companyName: 'Coastal RV Restoration',
    tagline: 'Your RV roof, done once and done right.',
    phone: '(813) 555-0187',
    website: 'coastalrv.example',
    primary: '#0F6E7A',
    accent: '#F2B441',
    template: 'split',
    coBrand: true,
  },
  {
    companyName: 'Ridgeline Exteriors',
    tagline: 'Built for the long haul.',
    phone: '(208) 555-0119',
    website: 'ridgeline.example',
    primary: '#2F4A3A',
    accent: '#C9D84A',
    template: 'clean',
    coBrand: true,
  },
]

/** Cycles sample partner brands through a co-branded page + brochure stack. */
export function WhiteLabelShowcase() {
  const [i, setI] = useState(0)
  const reduce = useReducedMotion()
  const brand = BRANDS[i]

  useEffect(() => {
    if (reduce) return
    const t = window.setTimeout(() => setI((n) => (n + 1) % BRANDS.length), 4200)
    return () => window.clearTimeout(t)
  }, [i, reduce])

  return (
    <div className="relative">
      {/* The sample page gets taller as it narrows (its text wraps; the split brand is the tallest),
          so phones need a taller box or it pokes out the top over the buttons above. */}
      <div className="relative mx-auto h-[39rem] max-w-xl min-[360px]:h-[34.5rem] min-[430px]:h-[29.5rem] sm:h-[27rem]">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={`brochure-${i}`}
            initial={{ opacity: 0, x: 40, rotate: 8 }}
            animate={{ opacity: 1, x: 0, rotate: 5 }}
            exit={{ opacity: 0, x: -30, rotate: 2 }}
            transition={{ duration: 0.7, ease: EASE_OUT_EXPO }}
            className="absolute right-0 top-4 w-[46%] origin-bottom-left sm:w-[42%]"
          >
            <BrandPreview brand={brand} kind="brochure" className="max-w-none" />
          </motion.div>
          <motion.div
            key={`page-${i}`}
            initial={{ opacity: 0, y: 30, rotate: -4 }}
            animate={{ opacity: 1, y: 0, rotate: -2 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.7, delay: 0.08, ease: EASE_OUT_EXPO }}
            className="absolute bottom-0 left-0 w-[78%]"
          >
            <BrandPreview brand={brand} kind="presentation" />
          </motion.div>
        </AnimatePresence>
      </div>

      <div className="mt-6 flex items-center justify-center gap-2">
        {BRANDS.map((b, n) => (
          <button
            key={b.companyName}
            onClick={() => setI(n)}
            className={twMerge(
              'flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold ring-1 transition',
              n === i ? 'bg-white text-primary ring-white' : 'text-white/70 ring-white/20 hover:text-white'
            )}
          >
            <span className="h-3 w-3 rounded-full" style={{ background: b.primary }} />
            <span className="hidden sm:inline">{b.companyName}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
