import { randomUUID } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

const s3 = new S3Client({
  region: process.env.AWS_REGION || 'us-east-1',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
  },
})

const BUCKET = process.env.S3_BUCKET_NAME || 'crazy-seal-media'
const CDN_URL = process.env.NEXT_PUBLIC_CLOUDFRONT_URL || `https://${process.env.CLOUDFRONT_DOMAIN || 'media.crazyseal.com'}`

const ALLOWED_FOLDERS = ['lead-photos', 'warranty', 'warranty-edited', 'content-requests'] as const
const EXT_TO_MIME: Record<string, string> = {
  heic: 'image/heic', heif: 'image/heif', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  tif: 'image/tiff', tiff: 'image/tiff',
}
// Photos only: never SVG or another type that can carry a script, since these
// files are served from media.crazyseal.com, which counts as this site.
const PHOTO_TYPES = new Set([...Object.values(EXT_TO_MIME), 'image/jpg', 'image/pjpeg', 'image/x-png', 'image/avif', 'image/heic-sequence', 'image/heif-sequence'])
/** The largest photo a form takes (the contractor portal's limit too). */
const MAX_BYTES = 25 * 1024 * 1024

function resolveImageType(fileName: string, fileType: string): string | null {
  if (PHOTO_TYPES.has(fileType)) return fileType
  if (!fileType || fileType === 'application/octet-stream') {
    const ext = fileName.split('.').pop()?.toLowerCase() || ''
    return EXT_TO_MIME[ext] || null
  }
  return null
}

/**
 * Issues a presigned S3 PUT URL so form photos can bypass the serverless
 * request-body limit (large iPhone photos were failing via /api/upload).
 * Scoped to photos (no SVG), up to 25 MB, under user-uploads/<allowed folder>/.
 */
export async function POST(request: NextRequest) {
  try {
    const { fileName, fileType, fileSize, folder: folderInput } = await request.json()

    if (!fileName) {
      return NextResponse.json({ error: 'fileName is required' }, { status: 400 })
    }
    const contentType = resolveImageType(String(fileName), String(fileType || ''))
    if (!contentType) {
      return NextResponse.json({ error: 'Only photos (JPEG, PNG, HEIC, WebP, GIF, BMP or TIFF) can be uploaded' }, { status: 400 })
    }
    const size = Number(fileSize)
    if (!Number.isInteger(size) || size <= 0) {
      return NextResponse.json({ error: 'fileSize is required' }, { status: 400 })
    }
    if (size > MAX_BYTES) {
      return NextResponse.json({ error: 'Photos can be up to 25 MB' }, { status: 400 })
    }

    const folder = ALLOWED_FOLDERS.includes(folderInput as typeof ALLOWED_FOLDERS[number])
      ? folderInput
      : 'lead-photos'
    const key = `user-uploads/${folder}/${Date.now()}-${randomUUID().slice(0, 8)}-${String(fileName).replace(/[^a-zA-Z0-9._-]/g, '_')}`

    // The URL is signed for this type and this size: S3 refuses a different file.
    const command = new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      ContentType: contentType,
      ContentLength: size,
    })

    const presignedUrl = await getSignedUrl(s3, command, { expiresIn: 3600, signableHeaders: new Set(['content-type', 'content-length']) })

    return NextResponse.json({ presignedUrl, publicUrl: `${CDN_URL}/${key}` })
  } catch (error) {
    console.error('[Upload] Presign error:', error)
    return NextResponse.json({ error: 'Failed to generate upload URL' }, { status: 500 })
  }
}
