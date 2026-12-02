/**
 * The photos the public and portal forms take, shared by the browser
 * (PhotoUploadField) and the server (/api/upload/presign) so they agree.
 *
 * JPEG, PNG, WebP and HEIC/HEIF: what phones and cameras produce and what a
 * browser or Preview can show. Not SVG (it can carry script, and uploads are
 * served from a crazyseal.com subdomain), and not GIF, BMP or TIFF, which the
 * site never needs and staff can't view in a browser.
 */

export const PHOTO_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
}

const EXT_TO_TYPE: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
}

/** 25 MB: well above any phone photo, and the same limit the portal's project photos use. */
export const MAX_PHOTO_BYTES = 25 * 1024 * 1024

export const PHOTO_TYPES_LABEL = 'JPG, PNG, HEIC or WebP'

/**
 * The Content-Type and extension to store a photo with, or null when it
 * isn't one we take. Browsers often report HEIC with an empty type or
 * application/octet-stream, so the file name's extension decides then; a
 * stated type always wins over the name.
 */
export function resolvePhotoType(fileName: string, fileType: string): { contentType: string; ext: string } | null {
  const type = (fileType || '').toLowerCase().trim()
  if (type === 'image/jpg' || type === 'image/pjpeg') return { contentType: 'image/jpeg', ext: 'jpg' }
  if (PHOTO_TYPES[type]) return { contentType: type, ext: PHOTO_TYPES[type] }
  if (type && type !== 'application/octet-stream') return null
  const ext = fileName.split('.').pop()?.toLowerCase() ?? ''
  const byName = EXT_TO_TYPE[ext]
  return byName ? { contentType: byName, ext: PHOTO_TYPES[byName] } : null
}

/** "IMG_0042.tiff isn't a photo type we can take…", "…is 31 MB…", or null when the file is fine. */
export function photoProblem(fileName: string, fileType: string, bytes: number): string | null {
  if (!resolvePhotoType(fileName, fileType)) return `${fileName} isn’t a photo type we can take. Use ${PHOTO_TYPES_LABEL}.`
  if (!(bytes > 0)) return `${fileName} is empty.`
  if (bytes > MAX_PHOTO_BYTES) return `${fileName} is ${Math.round(bytes / (1024 * 1024))} MB. Photos can be up to ${MAX_PHOTO_BYTES / (1024 * 1024)} MB.`
  return null
}
