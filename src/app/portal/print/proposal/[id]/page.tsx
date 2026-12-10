/**
 * The printable proposal (the same page as /print/proposal/<id>/) at an address inside the portal,
 * which the portal links to. The portal's home screen app covers /portal/ only
 * (src/lib/home-screen/apps.ts). An iPhone opens an address outside it in a separate browser
 * sheet, which may not be signed in. Kept out of analytics and ad tags like /print/
 * (src/lib/tracking/private-paths.ts): its title carries the customer's name.
 */
export const dynamic = 'force-dynamic'

export { default, generateMetadata } from '@/app/print/proposal/[id]/page'
