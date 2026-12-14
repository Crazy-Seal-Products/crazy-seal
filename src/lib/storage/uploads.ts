import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { DeleteObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

/**
 * The server side of browser-to-S3 uploads: the links the browser PUTs a file
 * to, and the "upload grant" a visitor earns by passing the human check.
 *
 * Every upload link is for one exact object:
 * - the key is chosen here (the caller's file name never decides the path or
 *   the extension);
 * - the Content-Type and the Content-Length are part of the signature, so S3
 *   refuses the upload unless the browser sends exactly that type and exactly
 *   that many bytes. A link for a 3 MB JPEG can't be used to store a 3 GB
 *   file or an HTML page (the type a file is stored with is the type
 *   media.crazyseal.com serves it as);
 * - it lasts five minutes: the browser asks for each link right before it
 *   starts that upload (and asks again for a retry), so a link is not left
 *   usable long after its photo is in.
 *
 * What a link does not stop: a second PUT of the same type and size with the
 * same link while it lasts would replace the photo. Refusing that needs S3's
 * create-only write (If-None-Match: *) signed into the link, which the
 * browser must then send, so the bucket's CORS rule has to allow that header
 * first: a follow-up, not changed here.
 *
 * The earlier links signed only the host: any size, and any type the uploader
 * chose to send, for an hour.
 */

// requestChecksumCalculation WHEN_REQUIRED: the default adds the CRC of an
// empty body to presigned links, which a browser PUT can't honour.
const s3 = new S3Client({
  region: process.env.AWS_REGION || 'us-east-1',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
  },
  requestChecksumCalculation: 'WHEN_REQUIRED',
})

const BUCKET = process.env.S3_BUCKET_NAME || 'crazy-seal-media'
const CDN_URL = (process.env.NEXT_PUBLIC_CLOUDFRONT_URL || `https://${process.env.CLOUDFRONT_DOMAIN || 'media.crazyseal.com'}`).replace(/\/$/, '')

/** How long an upload link is good for (the upload has to start by then). */
export const UPLOAD_LINK_SECONDS = 5 * 60

export function uploadedUrl(key: string): string {
  return `${CDN_URL}/${key}`
}

/** A random, sortable object name with the given extension: "1764612345678-3f9a1c2e.jpg". */
export function objectName(ext: string): string {
  return `${Date.now()}-${randomUUID().slice(0, 8)}.${ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin'}`
}

/**
 * A presigned PUT for one object of exactly `contentType` and exactly `bytes`
 * bytes. The browser must send that Content-Type header; it sends the right
 * Content-Length by itself when the body is the file it measured.
 */
export async function presignExactPut(input: { key: string; contentType: string; bytes: number; expiresIn?: number }): Promise<string> {
  if (!Number.isInteger(input.bytes) || input.bytes <= 0) throw new Error('presignExactPut: bytes must be a positive whole number')
  return getSignedUrl(
    s3,
    new PutObjectCommand({ Bucket: BUCKET, Key: input.key, ContentType: input.contentType, ContentLength: input.bytes }),
    { expiresIn: input.expiresIn ?? UPLOAD_LINK_SECONDS, signableHeaders: new Set(['content-type', 'content-length']) },
  )
}

/**
 * Removes an object (an upload that turned out not to be wanted). Returns
 * false, and logs, when S3 refuses or can't be reached: the caller carries
 * on, and the bucket's lifecycle rule for user-uploads/ is the backstop.
 */
export async function deleteUploadedObject(key: string): Promise<boolean> {
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }))
    return true
  } catch (err) {
    console.error('[uploads] could not delete', key, (err as { name?: string })?.name ?? err)
    return false
  }
}

/** The only folders deleteCompanyUploads may empty: one company's job photos, roof documents and logos. */
const COMPANY_FOLDER = /^(user-uploads\/projects|user-uploads\/roof-docs|site-assets\/contractors)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/$/

/**
 * Deletes every file one company uploaded (its job photos and videos, roof
 * documents and logos), for a View as demo being reset (src/lib/contractor/
 * demo.ts). Best effort: returns how many went, logs and carries on when S3
 * refuses or isn't set up (no AWS key here, as in tests). Only ever the three
 * per-company folders of a company id, never anything wider.
 */
export async function deleteCompanyUploads(contractorId: string): Promise<number> {
  if (!process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) return 0
  let deleted = 0
  for (const folder of ['user-uploads/projects', 'user-uploads/roof-docs', 'site-assets/contractors']) {
    const prefix = `${folder}/${contractorId}/`
    if (!COMPANY_FOLDER.test(prefix)) continue
    try {
      const listed = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix, MaxKeys: 1000 }))
      for (const o of listed.Contents ?? []) if (o.Key?.startsWith(prefix) && (await deleteUploadedObject(o.Key))) deleted++
    } catch (err) {
      console.error('[uploads] could not list', prefix, (err as { name?: string })?.name ?? err)
    }
  }
  return deleted
}

// ─── Upload grants ───

/**
 * A grant is proof that a visitor passed the human check (Turnstile) a short
 * while ago: `<payload>.<signature>`, where the payload is when it expires
 * and a random id. /api/upload/grant hands one out; /api/upload/presign asks
 * for it from anyone who isn't signed in. The warranty form starts uploading
 * as soon as photos are picked, long before the form's own Turnstile token is
 * spent on submit, so the uploads need their own proof.
 *
 * It isn't tied to an IP: phones move between Wi-Fi and cellular mid-form.
 * What bounds it is its hour of life and a cap on how many files one grant
 * can sign (counted by its id in the shared rate limiter).
 */

export const GRANT_MINUTES = 60
/** Files one grant can get links for. A warranty registration is 2 to 60 photos. */
export const GRANT_MAX_FILES = 120

function grantKey(): Buffer {
  const secret = process.env.UPLOAD_GRANT_SECRET || process.env.SUPABASE_SECRET_KEY || ''
  return createHmac('sha256', secret || 'dev-only').update('cs-upload-grant:v1').digest()
}

const signGrant = (payload: string) => createHmac('sha256', grantKey()).update(payload).digest('base64url')

export function issueUploadGrant(): { grant: string; expiresAt: string } {
  const expires = Date.now() + GRANT_MINUTES * 60_000
  const payload = Buffer.from(JSON.stringify({ x: Math.floor(expires / 1000), n: randomBytes(12).toString('base64url') })).toString('base64url')
  return { grant: `${payload}.${signGrant(payload)}`, expiresAt: new Date(expires).toISOString() }
}

/** The grant's id when it is genuine and unexpired, else null. */
export function readUploadGrant(grant: unknown): string | null {
  if (typeof grant !== 'string' || grant.length > 400) return null
  const [payload, signature, extra] = grant.split('.')
  if (!payload || !signature || extra !== undefined) return null
  const expected = Buffer.from(signGrant(payload))
  const given = Buffer.from(signature)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { x?: number; n?: string }
    if (typeof data.x !== 'number' || typeof data.n !== 'string' || data.x * 1000 < Date.now()) return null
    return data.n
  } catch {
    return null
  }
}

/**
 * Whether a signed-out visitor needs a grant to upload. On in production.
 * Off outside it (the Turnstile site key doesn't issue tokens on localhost,
 * like passesTurnstile), and UPLOAD_HUMAN_CHECK=off turns it off in
 * production without a code change (set it in Vercel and redeploy) if the
 * check ever gets in customers' way; the size, type and rate limits stay
 * either way.
 */
export function uploadGrantRequired(): boolean {
  if (process.env.NODE_ENV !== 'production') return false
  return (process.env.UPLOAD_HUMAN_CHECK ?? '').trim().toLowerCase() !== 'off'
}
