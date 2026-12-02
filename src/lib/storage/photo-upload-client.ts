import { photoProblem, resolvePhotoType } from './photo-types'

/**
 * The browser side of form photo uploads: asks /api/upload/presign for a link
 * for one photo, then PUTs the file straight to S3. Used by PhotoUploadField
 * and by the forms on submit.
 *
 * The link is signed for the photo's exact type and size, so the PUT sends
 * the Content-Type the server names and the file untouched.
 *
 * A signed-out visitor needs an "upload grant" (proof they passed the human
 * check). The server says so with 401 grant_required; this module then asks
 * an UploadHumanCheck on the page to run Turnstile (the one the person can
 * see: under the photo box while picking, beside the submit button while
 * sending), trades the token for a grant at /api/upload/grant, keeps it for
 * its hour, and tries again. Signed-in contractors and staff never see that
 * step.
 */

/** A photo the server will never take (wrong type, too big): trying again can't help. */
export class PhotoRejectedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PhotoRejectedError'
  }
}

/** The human check couldn't be completed (blocked, timed out, or no upload field on the page to show it). */
export class UploadVerificationError extends Error {
  constructor(message = 'We couldn’t confirm you’re not a robot, so your photos didn’t upload. Tick “Verify you are human” under the photo box if it’s showing, then submit again, or refresh the page.') {
    super(message)
    this.name = 'UploadVerificationError'
  }
}

// ─── Upload grant ───

/** The check was moved to another place on the page before it finished; the grant request asks again there. */
export class VerifierSuperseded extends Error {
  constructor() {
    super('The human check moved to another place on the page.')
    this.name = 'VerifierSuperseded'
  }
}

/**
 * One UploadHumanCheck on the page: something that can show Turnstile and
 * hand back a token. `placement` says where it sits: under a photo box
 * ('field') or beside the form's submit button ('submit').
 */
export interface UploadVerifier {
  ask: () => Promise<string>
  /** Stops a check that is showing; its ask() rejects with VerifierSuperseded. */
  cancel: () => void
  /** False while it is inside a hidden part of the form (an earlier step), where Turnstile can't show a challenge. */
  isVisible: () => boolean
  placement: 'field' | 'submit'
}

const verifiers: UploadVerifier[] = []
let active: UploadVerifier | null = null
/** Where the person is: picking photos, or sending the form. */
let wanted: UploadVerifier['placement'] = 'field'

export function registerUploadVerifier(verifier: UploadVerifier): () => void {
  verifiers.push(verifier)
  return () => {
    const i = verifiers.indexOf(verifier)
    if (i >= 0) verifiers.splice(i, 1)
    if (active === verifier) active = null
  }
}

/**
 * The check to show: one the person can see, of the wanted placement when
 * there is one, the most recently used first. Turnstile can't show its
 * checkbox inside a hidden step, which is why visibility comes first.
 */
function chooseVerifier(): UploadVerifier | null {
  const visible = verifiers.filter((v) => v.isVisible())
  const pool = visible.length ? visible : verifiers
  return [...pool].reverse().find((v) => v.placement === wanted) ?? pool[pool.length - 1] ?? null
}

/** If a check is showing somewhere the person no longer is, move it to where they are. */
function moveActiveCheck() {
  const best = chooseVerifier()
  if (active && best && best !== active && best.isVisible()) active.cancel()
}

/** Photos were just added under this check's box: show the next check here. */
export function preferUploadVerifier(verifier: UploadVerifier): void {
  const i = verifiers.indexOf(verifier)
  if (i >= 0) verifiers.push(...verifiers.splice(i, 1))
  wanted = verifier.placement
  moveActiveCheck()
}

let grant: { value: string; expiresAt: number } | null = null
let grantRequest: Promise<string> | null = null

function currentGrant(): string | null {
  // A minute's slack, so a grant isn't sent seconds before it expires.
  return grant && Date.now() < grant.expiresAt - 60_000 ? grant.value : null
}

async function turnstileToken(): Promise<string> {
  // A few rounds: each time the check is moved (superseded) it is asked again in its new place.
  for (let round = 0; round < 5; round++) {
    const verifier = chooseVerifier()
    if (!verifier) throw new UploadVerificationError()
    active = verifier
    try {
      return await verifier.ask()
    } catch (err) {
      if (!(err instanceof VerifierSuperseded)) throw new UploadVerificationError()
    } finally {
      if (active === verifier) active = null
    }
  }
  throw new UploadVerificationError()
}

async function requestGrant(): Promise<string> {
  const token = await turnstileToken()
  const res = await fetch('/api/upload/grant/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ turnstile_token: token }),
  })
  if (!res.ok) throw new UploadVerificationError()
  const data = (await res.json()) as { grant?: string; expiresAt?: string }
  if (!data.grant) throw new UploadVerificationError()
  grant = { value: data.grant, expiresAt: data.expiresAt ? new Date(data.expiresAt).getTime() : Date.now() + 30 * 60_000 }
  return data.grant
}

/** One human check at a time, however many photos are waiting on it. */
function obtainGrant(): Promise<string> {
  grantRequest ??= requestGrant().finally(() => {
    grantRequest = null
  })
  return grantRequest
}

// ─── One photo ───

interface PresignAnswer {
  presignedUrl?: string
  publicUrl?: string
  contentType?: string
  error?: string
  code?: string
}

async function presign(file: File, folder: string, contentType: string, withGrant: string | null) {
  const res = await fetch('/api/upload/presign/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName: file.name, fileType: contentType, fileSize: file.size, folder, ...(withGrant ? { grant: withGrant } : {}) }),
  })
  const data = (await res.json().catch(() => ({}))) as PresignAnswer
  return { res, data }
}

async function uploadViaPresign(file: File, folder: string): Promise<string> {
  // Checked here first so a photo we can't take never leaves the device.
  const problem = photoProblem(file.name, file.type, file.size)
  if (problem) throw new PhotoRejectedError(problem)
  const contentType = resolvePhotoType(file.name, file.type)!.contentType

  let { res, data } = await presign(file, folder, contentType, currentGrant())
  if (res.status === 401 && data.code === 'grant_required') {
    grant = null
    ;({ res, data } = await presign(file, folder, contentType, await obtainGrant()))
    if (res.status === 401) throw new UploadVerificationError()
  }
  if (res.status === 413 || res.status === 415) throw new PhotoRejectedError(data.error || problemFallback(file))
  if (!res.ok || !data.presignedUrl || !data.publicUrl) throw new Error(data.error || `Presign failed (${res.status})`)

  const put = await fetch(data.presignedUrl, {
    method: 'PUT',
    // The exact type the link was signed for. The browser adds the file's length itself.
    headers: { 'Content-Type': data.contentType || contentType },
    body: file,
  })
  if (!put.ok) throw new Error(`S3 upload failed (${put.status})`)
  return data.publicUrl
}

const problemFallback = (file: File) => `${file.name} couldn’t be uploaded.`

// ─── Retries and the shared queue ───

const MAX_ATTEMPTS = 3
const MAX_PARALLEL_UPLOADS = 3

const uploads = new WeakMap<File, Promise<string>>()
const waiting: (() => void)[] = []
let activeUploads = 0

async function withUploadSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeUploads < MAX_PARALLEL_UPLOADS) activeUploads++
  else await new Promise<void>((resolve) => waiting.push(resolve))
  try {
    return await fn()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else activeUploads--
  }
}

/**
 * Cellular connections drop mid-upload often enough that a single attempt
 * surfaces as "Failed to fetch" / "Load failed", so each photo gets retries.
 * A photo the server refuses outright, or a failed human check, isn't retried.
 */
async function uploadWithRetry(file: File, folder: string): Promise<string> {
  let lastError: unknown
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      return await withUploadSlot(() => uploadViaPresign(file, folder))
    } catch (err) {
      lastError = err
      if (err instanceof PhotoRejectedError || err instanceof UploadVerificationError) throw err
      if (attempt < MAX_ATTEMPTS - 1) await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt))
    }
  }
  throw lastError
}

/**
 * Starts (or reuses) the upload for one file. Successful uploads are cached
 * per File so resubmitting the form never uploads the same photo twice.
 */
export function startUpload(file: File, folder: string): Promise<string> {
  const existing = uploads.get(file)
  if (existing) return existing
  const pending = uploadWithRetry(file, folder)
  uploads.set(file, pending)
  pending.catch(() => {
    if (uploads.get(file) === pending) uploads.delete(file)
  })
  return pending
}

export interface PhotoUploadResult {
  /** CDN URLs, in the order of `files`. Empty unless every photo uploaded. */
  urls: string[]
  /** Why not, in words for the person at the form. Null when every photo uploaded. */
  error: string | null
}

export const PHOTOS_FAILED = 'Some photos didn’t upload. Check your connection and submit again. Photos that already uploaded won’t upload twice.'

/**
 * Uploads every photo and says what went wrong when one didn't: the forms
 * show `error` and stop, instead of sending the form without its photos.
 */
export async function uploadPhotosOrExplain(files: File[], folder: string): Promise<PhotoUploadResult> {
  if (!files.length) return { urls: [], error: null }
  // The form is being sent: a human check that still has to show belongs beside the submit button.
  wanted = 'submit'
  moveActiveCheck()
  const results = await Promise.allSettled(files.map((file) => startUpload(file, folder)))
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
  if (!failed) return { urls: results.map((r) => (r as PromiseFulfilledResult<string>).value), error: null }
  console.error('[uploadPhotos]', failed.reason)
  const reason = failed.reason
  return {
    urls: [],
    error: reason instanceof PhotoRejectedError || reason instanceof UploadVerificationError ? reason.message : PHOTOS_FAILED,
  }
}

/**
 * Uploads image files directly to S3 via a presigned URL and returns CDN URLs.
 * Returns [] if any upload fails; callers that have photos and get [] must
 * not carry on as if there were none (use uploadPhotosOrExplain to say why).
 */
export async function uploadPhotos(files: File[], folder: string): Promise<string[]> {
  return (await uploadPhotosOrExplain(files, folder)).urls
}
