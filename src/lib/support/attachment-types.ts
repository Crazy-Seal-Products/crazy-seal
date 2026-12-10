import { MAX_SCREENSHOT_BYTES, MAX_VIDEO_BYTES, MAX_VIDEO_SECONDS } from './staff-types'

/**
 * What a support attachment may be, shared by the browser (before it
 * uploads) and the upload route (before it signs a link). Plain module.
 *
 * Screenshots: PNG, JPEG or WebP (what "Snap this page" and phones make).
 * Videos: MP4 (Safari, newer Chrome and Edge, phones' cameras), WebM (Chrome,
 * Edge and Firefox screen recordings) and MOV (an iPhone's own recordings).
 * Documents: PDF only, for Curtis Live (a measurement sheet or a customer's
 * plans he reads); support tickets don't take them.
 * Never SVG or HTML: uploads are served from a crazyseal.com subdomain.
 */

export type AttachmentKind = 'screenshot' | 'video' | 'document'

/** The most a PDF for Curtis Live may be (the model reads up to about this much). */
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024
export type AttachmentSource = 'page' | 'screen' | 'camera' | 'file'

const IMAGE: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }
const VIDEO: Record<string, string> = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' }
const VIDEO_BY_EXT: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', qt: 'video/quicktime' }
const IMAGE_BY_EXT: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }

/**
 * The Content-Type to store a file with, and its extension, or null when we
 * don't take it. A recorder's type carries codecs ("video/webm;codecs=vp9,opus"),
 * which are dropped. Chrome can label a WebM recording "video/x-matroska". A
 * phone may report a video with no type, so its extension decides then.
 */
export function resolveAttachment(kind: AttachmentKind, mime: string, fileName = ''): { contentType: string; ext: string } | null {
  const base = (mime || '').split(';')[0].trim().toLowerCase()
  const ext = fileName.split('.').pop()?.toLowerCase() ?? ''
  if (kind === 'document') return base === 'application/pdf' || ((!base || base === 'application/octet-stream') && ext === 'pdf') ? { contentType: 'application/pdf', ext: 'pdf' } : null
  if (kind === 'screenshot') {
    const type = IMAGE[base] ? base : base === 'image/jpg' ? 'image/jpeg' : !base || base === 'application/octet-stream' ? IMAGE_BY_EXT[ext] : undefined
    return type ? { contentType: type, ext: IMAGE[type] } : null
  }
  const type = VIDEO[base]
    ? base
    : base === 'video/x-matroska'
      ? 'video/webm'
      : base === 'video/x-m4v'
        ? 'video/mp4'
        : !base || base === 'application/octet-stream'
          ? VIDEO_BY_EXT[ext]
          : undefined
  return type ? { contentType: type, ext: VIDEO[type] } : null
}

export function maxBytes(kind: AttachmentKind): number {
  return kind === 'screenshot' ? MAX_SCREENSHOT_BYTES : kind === 'document' ? MAX_DOCUMENT_BYTES : MAX_VIDEO_BYTES
}

/** "4.2 MB" */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  const mb = bytes / (1024 * 1024)
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`
}

/** "0:42", "2:05" */
export function durationLabel(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return ''
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Why a file can't be attached, in plain words, or null when it can. */
export function attachmentProblem(input: { kind: AttachmentKind; mime: string; bytes: number; durationMs?: number | null; fileName?: string }): string | null {
  if (!resolveAttachment(input.kind, input.mime, input.fileName)) {
    return input.kind === 'screenshot' ? 'That picture isn’t a PNG, JPEG or WebP.' : input.kind === 'document' ? 'That file isn’t a PDF.' : 'That video isn’t an MP4, WebM or MOV file.'
  }
  if (!(input.bytes > 0)) return 'That file is empty.'
  const max = maxBytes(input.kind)
  if (input.bytes > max) return `That file is ${sizeLabel(input.bytes)}. ${input.kind === 'screenshot' ? 'Pictures' : input.kind === 'document' ? 'PDFs' : 'Videos'} can be up to ${sizeLabel(max)}.`
  // A few seconds' grace: recorders stop on a timer and can run a moment over.
  if (input.kind === 'video' && input.durationMs != null && input.durationMs > (MAX_VIDEO_SECONDS + 5) * 1000) {
    return `That video is ${durationLabel(input.durationMs)} long. Videos can be up to ${MAX_VIDEO_SECONDS / 60} minutes.`
  }
  return null
}
