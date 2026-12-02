import { NextRequest, NextResponse } from 'next/server'
import { requireStaff } from '@/lib/admin/require-staff'
import { S3Client, CopyObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'

const s3 = new S3Client({
  region: process.env.AWS_REGION || 'us-east-1',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
  },
})

const BUCKET = process.env.S3_BUCKET_NAME || 'crazy-seal-media'

export async function POST(request: NextRequest) {
  const staff = await requireStaff('assets')
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { fileKeys, targetFolder } = await request.json()

    if (!Array.isArray(fileKeys) || !fileKeys.length || typeof targetFolder !== 'string' || !targetFolder) {
      return NextResponse.json({ error: 'fileKeys and targetFolder are required' }, { status: 400 })
    }
    // Site assets only, on both ends. The bucket also holds customers' uploads (warranty photos,
    // roof documents, project media) and the legacy form files; this page must not be able to
    // move or delete those, whatever keys it is sent.
    const insideSiteAssets = (key: unknown): key is string =>
      typeof key === 'string' && key.startsWith('site-assets/') && key.length <= 1024 && !key.split('/').some((part) => part === '..' || part === '.' || part === '') && !/[\\\u0000-\u001f]/.test(key)
    const folder = targetFolder.replace(/^\/+|\/+$/g, '')
    if (fileKeys.length > 500 || !fileKeys.every(insideSiteAssets) || !insideSiteAssets(`site-assets/${folder}/x`)) {
      return NextResponse.json({ error: 'Files can only be moved within site-assets/.' }, { status: 400 })
    }

    let movedCount = 0
    const errors: string[] = []

    for (const oldKey of fileKeys) {
      try {
        const fileName = oldKey.split('/').pop()
        const newKey = `site-assets/${folder}/${fileName}`

        await s3.send(new CopyObjectCommand({
          Bucket: BUCKET,
          CopySource: `${BUCKET}/${oldKey}`,
          Key: newKey,
        }))

        await s3.send(new DeleteObjectCommand({
          Bucket: BUCKET,
          Key: oldKey,
        }))

        movedCount++
      } catch (err) {
        errors.push(`${oldKey}: ${err instanceof Error ? err.message : 'Unknown'}`)
      }
    }

    return NextResponse.json({ success: true, movedCount, errors })
  } catch (error) {
    console.error('[Assets] Move error:', error)
    return NextResponse.json({ error: 'Failed to move files' }, { status: 500 })
  }
}
