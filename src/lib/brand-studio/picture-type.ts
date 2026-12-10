/**
 * What a picture file really is, read from its first bytes rather than the name or type it came
 * with: a browser labels an upload by its file name, so a PNG saved as "logo.jpg" arrives as a
 * JPEG. Null when it's none of the four kinds the brand studio takes. Plain module (the logo
 * upload route and the server renderer both use it).
 */
export type PictureType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

export function pictureType(b: Uint8Array): PictureType | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 12 && String.fromCharCode(...b.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...b.subarray(8, 12)) === 'WEBP') return 'image/webp'
  if (b.length >= 6 && /^GIF8[79]a$/.test(String.fromCharCode(...b.subarray(0, 6)))) return 'image/gif'
  return null
}
