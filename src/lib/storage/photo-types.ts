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

/**
 * What the photo box, the forms and the upload route say about a photo they
 * can't take: main's own messages from its upload route (the wording is the
 * client's; these refusals are new, so they reuse it).
 */
export const NOT_A_PHOTO = 'Only image uploads are allowed'
export const PHOTO_REFUSED = 'Failed to generate upload URL'

/** The most photos one photo box (and the field it fills in a form) takes. The routes refuse more. */
export const MAX_FORM_PHOTOS = 30

/** PHOTO_REFUSED when adding these would go over the limit, else null. */
export function photoCountProblem(already: number, adding: number, max = MAX_FORM_PHOTOS): string | null {
  return already + adding > max ? PHOTO_REFUSED : null
}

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

/** NOT_A_PHOTO for a file that isn't a photo we take, PHOTO_REFUSED for an empty or too-big one, or null when the file is fine. */
export function photoProblem(fileName: string, fileType: string, bytes: number): string | null {
  if (!resolvePhotoType(fileName, fileType)) return NOT_A_PHOTO
  if (!(bytes > 0) || bytes > MAX_PHOTO_BYTES) return PHOTO_REFUSED
  return null
}
