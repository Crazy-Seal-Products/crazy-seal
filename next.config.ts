import type { NextConfig } from "next";
import { REDIRECTS } from "./src/lib/redirects";

/**
 * Sent with every response. (Vercel adds Strict-Transport-Security itself.)
 *
 * - X-Content-Type-Options: browsers use the type we send and never guess one.
 * - X-Frame-Options / frame-ancestors: no other site can put these pages in a
 *   frame (clickjacking the admin or the portal). The site frames only itself.
 * - Referrer-Policy: other sites learn the page's origin, not its full address
 *   (quote and certificate links carry a secret in the URL).
 * - Permissions-Policy: no camera or microphone; location only for our own
 *   pages (the contractor finder's "use my location"). The contractor portal
 *   allows the microphone (Crazy Curtis's voice button); admin pages also allow
 *   the camera and screen capture, for Crazy Curtis's videos.
 *
 * A full Content-Security-Policy for scripts is not here: the tag manager,
 * the Meta pixel, Turnstile and the review and video embeds each need an
 * allowance, and a wrong one breaks checkout or tracking silently. It should
 * be rolled out in report-only mode first.
 */
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
];

const nextConfig: NextConfig = {
  trailingSlash: true,
  // The brand studio draws its downloads with these font files (src/lib/brand-studio/render.ts reads them).
  outputFileTracingIncludes: {
    "/api/portal/brand/**": ["./src/lib/brand-studio/fonts/**/*"],
  },
  async redirects() {
    return REDIRECTS;
  },
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // The contractor portal: the microphone, for Crazy Curtis's voice button (dictation). The camera
      // stays off: a photo for a request comes from the phone's own picker, which needs no permission.
      {
        source: "/portal/:path*",
        headers: [{ key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=(self)" }],
      },
      // Admin pages only: Crazy Curtis records a short video for a staff ticket, of the screen
      // (display-capture) or with the camera and microphone. Listed after the rule above so this
      // Permissions-Policy wins there; every other page keeps camera and microphone off. A browser
      // applies it to a page as it loads, so an admin page reached by an in-app navigation (from
      // sign-in) keeps the off policy: Curtis's launcher reloads such a page once (CurtisPanel.tsx).
      {
        source: "/portal/admin/:path*",
        headers: [{ key: "Permissions-Policy", value: "camera=(self), microphone=(self), display-capture=(self), geolocation=(self)" }],
      },
      // Pages whose address is a key (a warranty certificate's ?t=, a
      // set-password link's ?token=, a quote's /quote/<token>/, an order
      // page's /order-status/<id>/?t=): nothing a
      // visitor clicks or loads from them is told the address, and search
      // engines are told not to list them. Listed after the rule above so
      // this Referrer-Policy wins.
      ...["/print/:path*", "/pro/reset/:path*", "/portal/set-password/:path*", "/portal/reset-password/:path*", "/quote/:token/:path*", "/order-status/:path*"].map((source) => ({
        source,
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      })),
    ];
  },
  images: {
    // Nothing in the app uses next/image, but /_next/image still answered for
    // any file on these hosts, and media.crazyseal.com holds visitors' uploads.
    // Off, so the optimiser can't be fed files a stranger uploaded.
    unoptimized: true,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "media.crazyseal.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "i.ytimg.com",
        pathname: "/**",
      },
    ],
  },
};

export default nextConfig;
