/**
 * Crazy Seal's ready-made video ads (the marketing library's 21 video
 * packages, /marketing/videos/): their Vimeo videos, 1080p download links and
 * who each one is for. The library's pages and the portal's brand studio both
 * read this list. Plain module.
 */

export type VideoAudience = 'generic' | 'rv' | 'commercial'

export interface VideoPackage {
  number: number
  vimeoId: string
  /** Length in seconds (15 or 30). */
  seconds: number
  /** Generic, RV or commercial footage. */
  audiences: VideoAudience[]
  /** Whether the library's page shows the website embed code (package 2's live page never did). */
  embed: boolean
  /** Vimeo's still for the video (i.vimeocdn.com/video/<poster>). */
  poster: string
  /** The 1080p MP4 file, from Vimeo. */
  downloadUrl: string
}

export const AUDIENCE_LABEL: Record<VideoAudience, string> = { generic: 'Generic', rv: 'RV', commercial: 'Commercial' }

export const VIDEO_PACKAGES: VideoPackage[] = [
  {
    number: 1,
    vimeoId: '934344415',
    seconds: 15,
    audiences: ['generic', 'rv'],
    embed: true,
    poster: '1833374350-e60b85da80b327b275c76bea08184d8d84ecb10ae4e66c62c3c1e15ef8846d1a',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344415/rendition/1080p/video_asset_1%20%281080p%29.mp4?loc=external&signature=02373948ed22da11839dd99bd157148e7463f543d7552587b31ac181fb955aae',
  },
  {
    number: 2,
    vimeoId: '934344427',
    seconds: 15,
    audiences: ['generic', 'rv'],
    embed: false,
    poster: '1833058952-4f1f110d788f52436fa876228b0de8274936e537712392870640e15a9b873b5d',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344427/rendition/1080p/video_asset_2%20%281080p%29.mp4?loc=external&signature=97eb414e867a91b8e8ceffb1069ec2aa0d3a47dfe24b87af80d8f29f7aca1fa9',
  },
  {
    number: 3,
    vimeoId: '934344436',
    seconds: 15,
    audiences: ['generic', 'rv'],
    embed: true,
    poster: '1833058981-c771020df44423b8baf58c6716a45f0f6a8ec437913b34db69bf3d46c556857d',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344436/rendition/1080p/video_asset_3%20%281080p%29.mp4?loc=external&signature=573bc73591ab7e64e73a324db574a20d5c4c8a5e40101c285feec409285781b0',
  },
  {
    number: 4,
    vimeoId: '934344445',
    seconds: 15,
    audiences: ['generic', 'rv'],
    embed: true,
    poster: '1833058973-bf5ebfb277e1cb9606e1ec53edb804be0b72307b6f09700d5b079105429598e8',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344445/rendition/1080p/video_asset_4%20%281080p%29.mp4?loc=external&signature=1b9fca589ff661d3a82c4a996c96fbb3350001976fe97b158b7317d1b89d025c',
  },
  {
    number: 5,
    vimeoId: '934344457',
    seconds: 15,
    audiences: ['generic'],
    embed: true,
    poster: '1833058983-18cbd184d6fef79723deffb8e56cd58778e9eb26a464e5781a0751de9138dd11',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344457/rendition/1080p/video_asset_5%20%281080p%29.mp4?loc=external&signature=bad34701a88e5803199b99dac25f99d3d9509df9ffbd1a3800eadaf2907aa079',
  },
  {
    number: 6,
    vimeoId: '934344461',
    seconds: 15,
    audiences: ['generic'],
    embed: true,
    poster: '1833058987-4450fc60feedc7142be4d7fbcfe917d5a0c06adf01012744fec2705d6328596f',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344461/rendition/1080p/video_asset_6%20%281080p%29.mp4?loc=external&signature=73387dd4c3965089739982b7a5a0c830931ff1ed7452f72371a17ac402151a48',
  },
  {
    number: 7,
    vimeoId: '934344472',
    seconds: 30,
    audiences: ['generic'],
    embed: true,
    poster: '1833059064-ac653426c60fbb8132926e42d1a8e4248820fdff9c292d65afc6ddadbe658a2b',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344472/rendition/1080p/video_asset_7%20%281080p%29.mp4?loc=external&signature=34cba4384a1e2cd7507731f4b75619e1808928871ed19c00c321a0e7967b8b83',
  },
  {
    number: 8,
    vimeoId: '934344485',
    seconds: 30,
    audiences: ['generic'],
    embed: true,
    poster: '1833059039-16e8803191414d6897e4ef7c36e5671cfb12b1d6d77cf9130e78413acb807b13',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/playback/934344485/rendition/1080p/file.mp4?loc=external&log_user=0&signature=9b48dfd7d22bfc2999c5f91a03fafce4795a3738fd408e7b5ed20f05af9d5bcf',
  },
  {
    number: 9,
    vimeoId: '934344496',
    seconds: 30,
    audiences: ['generic'],
    embed: true,
    poster: '1833059059-cad6199f4f192c817c9faa0883093706ea26e63df83a91a86cc74164beda5fec',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344496/rendition/1080p/video_asset_9%20%281080p%29.mp4?loc=external&signature=380f791f9128fc2fd9b9c92190dd3c65e4e8b7da23b8f4238b143bb88545a428',
  },
  {
    number: 10,
    vimeoId: '934344507',
    seconds: 30,
    audiences: ['generic'],
    embed: true,
    poster: '1833059154-fd2e8ceaead4491ca63beacccf3484bf67aef3e07977b2f6f73f798d39f62b8e',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/playback/934344507/rendition/1080p/file.mp4?loc=external&log_user=0&signature=7806bc301b65dc24673e4522a291e3488c2e7d797e6ad26549663c74efa383c2',
  },
  {
    number: 11,
    vimeoId: '934344525',
    seconds: 30,
    audiences: ['generic'],
    embed: true,
    poster: '1833059126-4b6fa2855d73d58adedc838b64e04936b8e674d5c9d34738f1893bf2d2f7c210',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344525/rendition/1080p/video_asset_11%20%281080p%29.mp4?loc=external&signature=15821efb3491a54e11d487afa5f5d12f31a79fc09f963026facddbb3fe66f02d',
  },
  {
    number: 12,
    vimeoId: '934344540',
    seconds: 30,
    audiences: ['generic'],
    embed: true,
    poster: '1833059157-c0b8011321a0e44ca48fa6211f686bcc868ed168801a143b8ffb23692a6a61e4',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344540/rendition/1080p/video_asset_12%20%281080p%29.mp4?loc=external&signature=ee6312d318d4bc4c6b402736d57a03bdc68e778dd10b9eca844ae3337e0b9389',
  },
  {
    number: 13,
    vimeoId: '934344553',
    seconds: 15,
    audiences: ['commercial'],
    embed: true,
    poster: '1833059219-432936189fe35eca0f52091da34d0b22ff446e19465d9ac6d6b60595162969b7',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344553/rendition/1080p/video_asset_13%20%281080p%29.mp4?loc=external&signature=abaf7fb20309752e7f79da76fa8a40c8097981a2945274a1d42c5855a0c3e0b9',
  },
  {
    number: 14,
    vimeoId: '934344559',
    seconds: 15,
    audiences: ['commercial'],
    embed: true,
    poster: '1833059218-9de6d91f05892699e20c350879d969c93a17bdc0ae9832e15f3b2599c5013993',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344559/rendition/1080p/video_asset_14%20%281080p%29.mp4?loc=external&signature=25d4f0ee1e81a5fd8fe13ea630fb7c348e3408c5d66ff6f438e4b693b81d0204',
  },
  {
    number: 15,
    vimeoId: '934344567',
    seconds: 15,
    audiences: ['commercial'],
    embed: true,
    poster: '1833374215-683a172357dc89c1899651f775bd1f4b209a2ff19dc8ac246fb08ae0b810d337',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344567/rendition/1080p/video_asset_15%20%281080p%29.mp4?loc=external&signature=2dd9636634e3ad67c167bd5dd30c36836e6e272122fc71340e76b72e7f554855',
  },
  {
    number: 16,
    vimeoId: '934344572',
    seconds: 15,
    audiences: ['commercial'],
    embed: true,
    poster: '1833059212-fad37657cca36235622a5fe7214936352c76d8886829406ab02dc58142b667f8',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344572/rendition/1080p/video_asset_16%20%281080p%29.mp4?loc=external&signature=864c852d1bd44a6a38611ef22ae9901966a75879b6e2b707baba600ccbe7648a',
  },
  {
    number: 17,
    vimeoId: '934344590',
    seconds: 30,
    audiences: ['commercial'],
    embed: true,
    poster: '1833059234-908fef94b4a58e57ab441a286f0cc647ed526e1300e86f6c880beb1922dc121d',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344590/rendition/1080p/video_asset_17%20%281080p%29.mp4?loc=external&signature=03c4a04dd20e1f6c67874181ecbc034202e6a961937f61339232261d9f760d1c',
  },
  {
    number: 18,
    vimeoId: '934344608',
    seconds: 30,
    audiences: ['commercial'],
    embed: true,
    poster: '1833059412-b886eaa025d50db9a6dfbf89a6fed6e1cba4f8ad4b2c3674215c14a7263e0a19',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344608/rendition/1080p/video_asset_18%20%281080p%29.mp4?loc=external&signature=ea8ed46c4fce30b27ef8330e14fec509065588cac76ea369590e31e13c5159bc',
  },
  {
    number: 19,
    vimeoId: '934344628',
    seconds: 30,
    audiences: ['commercial'],
    embed: true,
    poster: '1833059272-4233e5f0903f9819e637dea523dc0659acd20db2b13e3a8a4c679d2fe573d67f',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344628/rendition/1080p/video_asset_19%20%281080p%29.mp4?loc=external&signature=9f7e2af0582812fd4a7bca135f99447cccf2d979fe2ea0f33b0779c834dd62d9',
  },
  {
    number: 20,
    vimeoId: '934344646',
    seconds: 30,
    audiences: ['commercial'],
    embed: true,
    poster: '1833373909-2093eee6260466d5abad354448fd6c6bad5a85f05e8f3cad3db695a48f2b72b7',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344646/rendition/1080p/video_asset_20%20%281080p%29.mp4?loc=external&signature=d70e73ce8f4baaa8f19c76ba51d24e71a6803f94dee2250882ea560dc4adcce9',
  },
  {
    number: 21,
    vimeoId: '934344657',
    seconds: 15,
    audiences: ['commercial'],
    embed: true,
    poster: '1833374023-a3d31bf3aa6766636f9f3b4406db75f432f62fe65b837677210b2c24e0cc57ca',
    downloadUrl:
      'https://player.vimeo.com/progressive_redirect/download/934344657/rendition/1080p/video_asset_21%20%281080p%29.mp4?loc=external&signature=da832c3b0c43e5a970196ff7fa776908050763bb431194fda2b8c483141ec372',
  },
]

export function videoPackage(number: number): VideoPackage {
  const pkg = VIDEO_PACKAGES.find((p) => p.number === number)
  if (!pkg) throw new Error(`No video package ${number}`)
  return pkg
}

/** The video's still, at a width Vimeo serves (640 by default). */
export function videoPoster(pkg: Pick<VideoPackage, 'poster'>, width = 640): string {
  return `https://i.vimeocdn.com/video/${pkg.poster}-d_${width}`
}

/** The library's tags for a package: its length, then its footage ("15 Seconds", "Generic Assets"). */
export function videoTags(pkg: VideoPackage): string[] {
  return [`${pkg.seconds} Seconds`, ...pkg.audiences.map((a) => `${AUDIENCE_LABEL[a]} Assets`)]
}

/** The website embed snippet the library's page shows (null for a package without one). */
export function vimeoEmbedCode(pkg: VideoPackage): string | null {
  if (!pkg.embed) return null
  return `<div style="padding:56.25% 0 0 0;position:relative;"><iframe src="https://player.vimeo.com/video/${pkg.vimeoId}?badge=0&autopause=0&player_id=0&app_id=58479" frameborder="0" allow="autoplay; fullscreen; picture-in-picture; clipboard-write" style="position:absolute;top:0;left:0;width:100%;height:100%;" title="Video Asset ${pkg.number}"></iframe></div><script src="https://player.vimeo.com/api/player.js"></script>`
}
