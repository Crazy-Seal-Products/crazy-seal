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

/**
 * Each character's width in Plus Jakarta Sans, the kit's font, in thousandths of the font size, for
 * ' ' (0x20) to '~' (0x7E): the widest of the three weights drawn (500, 700, 800), read from the font
 * files in ./fonts. The kit test checks them against those files.
 */
const ASCII_WIDTHS = [
  180, 400, 532, 956, 647, 1070, 813, 333, 407, 407, 560, 678, 386, 634, 408, 532, 724, 413, 599, 612, 662, 616, 604, 564, 633, 604, 408, 428,
  678, 678, 678, 611, 928, 732, 692, 779, 741, 606, 587, 817, 735, 287, 396, 687, 547, 912, 742, 878, 649, 878, 667, 647, 552, 724, 712, 1032,
  682, 672, 580, 449, 532, 449, 678, 684, 391, 583, 673, 611, 673, 614, 410, 659, 599, 260, 260, 586, 260, 929, 599, 654, 673, 673, 386, 515,
  421, 599, 582, 912, 582, 602, 492, 425, 426, 425, 678,
]
/** The other characters a company name or tagline is likely to have, the same way. */
const OTHER_WIDTHS: Record<string, number> = { '’': 386, '‘': 386, '“': 606, '”': 606, '–': 684, '—': 1014, '·': 408, '•': 698, '…': 808, '®': 694, '©': 952, '™': 1092, '°': 552 }

/**
 * How wide `text` draws in the kit's font, in multiples of its font size: the font's own widths, plus
 * 3% for letter pairs and rounding. Accented letters count as their plain letter (é as e); anything
 * else (other scripts, emoji) counts as a full font size, so it errs on drawing small, not cut off.
 */
export function textUnits(text: string): number {
  let units = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    const plain = ch.normalize('NFD').codePointAt(0) ?? 0
    if (code >= 0x20 && code <= 0x7e) units += ASCII_WIDTHS[code - 0x20]
    else if (OTHER_WIDTHS[ch]) units += OTHER_WIDTHS[ch]
    else if (plain !== code && plain >= 0x20 && plain <= 0x7e) units += ASCII_WIDTHS[plain - 0x20]
    else units += 1000
  }
  return (units / 1000) * 1.03
}

/**
 * Whether words of these widths (in font sizes) wrap into `lines` lines of `width` pixels at `size`,
 * line by line the way the renderer wraps: a word that doesn't fit goes to the next line, and a
 * word is never split, so each must fit a line on its own.
 */
function wrapsInto(words: number[], space: number, size: number, width: number, lines: number): boolean {
  let used = 1
  let line = 0
  for (const word of words) {
    const w = word * size
    if (w > width) return false
    if (line === 0) line = w
    else if (line + space * size + w <= width) line += space * size + w
    else if (++used > lines) return false
    else line = w
  }
  return true
}

/**
 * The pieces a line can break between: the words, except that the renderer (like the Unicode line
 * breaking rules) never breaks after an opening bracket or before a closing one or punctuation,
 * even across a space, so "( Commercial )" or "Roofing , Inc" stays together.
 */
export function unbreakable(text: string): string[] {
  const pieces: string[] = []
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const last = pieces.length - 1
    if (last >= 0 && (/^[)\]}!?,.:;/%”’]/.test(word) || /[([{“‘]$/.test(pieces[last]))) pieces[last] = `${pieces[last]} ${word}`
    else pieces.push(word)
  }
  return pieces
}

/**
 * A font size that fits `text` into `lines` lines of `width` pixels: its full size when there's room,
 * smaller when not, never below 45% (what's still too long is cut at its box's edge, see oneLine).
 * More than one line: the size at which it really wraps into that many, breaking only at spaces
 * (see unbreakable; the renderer also breaks after hyphens, which only ever takes fewer lines).
 */
export function fitWidth(text: string | null | undefined, size: number, width: number, lines = 1): number {
  if (!text) return size
  const floor = size * 0.45
  if (width <= 0) return floor
  if (lines <= 1) return Math.max(floor, Math.min(size, width / textUnits(text)))
  const words = unbreakable(text).map(textUnits)
  const space = textUnits(' ')
  if (wrapsInto(words, space, size, width, lines)) return size
  if (!wrapsInto(words, space, floor, width, lines)) return floor
  let fits = floor
  let tooBig = size
  for (let i = 0; i < 20; i++) {
    const mid = (fits + tooBig) / 2
    if (wrapsInto(words, space, mid, width, lines)) fits = mid
    else tooBig = mid
  }
  return fits
}

/** The width a pill takes: its text and its padding. */
function pillWidth(text: string, fontSize: number, padX: number): number {
  return textUnits(text) * fontSize + padX * 2
}

/** One line, cut at its box's edge if it still doesn't fit: never pushed into what's beside it. */
const oneLine: CSSProperties = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }

/** WCAG contrast between two #rrggbb colors (1 to 21). */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex)
    if (!m) return 0
    const n = parseInt(m[1], 16)
    const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
      const x = v / 255
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
  }
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** Their accent as text on their main color, or the main color's own ink when the accent wouldn't read on it. */
export function accentText(brand: Pick<StudioBrand, 'primary' | 'accent' | 'onPrimary'>): string {
  return contrast(brand.accent, brand.primary) >= 2.2 ? brand.accent : brand.onPrimary
}

/** Their color that reads on a dark photo: the accent if it's light, else the main color if it is, else white. */
export function onDark(brand: Pick<StudioBrand, 'primary' | 'accent'>): string {
  if (contrast(brand.accent, '#0b1220') >= 4.5) return brand.accent
  if (contrast(brand.primary, '#0b1220') >= 4.5) return brand.primary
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

/** The width LogoChip takes at height h (a wide logo makes a wide tile). */
function chipWidth(brand: StudioBrand, h: number, ren: Renderer, maxAspect = 3.2): number {
  if (!brand.logoUrl || !ren.src(brand.logoUrl)) return h
  const pad = h * 0.12
  return (h - pad * 2) * Math.min(Math.max(ren.logoAspect ?? 1.6, 0.6), maxAspect) + pad * 2
}

/** Their logo on a white tile (any logo reads on any color), or their initials in their accent color. */
function LogoChip({ brand, h, ren, radius, shadow = true, maxAspect = 3.2 }: { brand: StudioBrand; h: number; ren: Renderer; radius?: number; shadow?: boolean; maxAspect?: number }) {
  const src = brand.logoUrl ? ren.src(brand.logoUrl) : null
  const r = radius ?? h * 0.18
  if (src) {
    const pad = h * 0.12
    const inner = h - pad * 2
    // A very wide logo is drawn smaller inside a tile no wider than maxAspect, so it leaves room for the name.
    const aspect = Math.min(Math.max(ren.logoAspect ?? 1.6, 0.6), maxAspect)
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

/** Crazy Seal's logo with what the kit calls the contractor (the brand's badge). */
function CertifiedMark({ h, color, ren, fontSize, label }: { h: number; color: string; ren: Renderer; fontSize: number; label: string }) {
  const src = ren.src(CRAZY_SEAL_LOGO)
  return (
    <div style={flex({ alignItems: 'center', gap: h * 0.25 })}>
      {src ? <img src={src} alt="" width={h * CS_LOGO_ASPECT} height={h} style={{ width: h * CS_LOGO_ASPECT, height: h }} /> : null}
      <div style={flex({ color, fontSize, fontWeight: 700 })}>{label}</div>
    </div>
  )
}

/** A check mark drawn with two borders (no font has to carry ✓). */
function Check({ size, color, ink, ring }: { size: number; color: string; ink: string; ring?: string }) {
  return (
    <div style={flex({ alignItems: 'center', justifyContent: 'center', width: size, height: size, borderRadius: size, backgroundColor: color, flexShrink: 0, border: ring ? `${size * 0.06}px solid ${ring}` : undefined })}>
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

/** An outline for an accent pill that would vanish into the main color behind it (an accent the same as the main color). */
function ringFor(brand: Pick<StudioBrand, 'primary' | 'accent' | 'onPrimary'>): string | undefined {
  return contrast(brand.accent, brand.primary) < 1.5 ? rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.6) : undefined
}

function Pill({ text, bg, color, fontSize, padX, padY, ring }: { text: string; bg: string; color: string; fontSize: number; padX: number; padY: number; ring?: string }) {
  return (
    <div
      style={flex({
        alignItems: 'center',
        flexShrink: 0,
        backgroundColor: bg,
        color,
        fontSize,
        fontWeight: 800,
        padding: `${padY}px ${padX}px`,
        borderRadius: 9999,
        whiteSpace: 'nowrap',
        border: ring ? `${Math.max(1, fontSize * 0.08)}px solid ${ring}` : undefined,
      })}
    >
      {text}
    </div>
  )
}

/** The widest a logo tile gets in a contact block, so the name always has room beside it. */
const BAND_LOGO_ASPECT = 2.2

/**
 * How a contact block shares out its width (exported for tests): the name beside the logo; then a
 * row with the phone pill, which shrinks its type once it would pass 55% of the row, and the web
 * address in the rest.
 */
export function bandLayout(brand: StudioBrand, ren: Renderer, k: number, row: { width: number; logo: number; pill: number; padX: number; gap: number; web: number }) {
  const call = brand.phone ? `Call ${brand.phone}` : null
  const nameWidth = row.width - chipWidth(brand, row.logo, ren, BAND_LOGO_ASPECT) - row.gap
  const pillFont = call ? Math.min(row.pill, fitWidth(call, row.pill, row.width * 0.55 - row.padX * 2)) : 0
  const callWidth = call ? pillWidth(call, pillFont, row.padX) : 0
  const site = webLine(brand)
  const besidePhone = row.width - (call ? callWidth + row.gap : 0)
  // A long web address that would shrink below 75% beside the phone gets its own row instead.
  const siteOwnRow = Boolean(call && site && fitWidth(site, row.web, besidePhone) < row.web * 0.75)
  const siteWidth = siteOwnRow ? row.width : besidePhone
  return { call, nameWidth, pillFont, callWidth, siteWidth, siteOwnRow }
}

/**
 * Their contact block: logo, name and badge on one row; the phone pill and web address on a row
 * of their own under it, so neither squeezes the name.
 */
function ContactBlock({ brand, ren, k, width, logo, name, sub, pill, web, gap = 22 }: { brand: StudioBrand; ren: Renderer; k: number; width: number; logo: number; name: number; sub: number; pill: number; web: number; gap?: number }) {
  const site = webLine(brand)
  const soft = rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.78)
  const l = bandLayout(brand, ren, k, { width, logo: logo * k, pill: pill * k, padX: 22 * k, gap: gap * k, web: web * k })
  const siteLine = site ? (
    <div
      style={flex({
        ...oneLine,
        flexShrink: 1,
        minWidth: 0,
        fontSize: fitWidth(site, web * k, l.siteWidth),
        fontWeight: l.call ? 600 : 800,
        color: l.call ? soft : accentText(brand),
        marginTop: l.siteOwnRow ? 10 * k : 0,
      })}
    >
      {site}
    </div>
  ) : null
  return (
    <div style={flex({ flexDirection: 'column', width })}>
      <div style={flex({ alignItems: 'center', gap: gap * k })}>
        <LogoChip brand={brand} h={logo * k} ren={ren} maxAspect={BAND_LOGO_ASPECT} />
        <div style={flex({ flexDirection: 'column', flexGrow: 1, flexShrink: 1, minWidth: 0 })}>
          <div style={flex({ fontSize: fitWidth(brand.name, name * k, l.nameWidth, 2), fontWeight: 800, color: brand.onPrimary, lineHeight: 1.1 })}>{brand.name}</div>
          <div style={flex({ ...oneLine, fontSize: fitWidth(brand.badge, sub * k, l.nameWidth), fontWeight: 700, color: soft, marginTop: 6 * k })}>{brand.badge}</div>
        </div>
      </div>
      {l.call || site ? (
        <div style={flex({ alignItems: 'center', gap: gap * k, marginTop: 16 * k })}>
          {l.call ? <Pill text={l.call} bg={brand.accent} color={brand.onAccent} fontSize={l.pillFont} padX={22 * k} padY={11 * k} ring={ringFor(brand)} /> : null}
          {l.siteOwnRow ? null : siteLine}
        </div>
      ) : null}
      {l.siteOwnRow ? siteLine : null}
    </div>
  )
}

/** Their contact block across the foot of a square post. */
function ContactBand({ brand, ren, k, height, padX, logo, name, sub, pill, web }: { brand: StudioBrand; ren: Renderer; k: number; height: number; padX: number; logo: number; name: number; sub: number; pill: number; web: number }) {
  return (
    <div style={flex({ alignItems: 'center', height: height * k, padding: `0 ${padX * k}px` })}>
      <ContactBlock brand={brand} ren={ren} k={k} width={(1080 - padX * 2) * k} logo={logo} name={name} sub={sub} pill={pill} web={web} />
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
      <div style={flex({ fontSize: kicker * k, fontWeight: 800, letterSpacing: kicker * 0.18 * k, textTransform: 'uppercase', color: accentText(brand) })}>{asset.kicker}</div>
      <div style={flex({ fontSize: size * k, fontWeight: 800, lineHeight: 1.04, color: brand.onPrimary, marginTop: gap * k })}>{headlineText(asset.headline[0])}</div>
      {asset.headline[1] ? <div style={flex({ fontSize: size * k, fontWeight: 800, lineHeight: 1.04, color: accentText(brand) })}>{headlineText(asset.headline[1])}</div> : null}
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
        <CertifiedMark h={44 * k} color={INK} ren={ren} fontSize={21 * k} label={brand.badge} />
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
        <div style={flex({ marginTop: 34 * k })}>
          <ContactBlock brand={brand} ren={ren} k={k} width={952 * k} logo={100} name={40} sub={20} pill={30} web={22} />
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
                <Check size={46 * k} color={brand.accent} ink={brand.onAccent} ring={ringFor(brand)} />
                <div style={flex({ fontSize: 32 * k, fontWeight: 700, color: brand.onPrimary })}>{p}</div>
              </div>
            ))}
          </div>
        ))}
      </div>
      <div style={flex({ flexGrow: 1, padding: `${32 * k}px ${40 * k}px 0` })}>
        <PhotoBox photo={asset.photos[0]} w={1000 * k} h={336 * k} r={24 * k} ren={ren} />
      </div>
      <ContactBand brand={brand} ren={ren} k={k} height={256} padX={46} logo={112} name={40} sub={20} pill={30} web={21} />
    </Root>
  )
}

/** Wide post (1200 × 630): their color and details on the left, the photo on the right. */
function Wide({ asset, brand, ren, k }: Props) {
  const site = webLine(brand)
  // The web line on one line if it reads there (14 or more), else broken after its last "/" (a
  // long page address: crazyseal.com/contractor/ and then the company's part).
  const siteBase = (brand.phone ? 18 : 24) * k
  const cut = site ? site.lastIndexOf('/') + 1 : 0
  const siteRows = site && fitWidth(site, siteBase, 464 * k) < 14 * k && cut > 0 && cut < site.length ? [site.slice(0, cut), site.slice(cut)] : site ? [site] : []
  const siteSize = Math.min(...siteRows.map((row) => fitWidth(row, siteBase, 464 * k)))
  return (
    <Root w={1200 * k} h={630 * k} ren={ren} bg={brand.primary}>
      <div style={flex({ width: 1200 * k, height: 630 * k })}>
        <div style={flex({ flexDirection: 'column', width: 560 * k, height: 630 * k, padding: `${50 * k}px ${48 * k}px ${44 * k}px` })}>
          <Headline asset={asset} brand={brand} k={k} kicker={19} size={50} gap={10} />
          <div style={flex({ flexGrow: 1 })} />
          <div style={flex({ alignItems: 'center', gap: 18 * k })}>
            <LogoChip brand={brand} h={84 * k} ren={ren} maxAspect={BAND_LOGO_ASPECT} />
            <div style={flex({ flexDirection: 'column', flexShrink: 1, minWidth: 0 })}>
              <div style={flex({ fontSize: fitWidth(brand.name, 30 * k, 464 * k - chipWidth(brand, 84 * k, ren, BAND_LOGO_ASPECT) - 18 * k, 2), fontWeight: 800, color: brand.onPrimary, lineHeight: 1.1 })}>{brand.name}</div>
              <div style={flex({ ...oneLine, fontSize: 16 * k, fontWeight: 700, color: rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.72), marginTop: 4 * k })}>
                {brand.badge}
              </div>
            </div>
          </div>
          {brand.phone ? (
            <div style={flex({ marginTop: 20 * k })}>
              <Pill text={`Call ${brand.phone}`} bg={brand.accent} color={brand.onAccent} fontSize={fitWidth(`Call ${brand.phone}`, 26 * k, 464 * k - 44 * k)} padX={22 * k} padY={11 * k} ring={ringFor(brand)} />
            </div>
          ) : null}
          {siteRows.map((row, i) => (
            <div
              key={row}
              style={flex({
                ...oneLine,
                marginTop: i ? 2 * k : (brand.phone ? 10 : 20) * k,
                fontSize: siteSize,
                fontWeight: brand.phone ? 600 : 800,
                color: brand.phone ? rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.82) : accentText(brand),
              })}
            >
              {row}
            </div>
          ))}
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
              <Check size={48 * k} color={brand.accent} ink={brand.onAccent} ring={ringFor(brand)} />
              <div style={flex({ fontSize: 36 * k, fontWeight: 700, color: brand.onPrimary })}>{p}</div>
            </div>
          ))}
        </div>
        <div style={flex({ flexGrow: 1 })} />
        <div style={flex({ alignItems: 'center', gap: 26 * k })}>
          <LogoChip brand={brand} h={128 * k} ren={ren} maxAspect={BAND_LOGO_ASPECT} />
          <div style={flex({ flexDirection: 'column', flexShrink: 1, minWidth: 0 })}>
            <div style={flex({ fontSize: fitWidth(brand.name, 48 * k, 936 * k - chipWidth(brand, 128 * k, ren, BAND_LOGO_ASPECT) - 26 * k, 2), fontWeight: 800, color: brand.onPrimary, lineHeight: 1.1 })}>{brand.name}</div>
            <div style={flex({ ...oneLine, fontSize: 24 * k, fontWeight: 700, color: rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.72), marginTop: 6 * k })}>
              {brand.badge}
            </div>
          </div>
        </div>
        {brand.phone ? (
          <div style={flex({ justifyContent: 'center', marginTop: 34 * k, backgroundColor: brand.accent, color: brand.onAccent, fontSize: fitWidth(`Call ${brand.phone}`, 48 * k, 860 * k), fontWeight: 800, padding: `${26 * k}px 0`, borderRadius: 9999, whiteSpace: 'nowrap', border: ringFor(brand) ? `${3 * k}px solid ${ringFor(brand)}` : undefined })}>
            {`Call ${brand.phone}`}
          </div>
        ) : null}
        {webLine(brand) ? (
          <div style={flex({ ...oneLine, alignSelf: 'center', marginTop: (brand.phone ? 20 : 34) * k, fontSize: fitWidth(webLine(brand), (brand.phone ? 28 : 34) * k, 936 * k), fontWeight: brand.phone ? 600 : 800, color: brand.phone ? rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.85) : accentText(brand) })}>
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
  // The header's name: what's left beside the logo and the phone.
  const phoneFont = brand.phone ? fitWidth(brand.phone, 44 * k, 1147 * k * 0.32) : 0
  const headerText = 1147 * k - chipWidth(brand, 136 * k, ren, BAND_LOGO_ASPECT) - 30 * k * (brand.phone ? 2 : 1) - (brand.phone ? textUnits(brand.phone) * phoneFont : 0)
  // The footer's words: what's left beside the phone pill.
  const footerPill = brand.phone ? fitWidth(brand.phone, 38 * k, 1147 * k * 0.42 - 60 * k) : 0
  const footerText = 1147 * k - (brand.phone ? pillWidth(brand.phone, footerPill, 30 * k) + 24 * k : 0)
  // "Ask <name> for a quote", or "Ask us for a quote" when that wouldn't fit at a readable size (the name is in the header).
  const askFull = `Ask ${brand.name} for a quote`
  const ask = fitWidth(askFull, 36 * k, footerText) >= 20 * k ? askFull : 'Ask us for a quote'
  // A main color as light as the white page gets an outline on its circles.
  const onWhiteRing = contrast(brand.primary, '#ffffff') < 1.5 ? rgba('#0b1220', 0.35) : undefined
  // The tagline: one line when it reads at that size, otherwise two (a tagline is at most 90 letters).
  const tag = brand.tagline ?? brand.badge
  const tagOneLine = fitWidth(tag, 25 * k, headerText)
  const tagTwoLines = tagOneLine < 20 * k
  const tagSize = tagTwoLines ? Math.min(22 * k, fitWidth(tag, 22 * k, headerText, 2)) : tagOneLine
  return (
    <Root w={1275 * k} h={1650 * k} ren={ren} bg="#ffffff">
      <div style={flex({ alignItems: 'center', height: 214 * k, padding: `0 ${64 * k}px`, gap: 30 * k, backgroundColor: brand.primary })}>
        <LogoChip brand={brand} h={136 * k} ren={ren} maxAspect={BAND_LOGO_ASPECT} />
        <div style={flex({ flexDirection: 'column', flexGrow: 1, flexShrink: 1, minWidth: 0 })}>
          <div style={flex({ fontSize: fitWidth(brand.name, 52 * k, headerText, 2), fontWeight: 800, color: brand.onPrimary, lineHeight: 1.08 })}>{brand.name}</div>
          <div style={flex({ ...(tagTwoLines ? { lineHeight: 1.2, maxHeight: tagSize * 2.4 + 1, overflow: 'hidden' } : oneLine), fontSize: tagSize, fontWeight: 600, color: onP, marginTop: 8 * k })}>{tag}</div>
        </div>
        {brand.phone ? <div style={flex({ flexShrink: 0, whiteSpace: 'nowrap', fontSize: phoneFont, fontWeight: 800, color: accentText(brand) })}>{brand.phone}</div> : null}
      </div>
      <div style={flex({ position: 'relative', width: 1275 * k, height: 396 * k })}>
        <PhotoBox photo={asset.photos[0]} w={1275 * k} h={396 * k} ren={ren} />
        <div
          style={flex({
            position: 'absolute',
            left: 0,
            top: 0,
            width: 1275 * k,
            height: 396 * k,
            backgroundImage: 'linear-gradient(90deg, rgba(11,18,32,0.88) 0%, rgba(11,18,32,0.62) 46%, rgba(11,18,32,0) 78%)',
          })}
        />
        <div style={flex({ position: 'absolute', left: 64 * k, top: 62 * k, flexDirection: 'column' })}>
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
            <PhotoBox photo={s.photo} w={361 * k} h={182 * k} r={18 * k} ren={ren} />
            <div style={flex({ alignItems: 'center', gap: 12 * k, marginTop: 18 * k })}>
              <div style={flex({ alignItems: 'center', justifyContent: 'center', width: 38 * k, height: 38 * k, borderRadius: 38 * k, backgroundColor: brand.primary, color: brand.onPrimary, fontSize: 21 * k, fontWeight: 800, border: onWhiteRing ? `${2 * k}px solid ${onWhiteRing}` : undefined })}>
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
            <Check size={32 * k} color={brand.primary} ink={brand.onPrimary} ring={onWhiteRing} />
            <div style={flex({ fontSize: 22 * k, fontWeight: 700, color: INK })}>{p}</div>
          </div>
        ))}
      </div>
      <div style={flex({ flexGrow: 1 })} />
      <div style={flex({ flexDirection: 'column', padding: `${34 * k}px ${64 * k}px ${30 * k}px`, backgroundColor: brand.primary })}>
        <div style={flex({ alignItems: 'center', gap: 24 * k })}>
          <div style={flex({ flexDirection: 'column', flexGrow: 1, flexShrink: 1, minWidth: 0 })}>
            <div style={flex({ ...oneLine, fontSize: fitWidth(ask, 36 * k, footerText), fontWeight: 800, color: brand.onPrimary })}>{ask}</div>
            {site ? (
              <div style={flex({ ...oneLine, fontSize: fitWidth(site, (brand.phone ? 24 : 28) * k, footerText), fontWeight: 800, color: accentText(brand), marginTop: 8 * k })}>
                {site}
              </div>
            ) : null}
            {contactLine ? <div style={flex({ ...oneLine, fontSize: fitWidth(contactLine, 22 * k, footerText), fontWeight: 600, color: onP, marginTop: 6 * k })}>{contactLine}</div> : null}
          </div>
          {brand.phone ? <Pill text={brand.phone} bg={brand.accent} color={brand.onAccent} fontSize={footerPill} padX={30 * k} padY={14 * k} ring={ringFor(brand)} /> : null}
        </div>
        <div style={flex({ alignItems: 'center', marginTop: 24 * k, paddingTop: 18 * k, borderTop: `${1.5 * k}px solid ${rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.22)}` })}>
          <CertifiedMark h={46 * k} color={onP} ren={ren} fontSize={19 * k} label={`${brand.badge}  ·  The Crazy Seal Roofing System`} />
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
        <div style={flex({ ...oneLine, fontSize: fitWidth(brand.name, 92 * k, 1700 * k), fontWeight: 800, color: brand.onPrimary, marginTop: 46 * k })}>{brand.name}</div>
        <div style={flex({ fontSize: 38 * k, fontWeight: 700, color: accentText(brand), marginTop: 10 * k })}>{brand.badge}</div>
        {brand.phone ? (
          <div style={flex({ marginTop: 50 * k })}>
            <Pill text={`Call ${brand.phone}`} bg={brand.accent} color={brand.onAccent} fontSize={fitWidth(`Call ${brand.phone}`, 74 * k, 1500 * k)} padX={64 * k} padY={22 * k} ring={ringFor(brand)} />
          </div>
        ) : null}
        {site ? (
          <div style={flex({ ...oneLine, fontSize: fitWidth(site, (brand.phone ? 38 : 56) * k, 1700 * k), fontWeight: brand.phone ? 600 : 800, color: brand.phone ? rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', 0.85) : accentText(brand), marginTop: (brand.phone ? 28 : 50) * k })}>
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
    // One row 38 points high: the label, the name and a web or email line stacked beside the logo, the phone on the right.
    const boxPill = brand.phone ? fitWidth(brand.phone, 11 * k, 150 * k - 16 * k) : 0
    const right = brand.phone ? pillWidth(brand.phone, boxPill, 8 * k) : 0
    const nameWidth = w * k - 18 * k - 4 * k - chipWidth(brand, (h - 11) * k, ren) - 9 * k * (brand.phone ? 3 : 2) - right
    const detailFull = [site, brand.email].filter(Boolean).join('  ·  ')
    // Both when they fit at a readable size; else the web address alone.
    const detail = detailFull && fitWidth(detailFull, 6.6 * k, nameWidth) >= 5.6 * k ? detailFull : (site ?? brand.email ?? '')
    return (
      <div style={flex({ alignItems: 'center', width: w * k, height: h * k, borderRadius: r * k, backgroundColor: '#ffffff', padding: `0 ${10 * k}px 0 ${8 * k}px`, gap: 9 * k, fontFamily: ren.font })}>
        <div style={flex({ width: 4 * k, height: (h - 12) * k, borderRadius: 4 * k, backgroundColor: brand.primary, flexShrink: 0 })} />
        <LogoChip brand={brand} h={(h - 11) * k} ren={ren} shadow={false} radius={4 * k} />
        <div style={flex({ flexDirection: 'column', flexGrow: 1, flexShrink: 1, minWidth: 0 })}>
          <div style={flex({ ...oneLine, fontSize: 6.2 * k, fontWeight: 800, letterSpacing: 0.9 * k, color: CS_GREEN })}>{label}</div>
          <div style={flex({ ...oneLine, fontSize: fitWidth(brand.name, 12.5 * k, nameWidth), fontWeight: 800, color: '#0B2240', lineHeight: 1.15, marginTop: 1 * k })}>{brand.name}</div>
          {detail ? <div style={flex({ ...oneLine, fontSize: fitWidth(detail, 6.6 * k, nameWidth), fontWeight: 700, color: CS_BLUE, marginTop: 1 * k })}>{detail}</div> : null}
        </div>
        {brand.phone ? <Pill text={brand.phone} bg={brand.accent} color={brand.onAccent} fontSize={boxPill} padX={8 * k} padY={2.6 * k} /> : null}
      </div>
    )
  }
  // The dark box is narrow and tall: the label, the logo and name (two lines at most), then the phone and the web address each on a line.
  const inner = (w - 20) * k
  const nameWidth = inner - chipWidth(brand, 24 * k, ren, BAND_LOGO_ASPECT) - 7 * k
  // One line at 12 points if it fits; two at 11 (or smaller) if not.
  const oneLineSize = fitWidth(brand.name, 12 * k, nameWidth)
  const nameSize = oneLineSize >= 10 * k ? oneLineSize : Math.min(11 * k, fitWidth(brand.name, 11 * k, nameWidth, 2))
  return (
    <div style={flex({ flexDirection: 'column', width: w * k, height: h * k, borderRadius: r * k, backgroundColor: '#1C73A4', padding: `${6 * k}px ${10 * k}px`, fontFamily: ren.font, overflow: 'hidden' })}>
      <div style={flex({ ...oneLine, fontSize: 7 * k, fontWeight: 800, letterSpacing: 0.9 * k, color: CS_YELLOW })}>{label}</div>
      <div style={flex({ alignItems: 'center', gap: 7 * k, marginTop: 3 * k, height: 30 * k, flexShrink: 0 })}>
        <LogoChip brand={brand} h={24 * k} ren={ren} shadow={false} radius={4 * k} maxAspect={BAND_LOGO_ASPECT} />
        <div style={flex({ fontSize: nameSize, fontWeight: 800, color: '#ffffff', lineHeight: 1.12, flexShrink: 1, minWidth: 0, maxHeight: 30 * k, overflow: 'hidden' })}>
          {brand.name}
        </div>
      </div>
      <div style={flex({ flexGrow: 1 })} />
      {brand.phone ? (
        <div style={flex({ flexShrink: 0 })}>
          <Pill text={brand.phone} bg={brand.accent} color={brand.onAccent} fontSize={fitWidth(brand.phone, 10.5 * k, inner - 16 * k)} padX={8 * k} padY={1.8 * k} />
        </div>
      ) : null}
      {site ? <div style={flex({ ...oneLine, fontSize: fitWidth(site, 7 * k, inner), fontWeight: 700, color: '#ffffff', marginTop: 2.5 * k, flexShrink: 0 })}>{site}</div> : null}
    </div>
  )
}

/** Every remote picture the stamp draws. */
export function stampImages(brand: StudioBrand): string[] {
  return brand.logoUrl ? [brand.logoUrl] : []
}
