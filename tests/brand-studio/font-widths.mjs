// Each character's real width in a TrueType font file (its cmap's format-4 table and hmtx), as a share of
// the font size, so the kit test can check the brand studio's width table against the fonts it draws with.
import { readFileSync } from 'node:fs'

export function fontWidths(file) {
  const b = readFileSync(file)
  const tables = {}
  for (let i = 0, n = b.readUInt16BE(4); i < n; i++) tables[b.toString('latin1', 12 + i * 16, 16 + i * 16)] = b.readUInt32BE(20 + i * 16)
  const em = b.readUInt16BE(tables.head + 18)
  const metrics = b.readUInt16BE(tables.hhea + 34)
  const cmap = tables.cmap
  let sub = null
  for (let i = 0, n = b.readUInt16BE(cmap + 2); i < n; i++) {
    const platform = b.readUInt16BE(cmap + 4 + i * 8)
    const encoding = b.readUInt16BE(cmap + 6 + i * 8)
    const at = cmap + b.readUInt32BE(cmap + 8 + i * 8)
    if (platform === 3 && encoding === 1 && b.readUInt16BE(at) === 4) sub = at
  }
  if (sub === null) throw new Error(`${file}: no Unicode cmap`)
  const segs = b.readUInt16BE(sub + 6) / 2
  const ends = sub + 14
  const starts = ends + segs * 2 + 2
  const deltas = starts + segs * 2
  const ranges = deltas + segs * 2
  const glyph = (c) => {
    for (let s = 0; s < segs; s++) {
      if (c > b.readUInt16BE(ends + s * 2)) continue
      const start = b.readUInt16BE(starts + s * 2)
      if (c < start) return 0
      const delta = b.readInt16BE(deltas + s * 2)
      const range = b.readUInt16BE(ranges + s * 2)
      if (!range) return (c + delta) & 0xffff
      const g = b.readUInt16BE(ranges + s * 2 + range + (c - start) * 2)
      return g ? (g + delta) & 0xffff : 0
    }
    return 0
  }
  /** The width of one character, or of a whole string (letters' widths added, no kerning). */
  return (text) => {
    let sum = 0
    for (const ch of text) {
      const g = glyph(ch.codePointAt(0))
      if (!g) throw new Error(`${file}: no glyph for ${JSON.stringify(ch)}`)
      sum += b.readUInt16BE(tables.hmtx + 4 * Math.min(g, metrics - 1)) / em
    }
    return sum
  }
}
