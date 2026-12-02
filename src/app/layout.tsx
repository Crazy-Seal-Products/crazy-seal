import type { Metadata } from "next";
import { Inter, Plus_Jakarta_Sans } from "next/font/google";
import { GoogleTagManager } from "@next/third-parties/google";
import "./globals.css";
import { GlobalLayout } from "@/components/layout/GlobalLayout";
import { TrackingProvider, MetaPixel, ClickCease, GoogleAds } from "@/components/tracking";
import { AuthRedirectCatcher } from "@/components/auth/AuthRedirectCatcher";
import { isPublicBuilderLive } from "@/lib/pricing/builder-live";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const jakarta = Plus_Jakarta_Sans({
  variable: "--font-jakarta",
  subsets: ["latin"],
  weight: ["500", "600", "700", "800"],
});

const SITE_URL = "https://crazyseal.com";

export const metadata: Metadata = {
  title: {
    default: "Crazy Seal | DIY Roofing Done Right",
    template: "%s | Crazy Seal",
  },
  description:
    "The Crazy Seal Roofing System is a patented, fluid-applied, seamless roofing system for RVs, commercial and residential flat roofs, and transportation vehicles. Backed by a 50 year warranty and shipped straight to your door.",
  keywords:
    "Crazy Seal, DIY roofing, seamless roofing system, silicone roof coating, RV roof, flat roof repair, fluid applied roofing, 50 year warranty",
  metadataBase: new URL(SITE_URL),
  // Every page names itself as the one address for its content ("./" is resolved against the
  // page's own path), so www, a vercel.app alias or a tracking query string never count as a
  // second copy. A page can still set its own.
  alternates: { canonical: "./" },
  icons: {
    icon: "/icon.png",
    apple: "/apple-icon.png",
  },
  openGraph: {
    type: "website",
    locale: "en_US",
    siteName: "Crazy Seal",
    title: "Crazy Seal | DIY Roofing Done Right",
    description:
      "Patented, fluid-applied, seamless roofing system backed by a 50 year warranty. Manufactured in the USA and shipped straight to your door.",
  },
  twitter: {
    card: "summary_large_image",
    title: "Crazy Seal | DIY Roofing Done Right",
    description:
      "Patented, fluid-applied, seamless roofing system backed by a 50 year warranty. Manufactured in the USA and shipped straight to your door.",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Store or quote builder: decides the header, footer and cart links (cached; off on any error).
  const builderLive = await isPublicBuilderLive();
  return (
    <html lang="en">
      {process.env.NEXT_PUBLIC_GTM_ID && (
        <GoogleTagManager gtmId={process.env.NEXT_PUBLIC_GTM_ID} />
      )}
      <body className={`${inter.variable} ${jakarta.variable} font-sans antialiased`}>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){var p=location.pathname.replace(/\\/+$/,'')||'/';if(p==='/portal/reset-password'||p==='/portal/login'||p==='/admin/reset-password')return;var h=location.hash||'';var auth=/access_token=/.test(h)&&/type=(recovery|invite|signup|magiclink|email)/.test(h);var err=/error=/.test(h)&&(/error_code=/.test(h)||/error_description=/.test(h));if(auth||err){location.replace('/portal/reset-password/'+location.search+location.hash);}})();`,
          }}
        />
        <MetaPixel />
        <ClickCease />
        <GoogleAds />
        <AuthRedirectCatcher />
        <TrackingProvider>
          <GlobalLayout builderLive={builderLive}>{children}</GlobalLayout>
        </TrackingProvider>
      </body>
    </html>
  );
}
