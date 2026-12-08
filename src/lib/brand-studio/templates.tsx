/* eslint-disable @next/next/no-img-element -- drawn by Satori on the server, where next/image doesn't exist */

/**
 * The marketing kit's designs, drawn with a contractor's brand. Each one is
 * plain JSX with inline styles in the subset Satori draws (flexbox, absolute
 * positions, gradients, rounded corners), so the same element is:
 *
 *   - the preview in the brand studio (the browser draws it, scaled to fit), and
 *   - the file they download (src/lib/brand-studio/render.tsx turns it into a
 *     PNG with next/og, or a PDF for the flyer).
 *
 * Rules for Satori: every element with more than one child is display: flex;
 * a text element holds one string; pictures have a size; no grid, no blur.
 * Every size goes through `k` so a design can be drawn larger (the flyer's PDF
 * is drawn at twice its size).
 */

import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { readableOn } from '@/lib/contractors/theme'
import { webLine, type StudioBrand } from './brand'
import { CRAZY_SEAL_LOGO, FORMATS, flyerLead, flyerSteps, type BrochureAsset, type DesignAsset, type Photo } from './catalog'

export interface Renderer {
  /** The font family for every text. */
  font: string
  /** The address to draw a remote picture from (the server passes ones it already fetched); null skips it. */
  src: (url: string) => string | null
  /** The contractor's logo, width over height, when known: sizes its white tile. */
  logoAspect: number | null
}

const INK = '#0f172a'
const MUTED = '#475569'
const CS_BLUE = '#1A5E96'
const CS_GREEN = '#5BA411'
const CS_YELLOW = '#F9EA1C'
const CS_LOGO_ASPECT = 1000 / 800

/** display: flex plus the style, without undefined values (Satori rejects them). */
const flex = (style: CSSProperties = {}): CSSProperties => {
  const out: Record<string, unknown> = { display: 'flex' }
  for (const [key, value] of Object.entries(style)) if (value !== undefined) out[key] = value
  return out as CSSProperties
}

/** A #rrggbb color at some opacity. */
export function rgba(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return `rgba(0,0,0,${alpha})`
  const n = parseInt(m[1], 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`
}

/** A font size that keeps a long name on its line: smaller as it gets longer, never below 60%. */
export function fit(text: string, size: number, chars: number): number {
  if (text.length <= chars) return size
  return Math.max(size * 0.6, (size * chars) / text.length)
}

/** Their color that reads on a dark photo: the accent if it's light, else the main color if it is, else white. */
export function onDark(brand: Pick<StudioBrand, 'primary' | 'accent'>): string {
  if (readableOn(brand.accent) !== '#ffffff') return brand.accent
  if (readableOn(brand.primary) !== '#ffffff') return brand.primary
  return '#ffffff'
}

/* ----------------------------------------------------------------- pieces */

function PhotoBox({ photo, w, h, r = 0, ren, style }: { photo: Photo | null | undefined; w: number; h: number; r?: number; ren: Renderer; style?: CSSProperties }) {
  const src = photo ? ren.src(photo.src) : null
  // Cover the box, keeping the photo's focus (its labelled bottom, say) in view.
  const aspect = photo?.aspect ?? 1
  const scale = Math.max(w / aspect, h)
  const rw = aspect * scale
  const rh = scale
  const left = (w - rw) / 2
  const top = photo?.focus === 'top' ? 0 : photo?.focus === 'bottom' ? h - rh : (h - rh) / 2
  return (
    <div style={flex({ position: 'relative', width: w, height: h, overflow: 'hidden', borderRadius: r, backgroundColor: '#1f2937', flexShrink: 0, ...style })}>
      {src ? <img src={src} alt="" width={rw} height={rh} style={{ position: 'absolute', left, top, width: rw, height: rh }} /> : null}
    </div>
  )
}

/** Their logo on a white tile (any logo reads on any color), or their initials in their accent color. */
function LogoChip({ brand, h, ren, radius, shadow = true }: { brand: StudioBrand; h: number; ren: Renderer; radius?: number; shadow?: boolean }) {
  const src = brand.logoUrl ? ren.src(brand.logoUrl) : null
  const r = radius ?? h * 0.18
  if (src) {
    const pad = h * 0.12
    const inner = h - pad * 2
    const aspect = Math.min(Math.max(ren.logoAspect ?? 1.6, 0.6), 3.2)
    const iw = inner * aspect
    return (
      <div
        style={flex({
          alignItems: 'center',
          justifyContent: 'center',
          height: h,
          width: iw + pad * 2,
          padding: pad,
          backgroundColor: '#ffffff',
          borderRadius: r,
          flexShrink: 0,
          boxShadow: shadow ? `0 ${h * 0.08}px ${h * 0.22}px rgba(0,0,0,0.22)` : undefined,
        })}
      >
        <img src={src} alt="" width={iw} height={inner} style={{ width: iw, height: inner, objectFit: 'contain' }} />
      </div>
    )
  }
  return (
    <div
      style={flex({
        alignItems: 'center',
        justifyContent: 'center',
        width: h,
        height: h,
        borderRadius: r,
        backgroundColor: brand.accent,
        color: brand.onAccent,
        fontSize: h * 0.4,
        fontWeight: 800,
        flexShrink: 0,
        boxShadow: shadow ? `0 ${h * 0.08}px ${h * 0.22}px rgba(0,0,0,0.22)` : undefined,
      })}
    >
      {brand.initials}
    </div>
  )
}

/** Crazy Seal's logo with "Certified Crazy Seal installer". */
function CertifiedMark({ h, color, ren, fontSize, label = 'Certified Crazy Seal installer' }: { h: number; color: string; ren: Renderer; fontSize: number; label?: string }) {
  const src = ren.src(CRAZY_SEAL_LOGO)
  return (
    <div style={flex({ alignItems: 'center', gap: h * 0.25 })}>
      {src ? <img src={src} alt="" width={h * CS_LOGO_ASPECT} height={h} style={{ width: h * CS_LOGO_ASPECT, height: h }} /> : null}
      <div style={flex({ color, fontSize, fontWeight: 700 })}>{label}</div>
    </div>
  )
}

/** A check mark drawn with two borders (no font has to carry ✓). */
function Check({ size, color, ink }: { size: number; color: string; ink: string }) {
  return (
    <div style={flex({ alignItems: 'center', justifyContent: 'center', width: size, height: size, borderRadius: size, backgroundColor: color, flexShrink: 0 })}>
      <div
        style={flex({
          width: size * 0.24,
          height: size * 0.46,
          borderRight: `${size * 0.11}px solid ${ink}`,
          borderBottom: `${size * 0.11}px solid ${ink}`,
          transform: 'rotate(45deg)',
          marginTop: -size * 0.08,
        })}
      />
    </div>
  )
}

function Pill({ text, bg, color, fontSize, padX, padY }: { text: string; bg: string; color: string; fontSize: number; padX: number; padY: number }) {
  return (
    <div style={flex({ alignItems: 'center', backgroundColor: bg, color, fontSize, fontWeight: 800, padding: `${padY}px ${padX}px`, borderRadius: 9999, whiteSpace: 'nowrap' })}>
      {text}
    </div>
  )
}

/** The web address under a name: quiet beside a phone pill, in their accent color when it's the only way to reach them. */
function WebUnderName({ brand, k, size, chars = 34 }: { brand: StudioBrand; k: number; size: number; chars?: number }) {
  const site = webLine(brand)
  if (!site) return null
  return (
    <div
      style={flex({
        fontSize: fit(site, size * k, chars),
        fontWeight: brand.phone ? 600 : 800,
        color: brand.phone ? rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.82) : brand.accent,
        marginTop: 6 * k,
      })}
    >
      {site}
    </div>
  )
}

/** Logo, name and "Certified…" on the left; the phone pill and web address on the right (under the name without a phone). */
function ContactBand({ brand, ren, k, height, padX, logo, name, sub, pill, web }: { brand: StudioBrand; ren: Renderer; k: number; height: number; padX: number; logo: number; name: number; sub: number; pill: number; web: number }) {
  const site = webLine(brand)
  const soft = rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.78)
  return (
    <div style={flex({ alignItems: 'center', height: height * k, padding: `0 ${padX * k}px`, gap: 26 * k })}>
      <LogoChip brand={brand} h={logo * k} ren={ren} />
      <div style={flex({ flexDirection: 'column', flexGrow: 1, flexShrink: 1, minWidth: 0 })}>
        <div style={flex({ fontSize: fit(brand.name, name * k, brand.phone ? 22 : 30), fontWeight: 800, color: brand.onPrimary, lineHeight: 1.1 })}>{brand.name}</div>
        <div style={flex({ fontSize: sub * k, fontWeight: 700, color: soft, marginTop: 6 * k })}>Certified Crazy Seal installer</div>
        {!brand.phone && site ? <div style={flex({ fontSize: fit(site, web * k, 40), fontWeight: 700, color: brand.accent, marginTop: 8 * k })}>{site}</div> : null}
      </div>
      {brand.phone ? (
        <div style={flex({ flexDirection: 'column', alignItems: 'flex-end', flexShrink: 0 })}>
          <Pill text={`Call ${brand.phone}`} bg={brand.accent} color={brand.onAccent} fontSize={pill * k} padX={24 * k} padY={13 * k} />
          {site ? <div style={flex({ fontSize: fit(site, web * k, 34), fontWeight: 600, color: soft, marginTop: 10 * k })}>{site}</div> : null}
        </div>
      ) : null}
    </div>
  )
}

/** A headline line as drawn: display type without its closing full stop (Satori sets it apart at these sizes). */
export function headlineText(line: string): string {
  return line.replace(/\.$/, '')
}

function Headline({ asset, brand, k, kicker, size, gap = 12 }: { asset: DesignAsset; brand: StudioBrand; k: number; kicker: number; size: number; gap?: number }) {
  return (
    <div style={flex({ flexDirection: 'column' })}>
      <div style={flex({ fontSize: kicker * k, fontWeight: 800, letterSpacing: kicker * 0.18 * k, textTransform: 'uppercase', color: brand.accent })}>{asset.kicker}</div>
      <div style={flex({ fontSize: size * k, fontWeight: 800, lineHeight: 1.04, color: brand.onPrimary, marginTop: gap * k })}>{headlineText(asset.headline[0])}</div>
      {asset.headline[1] ? <div style={flex({ fontSize: size * k, fontWeight: 800, lineHeight: 1.04, color: brand.accent })}>{headlineText(asset.headline[1])}</div> : null}
    </div>
  )
}

function Labelled({ photo, label, w, h, r, ren, brand, k, after }: { photo: Photo; label: string; w: number; h: number; r: number; ren: Renderer; brand: StudioBrand; k: number; after: boolean }) {
  return (
    <div style={flex({ position: 'relative', width: w, height: h })}>
      <PhotoBox photo={photo} w={w} h={h} r={r} ren={ren} />
      <div style={flex({ position: 'absolute', left: 20 * k, bottom: 20 * k })}>
        <Pill text={label} bg={after ? brand.accent : 'rgba(15,23,42,0.82)'} color={after ? brand.onAccent : '#ffffff'} fontSize={26 * k} padX={20 * k} padY={9 * k} />
      </div>
    </div>
  )
}

/* -------------------------------------------------------------- templates */

function Root({ w, h, ren, bg, children }: { w: number; h: number; ren: Renderer; bg: string; children: ReactNode }) {
  return (
    <div style={flex({ position: 'relative', flexDirection: 'column', width: w, height: h, backgroundColor: bg, fontFamily: ren.font, overflow: 'hidden' })}>
      {children}
    </div>
  )
}

/** Square post: headline, a framed photo (before and after), and their contact band. */
function Framed({ asset, brand, ren, k }: Props) {
  return (
    <Root w={1080 * k} h={1080 * k} ren={ren} bg={brand.primary}>
      <div style={flex({ flexDirection: 'column', height: 252 * k, padding: `${60 * k}px ${64 * k}px 0` })}>
        <Headline asset={asset} brand={brand} k={k} kicker={26} size={66} />
      </div>
      <div style={flex({ padding: `0 ${40 * k}px` })}>
        <PhotoBox photo={asset.photos[0]} w={1000 * k} h={560 * k} r={28 * k} ren={ren} />
      </div>
      <ContactBand brand={brand} ren={ren} k={k} height={268} padX={46} logo={120} name={42} sub={21} pill={32} web={22} />
    </Root>
  )
}

/** Square post: headline, the before and the after side by side, and their contact band. */
function BeforeAfter({ asset, brand, ren, k }: Props) {
  return (
    <Root w={1080 * k} h={1080 * k} ren={ren} bg={brand.primary}>
      <div style={flex({ flexDirection: 'column', height: 252 * k, padding: `${60 * k}px ${64 * k}px 0` })}>
        <Headline asset={asset} brand={brand} k={k} kicker={26} size={66} />
      </div>
      <div style={flex({ padding: `0 ${40 * k}px`, gap: 16 * k })}>
        <Labelled photo={asset.photos[0]} label="BEFORE" w={492 * k} h={560 * k} r={24 * k} ren={ren} brand={brand} k={k} after={false} />
        <Labelled photo={asset.photos[1]} label="AFTER" w={492 * k} h={560 * k} r={24 * k} ren={ren} brand={brand} k={k} after />
      </div>
      <ContactBand brand={brand} ren={ren} k={k} height={268} padX={46} logo={120} name={42} sub={21} pill={32} web={22} />
    </Root>
  )
}

/** Square post: a full photo fading into their color, the headline and their details over it. */
function Hero({ asset, brand, ren, k }: Props) {
  return (
    <Root w={1080 * k} h={1080 * k} ren={ren} bg={brand.primary}>
      <PhotoBox photo={asset.photos[0]} w={1080 * k} h={1080 * k} ren={ren} style={{ position: 'absolute', left: 0, top: 0 }} />
      <div
        style={flex({
          position: 'absolute',
          left: 0,
          top: 0,
          width: 1080 * k,
          height: 1080 * k,
          backgroundImage: `linear-gradient(180deg, ${rgba(brand.primary, 0)} 22%, ${rgba(brand.primary, 0.88)} 56%, ${brand.primary} 82%)`,
        })}
      />
      <div style={flex({ position: 'absolute', left: 48 * k, top: 48 * k, backgroundColor: '#ffffff', borderRadius: 9999, padding: `${10 * k}px ${22 * k}px ${10 * k}px ${14 * k}px` })}>
        <CertifiedMark h={44 * k} color={INK} ren={ren} fontSize={21 * k} />
      </div>
      <div style={flex({ position: 'absolute', left: 64 * k, right: 64 * k, bottom: 60 * k, flexDirection: 'column' })}>
        <Headline asset={asset} brand={brand} k={k} kicker={28} size={74} />
        {asset.points.length ? (
          <div style={flex({ marginTop: 22 * k, gap: 12 * k })}>
            {asset.points.map((p) => (
              <Pill key={p} text={p} bg={rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.14)} color={brand.onPrimary} fontSize={24 * k} padX={20 * k} padY={9 * k} />
            ))}
          </div>
        ) : null}
        <div style={flex({ alignItems: 'center', marginTop: 40 * k, gap: 24 * k })}>
          <LogoChip brand={brand} h={108 * k} ren={ren} />
          <div style={flex({ flexDirection: 'column', flexGrow: 1, flexShrink: 1, minWidth: 0 })}>
            <div style={flex({ fontSize: fit(brand.name, 40 * k, brand.phone ? 22 : 30), fontWeight: 800, color: brand.onPrimary, lineHeight: 1.1 })}>{brand.name}</div>
            <WebUnderName brand={brand} k={k} size={22} chars={brand.phone ? 28 : 44} />
          </div>
          {brand.phone ? <Pill text={`Call ${brand.phone}`} bg={brand.accent} color={brand.onAccent} fontSize={32 * k} padX={24 * k} padY={13 * k} /> : null}
        </div>
      </div>
    </Root>
  )
}

/** Square post: six reasons with checks, a photo strip and their contact band. */
function Traits({ asset, brand, ren, k }: Props) {
  const rows = [asset.points.slice(0, 2), asset.points.slice(2, 4), asset.points.slice(4, 6)]
  return (
    <Root w={1080 * k} h={1080 * k} ren={ren} bg={brand.primary}>
      <div style={flex({ flexDirection: 'column', padding: `${60 * k}px ${64 * k}px 0` })}>
        <Headline asset={asset} brand={brand} k={k} kicker={26} size={56} />
      </div>
      <div style={flex({ flexDirection: 'column', padding: `${34 * k}px ${64 * k}px 0`, gap: 22 * k })}>
        {rows.map((pair, i) => (
          <div key={i} style={flex({ gap: 24 * k })}>
            {pair.map((p) => (
              <div key={p} style={flex({ alignItems: 'center', width: 464 * k, gap: 18 * k })}>
                <Check size={46 * k} color={brand.accent} ink={brand.onAccent} />
                <div style={flex({ fontSize: 32 * k, fontWeight: 700, color: brand.onPrimary })}>{p}</div>
              </div>
            ))}
          </div>
        ))}
      </div>
      <div style={flex({ flexGrow: 1, padding: `${32 * k}px ${40 * k}px 0` })}>
        <PhotoBox photo={asset.photos[0]} w={1000 * k} h={352 * k} r={24 * k} ren={ren} />
      </div>
      <ContactBand brand={brand} ren={ren} k={k} height={240} padX={46} logo={112} name={40} sub={20} pill={30} web={21} />
    </Root>
  )
}

/** Wide post (1200 × 630): their color and details on the left, the photo on the right. */
function Wide({ asset, brand, ren, k }: Props) {
  const site = webLine(brand)
  return (
    <Root w={1200 * k} h={630 * k} ren={ren} bg={brand.primary}>
      <div style={flex({ width: 1200 * k, height: 630 * k })}>
        <div style={flex({ flexDirection: 'column', width: 560 * k, height: 630 * k, padding: `${50 * k}px ${48 * k}px ${44 * k}px` })}>
          <Headline asset={asset} brand={brand} k={k} kicker={19} size={50} gap={10} />
          <div style={flex({ flexGrow: 1 })} />
          <div style={flex({ alignItems: 'center', gap: 18 * k })}>
            <LogoChip brand={brand} h={84 * k} ren={ren} />
            <div style={flex({ flexDirection: 'column', flexShrink: 1, minWidth: 0 })}>
              <div style={flex({ fontSize: fit(brand.name, 30 * k, 20), fontWeight: 800, color: brand.onPrimary, lineHeight: 1.1 })}>{brand.name}</div>
              <div style={flex({ fontSize: 16 * k, fontWeight: 700, color: rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.72), marginTop: 4 * k })}>
                Certified Crazy Seal installer
              </div>
            </div>
          </div>
          <div style={flex({ alignItems: 'center', marginTop: 22 * k, gap: 16 * k })}>
            {brand.phone ? <Pill text={`Call ${brand.phone}`} bg={brand.accent} color={brand.onAccent} fontSize={26 * k} padX={22 * k} padY={11 * k} /> : null}
            {site ? (
              <div style={flex({ fontSize: fit(site, (brand.phone ? 17 : 22) * k, brand.phone ? 22 : 40), fontWeight: brand.phone ? 600 : 800, color: brand.phone ? rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.82) : brand.accent })}>
                {site}
              </div>
            ) : null}
          </div>
        </div>
        <div style={flex({ width: 10 * k, height: 630 * k, backgroundColor: brand.accent })} />
        <PhotoBox photo={asset.photos[0]} w={630 * k} h={630 * k} ren={ren} />
      </div>
    </Root>
  )
}

/** Story (1080 × 1920): the photo on top, then the headline, three promises and a big call button. */
function Story({ asset, brand, ren, k }: Props) {
  return (
    <Root w={1080 * k} h={1920 * k} ren={ren} bg={brand.primary}>
      <PhotoBox photo={asset.photos[0]} w={1080 * k} h={940 * k} ren={ren} />
      <div style={flex({ width: 1080 * k, height: 12 * k, backgroundColor: brand.accent })} />
      <div style={flex({ flexDirection: 'column', flexGrow: 1, padding: `${56 * k}px ${72 * k}px ${54 * k}px` })}>
        <Headline asset={asset} brand={brand} k={k} kicker={30} size={84} gap={14} />
        <div style={flex({ flexDirection: 'column', marginTop: 38 * k, gap: 20 * k })}>
          {asset.points.slice(0, 3).map((p) => (
            <div key={p} style={flex({ alignItems: 'center', gap: 20 * k })}>
              <Check size={48 * k} color={brand.accent} ink={brand.onAccent} />
              <div style={flex({ fontSize: 36 * k, fontWeight: 700, color: brand.onPrimary })}>{p}</div>
            </div>
          ))}
        </div>
        <div style={flex({ flexGrow: 1 })} />
        <div style={flex({ alignItems: 'center', gap: 26 * k })}>
          <LogoChip brand={brand} h={128 * k} ren={ren} />
          <div style={flex({ flexDirection: 'column', flexShrink: 1, minWidth: 0 })}>
            <div style={flex({ fontSize: fit(brand.name, 48 * k, 22), fontWeight: 800, color: brand.onPrimary, lineHeight: 1.1 })}>{brand.name}</div>
            <div style={flex({ fontSize: 24 * k, fontWeight: 700, color: rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.72), marginTop: 6 * k })}>
              Certified Crazy Seal installer
            </div>
          </div>
        </div>
        {brand.phone ? (
          <div style={flex({ justifyContent: 'center', marginTop: 34 * k, backgroundColor: brand.accent, color: brand.onAccent, fontSize: 48 * k, fontWeight: 800, padding: `${26 * k}px 0`, borderRadius: 9999 })}>
            {`Call ${brand.phone}`}
          </div>
        ) : null}
        {webLine(brand) ? (
          <div style={flex({ justifyContent: 'center', marginTop: (brand.phone ? 20 : 34) * k, fontSize: fit(webLine(brand) ?? '', (brand.phone ? 28 : 34) * k, 40), fontWeight: brand.phone ? 600 : 800, color: brand.phone ? rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.85) : brand.accent })}>
            {webLine(brand) ?? ''}
          </div>
        ) : null}
      </div>
    </Root>
  )
}

/** Flyer (letter, 1275 × 1650 at 150 dpi): header in their color, the photo and headline, the three steps, their details. */
function Flyer({ asset, brand, ren, k }: Props) {
  const { heading, steps } = flyerSteps(asset)
  const onP = rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.84)
  const site = webLine(brand)
  const contactLine = [brand.email, brand.place].filter(Boolean).join('  ·  ')
  return (
    <Root w={1275 * k} h={1650 * k} ren={ren} bg="#ffffff">
      <div style={flex({ alignItems: 'center', height: 214 * k, padding: `0 ${64 * k}px`, gap: 30 * k, backgroundColor: brand.primary })}>
        <LogoChip brand={brand} h={136 * k} ren={ren} />
        <div style={flex({ flexDirection: 'column', flexGrow: 1, flexShrink: 1, minWidth: 0 })}>
          <div style={flex({ fontSize: fit(brand.name, 52 * k, 24), fontWeight: 800, color: brand.onPrimary, lineHeight: 1.08 })}>{brand.name}</div>
          <div style={flex({ fontSize: 25 * k, fontWeight: 600, color: onP, marginTop: 8 * k })}>{brand.tagline ?? 'Certified Crazy Seal installer'}</div>
        </div>
        <div style={flex({ flexDirection: 'column', alignItems: 'flex-end', flexShrink: 0 })}>
          {brand.phone ? <div style={flex({ fontSize: 44 * k, fontWeight: 800, color: brand.accent })}>{brand.phone}</div> : null}
          {site ? <div style={flex({ fontSize: 23 * k, fontWeight: 600, color: onP, marginTop: 6 * k })}>{site}</div> : null}
        </div>
      </div>
      <div style={flex({ position: 'relative', width: 1275 * k, height: 430 * k })}>
        <PhotoBox photo={asset.photos[0]} w={1275 * k} h={430 * k} ren={ren} />
        <div
          style={flex({
            position: 'absolute',
            left: 0,
            top: 0,
            width: 1275 * k,
            height: 430 * k,
            backgroundImage: 'linear-gradient(90deg, rgba(11,18,32,0.88) 0%, rgba(11,18,32,0.62) 46%, rgba(11,18,32,0) 78%)',
          })}
        />
        <div style={flex({ position: 'absolute', left: 64 * k, top: 76 * k, flexDirection: 'column' })}>
          <div style={flex({ fontSize: 26 * k, fontWeight: 800, letterSpacing: 4.6 * k, textTransform: 'uppercase', color: onDark(brand) })}>{asset.kicker}</div>
          <div style={flex({ fontSize: 76 * k, fontWeight: 800, lineHeight: 1.04, color: '#ffffff', marginTop: 12 * k })}>{headlineText(asset.headline[0])}</div>
          <div style={flex({ fontSize: 76 * k, fontWeight: 800, lineHeight: 1.04, color: onDark(brand) })}>{headlineText(asset.headline[1])}</div>
        </div>
      </div>
      <div style={flex({ padding: `${40 * k}px ${64 * k}px 0`, fontSize: 29 * k, fontWeight: 500, lineHeight: 1.45, color: '#1e293b' })}>{flyerLead(asset, brand.name)}</div>
      <div style={flex({ flexDirection: 'column', padding: `${36 * k}px ${64 * k}px 0` })}>
        <div style={flex({ fontSize: 36 * k, fontWeight: 800, color: INK })}>{heading}</div>
        <div style={flex({ width: 76 * k, height: 8 * k, borderRadius: 8 * k, backgroundColor: brand.primary, marginTop: 12 * k })} />
      </div>
      <div style={flex({ padding: `${26 * k}px ${64 * k}px 0`, gap: 32 * k })}>
        {steps.map((s, i) => (
          <div key={s.title} style={flex({ flexDirection: 'column', width: 361 * k })}>
            <PhotoBox photo={s.photo} w={361 * k} h={196 * k} r={18 * k} ren={ren} />
            <div style={flex({ alignItems: 'center', gap: 12 * k, marginTop: 18 * k })}>
              <div style={flex({ alignItems: 'center', justifyContent: 'center', width: 38 * k, height: 38 * k, borderRadius: 38 * k, backgroundColor: brand.primary, color: brand.onPrimary, fontSize: 21 * k, fontWeight: 800 })}>
                {String(i + 1)}
              </div>
              <div style={flex({ fontSize: 27 * k, fontWeight: 800, color: INK })}>{s.title}</div>
            </div>
            <div style={flex({ fontSize: 20 * k, fontWeight: 500, lineHeight: 1.42, color: MUTED, marginTop: 10 * k })}>{s.body}</div>
          </div>
        ))}
      </div>
      <div style={flex({ padding: `${30 * k}px ${64 * k}px 0`, gap: 14 * k, flexWrap: 'wrap' })}>
        {asset.points.map((p) => (
          <div key={p} style={flex({ alignItems: 'center', gap: 12 * k, padding: `${10 * k}px ${20 * k}px ${10 * k}px ${12 * k}px`, borderRadius: 9999, backgroundColor: '#f1f5f9' })}>
            <Check size={32 * k} color={brand.primary} ink={brand.onPrimary} />
            <div style={flex({ fontSize: 22 * k, fontWeight: 700, color: INK })}>{p}</div>
          </div>
        ))}
      </div>
      <div style={flex({ flexGrow: 1 })} />
      <div style={flex({ flexDirection: 'column', padding: `${34 * k}px ${64 * k}px ${30 * k}px`, backgroundColor: brand.primary })}>
        <div style={flex({ alignItems: 'center', gap: 24 * k })}>
          <div style={flex({ flexDirection: 'column', flexGrow: 1, flexShrink: 1, minWidth: 0 })}>
            <div style={flex({ fontSize: fit(`Ask ${brand.name} for a quote`, 36 * k, 34), fontWeight: 800, color: brand.onPrimary })}>{`Ask ${brand.name} for a quote`}</div>
            {contactLine ? <div style={flex({ fontSize: 22 * k, fontWeight: 600, color: onP, marginTop: 8 * k })}>{contactLine}</div> : null}
            {!brand.phone && site ? <div style={flex({ fontSize: fit(site, 30 * k, 40), fontWeight: 800, color: brand.accent, marginTop: 10 * k })}>{site}</div> : null}
          </div>
          {brand.phone ? <Pill text={brand.phone} bg={brand.accent} color={brand.onAccent} fontSize={38 * k} padX={30 * k} padY={14 * k} /> : null}
        </div>
        <div style={flex({ alignItems: 'center', marginTop: 24 * k, paddingTop: 18 * k, borderTop: `${1.5 * k}px solid ${rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.22)}` })}>
          <CertifiedMark h={46 * k} color={onP} ren={ren} fontSize={19 * k} label="Certified Crazy Seal installer  ·  The Crazy Seal Roofing System" />
        </div>
      </div>
    </Root>
  )
}

/** Video end card (1920 × 1080): their logo, name and phone, big and centered. */
function EndCard({ brand, ren, k }: Props) {
  const site = webLine(brand)
  return (
    <Root w={1920 * k} h={1080 * k} ren={ren} bg={brand.primary}>
      <div style={flex({ position: 'absolute', left: 560 * k, top: -420 * k, width: 800 * k, height: 800 * k, borderRadius: 800 * k, backgroundColor: rgba(brand.accent, 0.16) })} />
      <div style={flex({ position: 'absolute', left: 0, top: 0, width: 1920 * k, height: 1080 * k, flexDirection: 'column', alignItems: 'center', justifyContent: 'center' })}>
        <LogoChip brand={brand} h={230 * k} ren={ren} />
        <div style={flex({ fontSize: fit(brand.name, 92 * k, 26), fontWeight: 800, color: brand.onPrimary, marginTop: 46 * k })}>{brand.name}</div>
        <div style={flex({ fontSize: 38 * k, fontWeight: 700, color: brand.accent, marginTop: 10 * k })}>Certified Crazy Seal installer</div>
        {brand.phone ? (
          <div style={flex({ marginTop: 50 * k })}>
            <Pill text={`Call ${brand.phone}`} bg={brand.accent} color={brand.onAccent} fontSize={74 * k} padX={64 * k} padY={22 * k} />
          </div>
        ) : null}
        {site ? (
          <div style={flex({ fontSize: fit(site, (brand.phone ? 38 : 56) * k, 44), fontWeight: brand.phone ? 600 : 800, color: brand.phone ? rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.85) : brand.accent, marginTop: (brand.phone ? 28 : 50) * k })}>
            {site}
          </div>
        ) : null}
      </div>
    </Root>
  )
}

interface Props {
  asset: DesignAsset
  brand: StudioBrand
  ren: Renderer
  k: number
}

const TEMPLATES = { framed: Framed, beforeAfter: BeforeAfter, hero: Hero, traits: Traits, wide: Wide, story: Story, flyer: Flyer, endcard: EndCard }

/** The design drawn with this brand, `k` times its format's size. */
export function renderDesign(asset: DesignAsset, brand: StudioBrand, ren: Renderer, k = 1): ReactElement {
  const Template = TEMPLATES[asset.template]
  return <Template asset={asset} brand={brand} ren={ren} k={k} />
}

/** A design's size in pixels at `k`. */
export function designSize(asset: DesignAsset, k = 1): { width: number; height: number } {
  const f = FORMATS[asset.format]
  return { width: Math.round(f.width * k), height: Math.round(f.height * k) }
}

/* ------------------------------------------------------- brochure stamp */

/**
 * What goes into a brochure's "contact your dealer" box: their logo, name and
 * contact details, `k` pixels to the point. Light boxes are white with Crazy
 * Seal's navy type and a bar of their color; dark ones are Crazy Seal blue
 * with white type. The PDF gets it as a picture laid over the box.
 */
export function renderStamp(brochure: BrochureAsset, brand: StudioBrand, ren: Renderer, k: number): ReactElement {
  const { w, h, r, tone } = brochure.stamp
  const site = webLine(brand)
  const label = 'YOUR CRAZY SEAL INSTALLER'
  if (tone === 'light') {
    const detail = [site, brand.email].filter(Boolean).join('  ·  ')
    return (
      <div style={flex({ alignItems: 'center', width: w * k, height: h * k, borderRadius: r * k, backgroundColor: '#ffffff', padding: `0 ${10 * k}px 0 ${8 * k}px`, gap: 9 * k, fontFamily: ren.font })}>
        <div style={flex({ width: 4 * k, height: (h - 12) * k, borderRadius: 4 * k, backgroundColor: brand.primary, flexShrink: 0 })} />
        <LogoChip brand={brand} h={(h - 11) * k} ren={ren} shadow={false} radius={4 * k} />
        <div style={flex({ flexDirection: 'column', flexGrow: 1, flexShrink: 1, minWidth: 0 })}>
          <div style={flex({ fontSize: 6.2 * k, fontWeight: 800, letterSpacing: 0.9 * k, color: CS_GREEN })}>{label}</div>
          <div style={flex({ fontSize: fit(brand.name, 13 * k, 30), fontWeight: 800, color: '#0B2240', lineHeight: 1.1, marginTop: 1.5 * k })}>{brand.name}</div>
        </div>
        <div style={flex({ flexDirection: 'column', alignItems: 'flex-end', flexShrink: 0 })}>
          {brand.phone ? <Pill text={brand.phone} bg={brand.accent} color={brand.onAccent} fontSize={11 * k} padX={8 * k} padY={2.6 * k} /> : null}
          {detail ? <div style={flex({ fontSize: 6.6 * k, fontWeight: 700, color: CS_BLUE, marginTop: 2.4 * k })}>{detail}</div> : null}
        </div>
      </div>
    )
  }
  return (
    <div style={flex({ flexDirection: 'column', width: w * k, height: h * k, borderRadius: r * k, backgroundColor: '#1C73A4', padding: `${8 * k}px ${10 * k}px`, fontFamily: ren.font })}>
      <div style={flex({ fontSize: 7 * k, fontWeight: 800, letterSpacing: 0.9 * k, color: CS_YELLOW })}>{label}</div>
      <div style={flex({ alignItems: 'center', gap: 7 * k, marginTop: 5 * k })}>
        <LogoChip brand={brand} h={28 * k} ren={ren} shadow={false} radius={4 * k} />
        <div style={flex({ fontSize: fit(brand.name, 13 * k, 26), fontWeight: 800, color: '#ffffff', lineHeight: 1.12, flexShrink: 1 })}>{brand.name}</div>
      </div>
      <div style={flex({ flexGrow: 1 })} />
      <div style={flex({ alignItems: 'center', gap: 6 * k })}>
        {brand.phone ? <Pill text={brand.phone} bg={brand.accent} color={brand.onAccent} fontSize={11 * k} padX={8 * k} padY={2.6 * k} /> : null}
        {site ? <div style={flex({ fontSize: 7 * k, fontWeight: 700, color: '#ffffff', flexShrink: 1 })}>{site}</div> : null}
      </div>
    </div>
  )
}

/** Every remote picture the stamp draws. */
export function stampImages(brand: StudioBrand): string[] {
  return brand.logoUrl ? [brand.logoUrl] : []
}
