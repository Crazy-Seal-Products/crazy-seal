import type { MetadataRoute } from 'next'

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/admin/', '/pro/', '/portal/', '/api/', '/internal/', '/order-status/'],
      },
    ],
    sitemap: 'https://crazyseal.com/sitemap.xml',
  }
}
