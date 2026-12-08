'use client'

/**
 * Getting a marketing-kit file from the server (/api/portal/brand/assets/<id>/)
 * and handing it to the person: saved as a download, or to the phone's share
 * menu. Plain browser helpers.
 */

export function assetUrl(id: string, opts: { pdf?: boolean; inline?: boolean } = {}): string {
  const q = new URLSearchParams()
  if (opts.pdf) q.set('format', 'pdf')
  if (opts.inline) q.set('download', '0')
  const s = q.toString()
  return `/api/portal/brand/assets/${encodeURIComponent(id)}/${s ? `?${s}` : ''}`
}

function nameFrom(res: Response, fallback: string): string {
  const m = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')
  return m?.[1] ?? fallback
}

/** The file with the contractor's brand on it, or an Error with the server's plain reason. */
export async function fetchAssetFile(id: string, pdf = false): Promise<File> {
  let res: Response
  try {
    res = await fetch(assetUrl(id, { pdf }), { cache: 'no-store' })
  } catch {
    throw new Error('Couldn’t reach Crazy Seal. Check your connection and try again.')
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error || 'This file couldn’t be made. Try again.')
  }
  const blob = await res.blob()
  return new File([blob], nameFrom(res, `crazy-seal-${id}.${pdf ? 'pdf' : 'png'}`), { type: blob.type || (pdf ? 'application/pdf' : 'image/png') })
}

/** Saves the file the way the browser saves a download. */
export function saveFile(file: File) {
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Whether this browser can hand a file of this type to the phone's share menu. */
export function canShareFiles(type: string): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function' || typeof File === 'undefined') return false
  try {
    return navigator.canShare({ files: [new File([new Blob([''], { type })], type === 'application/pdf' ? 'x.pdf' : 'x.png', { type })] })
  } catch {
    return false
  }
}

/** Puts text on the clipboard; false when the browser won't. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Older browsers and some in-app browsers: the hidden-textarea way.
    try {
      const area = document.createElement('textarea')
      area.value = text
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      const ok = document.execCommand('copy')
      area.remove()
      return ok
    } catch {
      return false
    }
  }
}
