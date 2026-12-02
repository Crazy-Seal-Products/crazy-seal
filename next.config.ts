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
 *   pages (the contractor finder's "use my location").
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
  async redirects() {
    return [
      // www.crazyseal.com served the whole site a second time. Pages go to the
      // bare domain, so there is one address per page (and one set of sign-in
      // cookies). API routes are left alone: a form already open on www when
      // this deploys can still be sent, where a redirected POST would fail.
      {
        source: "/:path((?!api/).*)",
        has: [{ type: "host", value: "www.crazyseal.com" }],
        destination: "https://crazyseal.com/:path",
        permanent: true,
      },
      ...REDIRECTS,
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // Pages whose address is a key (a warranty certificate's ?t=, a
      // set-password link's ?token=, a quote's /quote/<token>/): nothing a
      // visitor clicks or loads from them is told the address, and search
      // engines are told not to list them. Listed after the rule above so
      // this Referrer-Policy wins.
      ...["/print/:path*", "/pro/reset/:path*", "/portal/set-password/:path*", "/portal/reset-password/:path*", "/quote/:token/:path*"].map((source) => ({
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
