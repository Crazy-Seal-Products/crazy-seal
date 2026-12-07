'use client'

import { usePathname } from 'next/navigation'
import DefaultNotFound from 'next/dist/client/components/builtin/not-found'
import { getLayoutConfig } from '@/lib/layout-config'

/**
 * The root not-found page serves every part of the app: unknown addresses and notFound() in any
 * route without its own not-found file. Public (marketing) pages get the site's 404 (children);
 * the admin, the contractor portal, the Pro Hub, contractor pages and print pages keep Next's
 * plain built-in 404, as before the site had its own.
 */
export function NotFoundGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  if (getLayoutConfig(pathname || '/').zone !== 'marketing') return <DefaultNotFound />
  return <>{children}</>
}
