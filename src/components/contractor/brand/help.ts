import type { Help } from '@/components/portal/ui'

/** The brand studio's "?" notes, in plain words. */
export const HELP = {
  tabs: {
    what: 'The brand studio has two parts.',
    points: [
      'Your brand: your logo, colors, tagline and contact details. They go on your own page, where your customers come, and on everything in your kit.',
      'Marketing kit: ready-made posts, stories and flyers with your logo, colors and phone already on them. Download or share them.',
    ],
  },
  reset: 'Throws away the changes you haven’t published yet and goes back to your brand as it is now.',
  publish: {
    what: 'Saves your brand and puts it live.',
    points: [
      'Your page shows it on its next load.',
      'Everything you download from your marketing kit carries it from then on.',
      'Your logo, tagline, phone and own colors also go on the proposals you print.',
    ],
  },
  identity: 'Who you are, as customers see you: your company name, your page’s address, a short tagline and your logo.',
  companyName: 'Your company name comes from Crazy Seal’s dealer list. To change it, ask Crazy Curtis to send it to the Crazy Seal team: changing it also changes your page’s address.',
  pageAddress: 'Your own page, where customers find you on the map and ask you for a quote. It shows your brand, with only a small “Powered by Crazy Seal” at the bottom. Crazy Seal turns it on.',
  tagline: 'A short line under your company name at the top of your page, like “Flat roofs, sealed for good.” It also goes on your flyers and proposals.',
  logo: 'Your company logo. It goes on your page, the Find a Contractor map, your proposals and everything in your marketing kit, always on a white tile so it reads on any color. A PNG with a see-through background looks best; an all-white logo won’t show on the white tile, so use a colored version. Nothing changes until you tap Publish brand.',
  colors: {
    what: 'The colors of your page and your marketing kit.',
    points: [
      'Pick a ready-made palette, or choose your own main color and accent.',
      'Main color: the big background areas. Accent: buttons, phone numbers and highlights.',
      'Printed proposals use only colors you chose yourself; with a ready-made palette they keep Crazy Seal’s colors.',
    ],
  },
  palette: 'Ready-made pairs of colors that look good together. Navy is the standard look until you pick one, or your own colors. Tapping one clears your own colors.',
  primary: 'Your own main color, for the big areas at the top of your page and behind your posts. Tap the square to pick one, or type a code like #003365. The arrow goes back to the palette’s color.',
  accent: 'Your own second color, for buttons, phone numbers and highlights. Tap the square to pick one, or type a code like #F9EA1C. The arrow goes back to the palette’s color.',
  contact: 'How customers reach you. These go on your page and on every post, story and flyer in your kit.',
  phone: 'The number on your page’s Call buttons, the Find a Contractor map, your proposals and your marketing kit. It also changes the company phone Crazy Seal has for you.',
  website: 'Your own website, if you have one, like yourcompany.com. It goes on your flyers and posts. Leave it empty and they show your page’s address instead.',
  email: 'The email on your flyers. It’s the company email Crazy Seal has for you; to change it, ask Crazy Curtis to send it to the Crazy Seal team.',
  preview: {
    what: 'A live look at the top of your page on the website, and its last line, with your changes, before you publish.',
    points: [
      'The big headline and the words under it come with your page; you can’t change them here.',
      'The photo comes with your page: your page shows this same photo at the top.',
    ],
  },
  kitSample: 'One piece of your marketing kit with your changes, so you can see how your colors and logo look on a post.',
  kit: {
    what: 'Ready-made marketing with your logo, colors and contact details already on it. It speaks for your company: Crazy Seal shows only as a small, faint “Powered by Crazy Seal”.',
    points: [
      'Tap any piece to see it big, then download it or share it.',
      'Posts and stories are pictures for Facebook, Instagram and other social media. Flyers are to print or send.',
      'Your own kind of roofs come first.',
      'Crazy Seal’s own brochures and video ads are in Resources.',
    ],
  },
  download: 'Saves the file to your phone or computer, with your brand on it. On a phone, look in your Photos or Files.',
  downloadPdf: 'Saves a PDF, ready to print on letter paper or to email.',
  share: 'Opens your phone’s share menu, so you can post the picture straight to Facebook, Instagram, Messages or email. The caption is copied for you to paste.',
  caption: {
    what: 'Words to post with it, in your company’s voice, with your name and phone already filled in.',
    points: ['Pick where you’re posting: each site gets its own wording.', 'You can change the words before you copy them.', 'Tap Copy, then paste it into your post.'],
  },
  sharePage: 'Posts a link to your page, where customers can ask you for a quote.',
  unpublished: 'You have changes you haven’t published. Downloads carry your published brand, so publish first to put your changes on them.',
  connections: 'Where to go next: your page, your training on marketing, Crazy Seal’s brochures and videos in Resources, and ready-made emails and AI prompts for writing ads.',
  designHelp: {
    what: 'Want something the studio can’t do on its own? Crazy Seal’s design team can help.',
    points: [
      'For example: a new or cleaned-up logo, colors to match your trucks or shop, or a piece made just for you.',
      'Tap the button, tell us what you have in mind and how to reach you, and send it. Or ask Crazy Curtis: tell him your idea and he sends it to the team for you.',
      'Our design team gets in touch with you. Their replies also show under Crazy Curtis, in the menu.',
    ],
  },
  designExamples: 'Three sample looks for made-up companies, to show what our design team can do with the same page: a new logo, new colors and a new style. Tap one to see it bigger. Yours is designed with you, around your company.',
  designRequest: 'Your name, email and phone are filled in for you; change them if someone else should hear back. Describe what you’d like in your own words. It goes to Crazy Seal’s team, who will contact you.',
  readOnly: 'Only your company’s owner or an admin can change your brand. You can still download and share everything in the marketing kit.',
} satisfies Record<string, Help>
