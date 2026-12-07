'use client'

import { useMemo, useState } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion'
import { ArrowUpRight, Download, FileText, FolderOpen, Image as ImageIcon, Search, Video, type LucideIcon } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import type { LessonResource, PortalModule } from '@/lib/portal/modules'
import { InfoTip, Panel, ViewHeader, portalInput, type Help } from '@/components/portal/ui'

const TYPE_META: Record<LessonResource['type'], { label: string; icon: LucideIcon }> = {
  pdf: { label: 'PDFs', icon: FileText },
  page: { label: 'Pages', icon: ArrowUpRight },
  video: { label: 'Video', icon: Video },
  images: { label: 'Images', icon: ImageIcon },
  folder: { label: 'Folders', icon: FolderOpen },
}

const PAGE_HELP: Help = {
  what: 'Every paper, web page, video and picture pack your training links to, in one list.',
  points: [
    'Tap one to open it; PDFs are papers like brochures and guides to save, print or send.',
    'The line under each name says which training module it comes from.',
  ],
}

const FILTER_HELP =
  'Show one kind only. PDFs: papers to save or print. Pages: web pages to read or show customers. Video: ready-made videos. Images: picture packs. Folders: groups of files.'

interface LibraryItem extends LessonResource {
  module: string
  moduleNumber: number
}

// Every resource referenced across the program, de-duplicated by URL.
function libraryOf(modules: PortalModule[]): LibraryItem[] {
  const seen = new Set<string>()
  const out: LibraryItem[] = []
  for (const m of modules) {
    for (const l of m.lessons) {
      for (const r of l.resources ?? []) {
        if (seen.has(r.href)) continue
        seen.add(r.href)
        out.push({ ...r, module: m.eyebrow, moduleNumber: m.number })
      }
    }
  }
  return out
}

/** The resource library: every material the training lessons link to, by type, searchable. */
export function ResourcesView({ modules }: { modules: PortalModule[] }) {
  const library = useMemo(() => libraryOf(modules), [modules])
  const [type, setType] = useState<LessonResource['type'] | 'all'>('all')
  const [query, setQuery] = useState('')
  const types = useMemo(() => Array.from(new Set(library.map((r) => r.type))), [library])
  const items = library.filter(
    (r) => (type === 'all' || r.type === type) && (query === '' || `${r.label} ${r.module}`.toLowerCase().includes(query.toLowerCase()))
  )

  return (
    <>
      <ViewHeader
        kicker="Resources"
        title="Your training materials, one place"
        description="Brochures, presentation pages, video packages and install guides from across your training."
        help={PAGE_HELP}
        helpLabel="Resources"
      />
      <Panel>
        <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-1 md:shrink-0">
            <LayoutGroup id="resource-filter">
              {/* A grid of tabs on a phone (a pill that wraps looks broken), one pill row from sm up. */}
              <div className="grid min-w-0 flex-1 grid-cols-3 gap-1 rounded-2xl bg-white/[0.05] p-1 ring-1 ring-white/10 sm:inline-flex sm:flex-none sm:flex-wrap sm:rounded-full">
                {(['all', ...types] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => setType(t)}
                    className={twMerge('relative rounded-full px-3 py-1.5 text-xs font-semibold transition-colors', type === t ? 'text-primary' : 'text-blue-100/70 hover:text-white')}
                  >
                    {type === t && <motion.span layoutId="res-pill" className="absolute inset-0 rounded-full bg-[#fff] shadow-sm" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
                    <span className="relative">{t === 'all' ? 'All' : TYPE_META[t].label}</span>
                  </button>
                ))}
              </div>
            </LayoutGroup>
            <InfoTip label="Kinds of resources" help={FILTER_HELP} size="xs" />
          </div>
          <label className="relative block md:w-72 md:min-w-0">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-blue-100/40" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search materials" className={twMerge(portalInput, 'rounded-full pl-10')} />
          </label>
        </div>

        {!items.length && (
          <p className="py-8 text-center text-sm text-blue-100/55">{library.length ? 'Nothing matches that search.' : 'No resources yet.'}</p>
        )}
        <motion.div layout className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <AnimatePresence>
            {items.map((r) => {
              const Icon = TYPE_META[r.type].icon
              const external = r.href.startsWith('http')
              return (
                <motion.a
                  layout
                  key={r.href}
                  href={r.href}
                  target={external ? '_blank' : undefined}
                  rel={external ? 'noopener noreferrer' : undefined}
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ duration: 0.25 }}
                  className="group flex items-center gap-3 rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/[0.07] transition-colors hover:bg-white/[0.07] hover:ring-accent/30"
                >
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-secondary-light/40 to-white/[0.04] ring-1 ring-white/10">
                    <Icon className="h-5 w-5 text-white" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 block text-sm font-semibold leading-snug">{r.label}</span>
                    <span className="block text-[11px] text-blue-100/50">
                      Module {r.moduleNumber} · {r.module}
                    </span>
                  </span>
                  {r.type === 'pdf' ? (
                    <Download className="h-4 w-4 shrink-0 text-blue-100/40 transition group-hover:text-accent-light" />
                  ) : (
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-blue-100/40 transition group-hover:rotate-45 group-hover:text-accent-light" />
                  )}
                </motion.a>
              )
            })}
          </AnimatePresence>
        </motion.div>
      </Panel>
    </>
  )
}
