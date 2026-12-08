/**
 * "Snap this page": a picture of the admin page, for a ticket.
 *
 * First choice: draw the page from its own HTML (modern-screenshot, loaded
 * only when someone snaps). No permission prompt, works on phones, and the
 * Curtis panel and buttons are left out. It draws the whole page from the
 * top, at most MAX_HEIGHT tall, so the sticky menu and header appear where
 * they sit at the top of the page.
 *
 * Fallback, and "Use the browser's screenshot" in the editor: the browser's
 * own screen capture (getDisplayMedia), one frame of what's on screen. It
 * asks permission and is desktop only.
 */

/** Elements carrying this attribute (the Curtis panel and buttons) are left out of a snap. */
export const SNAP_HIDE = 'data-curtis-ui'

/** Tallest page drawn, in CSS pixels. Long tables are cut off below this. */
const MAX_HEIGHT = 6000
/** Most pixels in one picture: phones refuse bigger canvases (iOS allows about 16.7 million). */
const MAX_PIXELS = 14_000_000

export interface Snap {
  blob: Blob
  width: number
  height: number
  /** True when the page was taller than the picture. */
  cutOff: boolean
  how: 'page' | 'browser'
}

function hidden(node: Node): boolean {
  return node instanceof Element && (node.hasAttribute(SNAP_HIDE) || Boolean(node.closest?.(`[${SNAP_HIDE}]`)))
}

function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The picture couldn’t be made.'))), type, quality))
}

/** Draws the page from its HTML. Throws when the browser can't. */
export async function snapPage(): Promise<Snap> {
  const { domToCanvas } = await import('modern-screenshot')
  const root = document.body
  const width = Math.min(document.documentElement.clientWidth || window.innerWidth, 4000)
  const fullHeight = Math.max(root.scrollHeight, document.documentElement.scrollHeight, window.innerHeight)
  const height = Math.min(fullHeight, MAX_HEIGHT)
  const dpr = window.devicePixelRatio || 1
  const scale = Math.max(0.5, Math.min(dpr, 2, Math.sqrt(MAX_PIXELS / (width * height))))
  const bg = getComputedStyle(document.querySelector('.cs-admin') ?? root).backgroundColor || '#ffffff'
  const canvas = await domToCanvas(root, {
    width,
    height,
    scale,
    backgroundColor: bg,
    filter: (node) => !hidden(node),
    timeout: 8000,
    // A picture that can't be fetched (another site's image) shows as blank rather than failing the snap.
    fetch: { placeholderImage: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' },
  })
  if (!canvas.width || !canvas.height) throw new Error('The picture came out empty.')
  return { blob: await canvasToBlob(canvas), width: canvas.width, height: canvas.height, cutOff: fullHeight > MAX_HEIGHT, how: 'page' }
}

/** Whether the browser's own screen capture is there (desktop browsers). */
export function canBrowserSnap(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function' && !/iPhone|iPad|Android/.test(navigator.userAgent)
}

/**
 * One frame of the screen, through the browser's screen capture. Must be
 * called straight from a click (browsers require it). Chrome and Edge offer
 * this tab first.
 */
export async function snapWithBrowser(): Promise<Snap> {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: 'browser' },
    audio: false,
    // Chrome and Edge: offer this tab, and let it be picked (other browsers ignore these).
    preferCurrentTab: true,
    selfBrowserSurface: 'include',
  } as DisplayMediaStreamOptions)
  try {
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.srcObject = stream
    await video.play()
    // A moment for the first real frame (some browsers start on a black one).
    await new Promise((r) => setTimeout(r, 250))
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext('2d')!.drawImage(video, 0, 0)
    if (!canvas.width || !canvas.height) throw new Error('The picture came out empty.')
    return { blob: await canvasToBlob(canvas), width: canvas.width, height: canvas.height, cutOff: false, how: 'browser' }
  } finally {
    for (const t of stream.getTracks()) t.stop()
  }
}

/**
 * The snap with the person's pen marks drawn on top, as one picture under
 * the screenshot size limit (PNG, or JPEG if the PNG would be too big).
 */
export async function flatten(image: HTMLImageElement, marks: HTMLCanvasElement | null, maxBytes: number): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(image, 0, 0)
  if (marks) ctx.drawImage(marks, 0, 0, canvas.width, canvas.height)
  const png = await canvasToBlob(canvas, 'image/png')
  if (png.size <= maxBytes) return png
  for (const q of [0.85, 0.7, 0.55]) {
    const jpeg = await canvasToBlob(canvas, 'image/jpeg', q)
    if (jpeg.size <= maxBytes) return jpeg
  }
  throw new Error('The picture is too big to attach.')
}
