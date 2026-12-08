import type { Metadata } from 'next'
import { VideoPackagePage } from '@/components/marketing-assets/VideoPackagePage'
import { videoPackage, vimeoEmbedCode } from '@/lib/marketing/video-packages'

const PKG = videoPackage(21)

export const metadata: Metadata = {
  title: 'Video Package 21',
  description:
    'Pre-built Crazy Seal video advertisement ready for your immediate use. Download the 1080p video file, grab the website embed code, and pair it with ready-made ad copy for every platform.',
}

export default function VideoPackage21Page() {
  return <VideoPackagePage number={PKG.number} videoId={PKG.vimeoId} downloadUrl={PKG.downloadUrl} embedCode={vimeoEmbedCode(PKG)} />
}
