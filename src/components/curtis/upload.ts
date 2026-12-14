import type { AttachmentKind, AttachmentSource } from '@/lib/support/attachment-types'

/**
 * Sends one screenshot or video straight to S3: a link from
 * /api/admin/curtis/uploads (or, in the contractor portal, /api/portal/curtis/uploads:
 * `endpoint`), signed for this exact type and size, then a PUT
 * with progress. Phones drop connections mid-upload often enough that each
 * file gets three tries, with a fresh link each time (links last minutes).
 * A file the server refuses (wrong type, too big) isn't tried again.
 */

export interface UploadMeta {
  kind: AttachmentKind
  source: AttachmentSource
  durationMs?: number | null
  fileName?: string
  pagePath?: string
  /** Where to ask for the upload link (the admin's by default). */
  endpoint?: string
}

export interface Uploaded {
  handle: string
  url: string
  contentType: string
}

export class UploadRefused extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UploadRefused'
  }
}

const MAX_ATTEMPTS = 3

async function presign(blob: Blob, meta: UploadMeta): Promise<{ handle: string; uploadUrl: string; contentType: string; url: string }> {
  const res = await fetch(meta.endpoint ?? '/api/admin/curtis/uploads/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      kind: meta.kind,
      source: meta.source,
      mime: blob.type,
      bytes: blob.size,
      durationMs: meta.durationMs ?? null,
      fileName: meta.fileName ?? '',
      pagePath: meta.pagePath ?? window.location.pathname,
    }),
  })
  const data = (await res.json().catch(() => ({}))) as { handle?: string; uploadUrl?: string; contentType?: string; url?: string; error?: string }
  if (res.status === 400 || res.status === 413 || res.status === 415) throw new UploadRefused(data.error || 'That file can’t be attached.')
  if (res.status === 401) throw new UploadRefused(data.error || 'Your session ended. Sign in again.')
  if (!res.ok || !data.handle || !data.uploadUrl || !data.contentType || !data.url) throw new Error(data.error || `Upload link failed (${res.status})`)
  return { handle: data.handle, uploadUrl: data.uploadUrl, contentType: data.contentType, url: data.url }
}

function put(url: string, blob: Blob, contentType: string, onProgress: (pct: number) => void, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    // The exact type the link was signed for. The browser adds the length itself.
    xhr.setRequestHeader('Content-Type', contentType)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)))
    }
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status})`)))
    xhr.onerror = () => reject(new Error('The connection dropped.'))
    xhr.ontimeout = () => reject(new Error('The upload took too long.'))
    xhr.onabort = () => reject(new DOMException('Cancelled', 'AbortError'))
    xhr.timeout = blob.size > 50 * 1024 * 1024 ? 60 * 60 * 1000 : 10 * 60 * 1000
    signal?.addEventListener('abort', () => xhr.abort(), { once: true })
    xhr.send(blob)
  })
}

export async function uploadAttachment(blob: Blob, meta: UploadMeta, onProgress: (pct: number) => void, signal?: AbortSignal): Promise<Uploaded> {
  let lastError: unknown
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    try {
      onProgress(0)
      const link = await presign(blob, meta)
      await put(link.uploadUrl, blob, link.contentType, onProgress, signal)
      onProgress(100)
      return { handle: link.handle, url: link.url, contentType: link.contentType }
    } catch (err) {
      lastError = err
      if (err instanceof UploadRefused || (err instanceof DOMException && err.name === 'AbortError')) throw err
      if (attempt < MAX_ATTEMPTS - 1) await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt))
    }
  }
  throw lastError
}
