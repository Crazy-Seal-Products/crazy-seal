import type { Help } from '@/components/portal/ui'

/** The brand studio's "?" notes, in plain words. */
export const HELP = {
  tabs: {
    what: 'The brand studio has two parts.',
    points: [
      'Marketing kit: ready-made posts, flyers, brochures and videos with your logo, colors and phone already on them. Download or share them.',
      'Your brand: your logo, colors, tagline and contact details. They go on your page on the Crazy Seal website and on everything in your kit.',
    ],
  },
  reset: 'Throws away the changes you haven’t published yet and goes back to your brand as it is now.',
  publish: {
    what: 'Saves your brand and puts it live.',
    points: [
      'Your page on the Crazy Seal website shows it on its next load.',
      'Everything you download from your marketing kit carries it from then on.',
      'Your logo, tagline, phone and own colors also go on the proposals you print.',
    ],
  },
  identity: 'Who you are, as customers see you: your company name, your page on the Crazy Seal website, a short tagline and your logo.',
  companyName: 'Your company name comes from Crazy Seal’s dealer list. To change it, call Crazy Seal: changing it also changes your page’s address.',
  pageAddress: 'Your page on the Crazy Seal website, where customers find you on the map and ask you for a quote. Crazy Seal turns it on.',
  tagline: 'A short line under the big headline on your page, like “Flat roofs, sealed for good.” It also goes on your flyers and proposals.',
  logo: 'Your company logo. It goes on your page, the Find a Contractor map, your proposals and everything in your marketing kit, always on a white tile so it reads on any color. A PNG with a see-through background looks best; an all-white logo won’t show on the white tile, so use a colored version. Nothing changes until you tap Publish brand.',
  colors: {
    what: 'The colors of your page and your marketing kit.',
    points: [
      'Pick a ready-made palette, or choose your own main color and accent.',
      'Main color: the big background areas. Accent: buttons, phone numbers and highlights.',
      'Printed proposals use only colors you chose yourself; with a ready-made palette they keep Crazy Seal’s colors.',
    ],
  },
  palette: 'Ready-made pairs of colors that look good together. Tapping one clears your own colors.',
  primary: 'Your own main color, for the big areas at the top of your page and behind your posts. Tap the square to pick one, or type a code like #003365. The arrow goes back to the palette’s color.',
  accent: 'Your own second color, for buttons, phone numbers and highlights. Tap the square to pick one, or type a code like #F9EA1C. The arrow goes back to the palette’s color.',
  contact: 'How customers reach you. These go on your page and on every post, flyer and brochure in your kit.',
  phone: 'The number on your page’s Call buttons, the Find a Contractor map, your proposals and your marketing kit. It also changes the company phone Crazy Seal has for you.',
  website: 'Your own website, if you have one, like yourcompany.com. It goes on your flyers, posts and brochures. Leave it empty and they show your Crazy Seal page instead.',
  email: 'The email on your flyers and brochures. It’s the company email Crazy Seal has for you; to change it, call Crazy Seal.',
  preview: 'A live look at the top of your page with your changes, before you publish. The big headline comes with your page; you can’t change it here.',
  kitSample: 'One piece of your marketing kit with your changes, so you can see how your colors and logo look on a post.',
  kit: {
    what: 'Ready-made marketing from Crazy Seal with your logo, colors and contact details already on it.',
    points: [
      'Tap any piece to see it big, then download it or share it.',
      'Posts and stories are pictures for Facebook, Instagram and other social media. Flyers and brochures are to print or send.',
      'Videos are Crazy Seal’s video ads. Each comes with an end card (your logo and phone) and a caption with your details.',
      'Your own kind of roofs come first.',
    ],
  },
  filter: 'Show one kind only. Social: square posts, wide posts and stories for Facebook, Instagram and the like. Print: flyers and brochures to print or send. Videos: video ads.',
  download: 'Saves the file to your phone or computer, with your brand on it. On a phone, look in your Photos or Files.',
  downloadPdf: 'Saves a PDF, ready to print on letter paper or to email.',
  openToPrint: 'Opens the brochure in a new tab, with your details on it, so you can print it from there. If nothing opens, your browser saves it as a download instead.',
  share: 'Opens your phone’s share menu, so you can post the picture straight to Facebook, Instagram, Messages or email. The caption is copied for you to paste.',
  shareBrochure: 'Opens your phone’s share menu, so you can send the brochure’s PDF by email or Messages, save it to your Files, or print it.',
  caption: {
    what: 'Words to post with it, from Crazy Seal’s ad copy, with your name and phone already filled in.',
    points: ['Pick where you’re posting: each site gets its own wording.', 'You can change the words before you copy them.', 'Tap Copy, then paste it into your post.'],
  },
  sharePage: 'Posts a link to your page on the Crazy Seal website, where customers can ask you for a quote.',
  unpublished: 'You have changes you haven’t published. Downloads carry your published brand, so publish first to put your changes on them.',
  video: {
    what: 'A Crazy Seal video ad, ready to post or run as an ad.',
    points: [
      'Download the video, then post it with the caption below (it has your name and phone).',
      'Download your end card too: add it as the last few seconds in any video app so viewers see who to call.',
    ],
  },
  endCard: 'A picture with your logo, name and phone, the size of a video. Add it to the end of the video in any video app.',
  brochure: {
    what: 'Crazy Seal’s own brochure, with your company’s details printed in its “contact your dealer” box.',
    points: ['It’s two-sided: print both sides on one sheet of letter paper, turned the long way, and fold it in three.', 'Or email the PDF to a customer.'],
  },
  connections: 'Where to go next: your page on the Crazy Seal website, your training on marketing, Crazy Seal’s other papers and videos, and ready-made emails and AI prompts for writing ads.',
  readOnly: 'Only your company’s owner or an admin can change your brand. You can still download and share everything in the marketing kit.',
} satisfies Record<string, Help>
