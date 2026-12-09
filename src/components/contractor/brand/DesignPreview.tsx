'use client'

/* eslint-disable @next/next/no-img-element -- Crazy Seal's brochure pictures, drawn under the stamp */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { twMerge } from 'tailwind-merge'
import type { StudioBrand } from '@/lib/brand-studio/brand'
import type { BrochureAsset, DesignAsset } from '@/lib/brand-studio/catalog'
import { designSize, renderDesign, renderStamp, type Renderer } from '@/lib/brand-studio/templates'

/** The site's display face in the browser (the server draws downloads with the same font's files). */
const FONT = 'var(--font-jakarta), "Plus Jakarta Sans", var(--font-inter), sans-serif'

// Logo sizes, by address, shared by every preview on the page, and the addresses that won't load.
const aspects = new Map<string, number | null>()
const broken = new Set<string>()
const listeners = new Set<() => void>()

function subscribe(cb: () => void) {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

/** The logo's width over height once the browser has loaded it (null until then, or when it won't load). */
export function useLogoAspect(url: string | null): number | null {
  const aspect = useSyncExternalStore(
    subscribe,
    () => (url ? (aspects.get(url) ?? null) : null),
    () => null,
  )
  useEffect(() => {
    if (!url || aspects.has(url)) return
    aspects.set(url, null)
    const img = new Image()
    img.onload = () => {
      aspects.set(url, img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : null)
      listeners.forEach((l) => l())
    }
    img.onerror = () => {
      broken.add(url)
      listeners.forEach((l) => l())
    }
    img.src = url
  }, [url])
  return aspect
}

/** Whether the logo at this address wouldn't load (the downloads show the initials then, and so does the preview). */
function useLogoBroken(url: string | null): boolean {
  return useSyncExternalStore(
    subscribe,
    () => (url ? broken.has(url) : false),
    () => false,
  )
}

export function useRenderer(brand: StudioBrand): Renderer {
  const logoAspect = useLogoAspect(brand.logoUrl)
  const logoBroken = useLogoBroken(brand.logoUrl)
  return { font: FONT, src: (u) => (logoBroken && u === brand.logoUrl ? null : u), logoAspect }
}

/** True once the element has come near the screen (it stays true), so a long kit loads its pictures as it scrolls. */
function useNearScreen<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null)
  // A browser without IntersectionObserver (none current) just loads everything.
  const [near, setNear] = useState(() => typeof window !== 'undefined' && typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    const el = ref.current
    if (!el || near || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: '400px' })
    io.observe(el)
    return () => io.disconnect()
  }, [near])
  return [ref, near]
}

/** The element's width in pixels, kept up to date. */
function useWidth<T extends Element>(ref: React.RefObject<T | null>): number {
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    // It reports the starting width as soon as it's observing.
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return width
}

/**
 * A design drawn with this brand, scaled to the box's width: the same element
 * the server turns into the download, so the preview is the file.
 */
export function DesignPreview({ asset, brand, className, eager = false }: { asset: DesignAsset; brand: StudioBrand; className?: string; eager?: boolean }) {
  const [ref, near] = useNearScreen<HTMLDivElement>()
  const width = useWidth(ref)
  const ren = useRenderer(brand)
  const size = designSize(asset)
  const scale = width ? width / size.width : 0
  const show = (eager || near) && scale > 0
  return (
    <div
      ref={ref}
      className={twMerge('portal-own-colors relative w-full overflow-hidden bg-[#0b1220]', className)}
      style={{ aspectRatio: `${size.width} / ${size.height}` }}
      aria-hidden="true"
    >
      {show && (
        <div className="pointer-events-none absolute left-0 top-0 origin-top-left select-none" style={{ width: size.width, height: size.height, transform: `scale(${scale})` }}>
          {renderDesign(asset, brand, ren)}
        </div>
      )}
    </div>
  )
}

/** One side of a Crazy Seal brochure, with the contractor's details drawn into its "contact your dealer" box. */
export function BrochurePreview({ brochure, brand, side, className, eager = false }: { brochure: BrochureAsset; brand: StudioBrand; side: number; className?: string; eager?: boolean }) {
  const [ref, near] = useNearScreen<HTMLDivElement>()
  const width = useWidth(ref)
  const ren = useRenderer(brand)
  const { page, stamp } = brochure
  // Points to the preview's pixels.
  const k = width ? width / page.width : 0
  const show = eager || near
  return (
    <div
      ref={ref}
      className={twMerge('portal-own-colors relative w-full overflow-hidden bg-white', className)}
      style={{ aspectRatio: `${page.width} / ${page.height}` }}
      aria-hidden="true"
    >
      {show && <img src={brochure.sides[side]} alt="" className="absolute inset-0 h-full w-full object-cover" />}
      {show && k > 0 && side === stamp.page && (
        <div
          className="pointer-events-none absolute origin-top-left"
          style={{ left: stamp.x * k, top: (page.height - stamp.y - stamp.h) * k, width: stamp.w * 8, height: stamp.h * 8, transform: `scale(${k / 8})` }}
        >
          {renderStamp(brochure, brand, ren, 8)}
        </div>
      )}
    </div>
  )
}
