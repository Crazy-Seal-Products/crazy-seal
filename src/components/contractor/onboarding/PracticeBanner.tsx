import Link from 'next/link'
import { ArrowLeft, Eye, FlaskConical } from 'lucide-react'
import { InfoTip, type Help } from '@/components/portal/ui'

const HELP: Help = {
  what: 'This is the real screen, in practice mode, so you learn it by using it.',
  points: [
    'Nothing here is real: no quote is added to your saved quotes, nothing is ordered or charged, no warranty is filed, and no one gets an email.',
    'Photos you pick stay on your phone or computer. They aren’t uploaded.',
    'When you finish, it counts as this getting-started step for your whole company.',
  ],
}

/**
 * The strip at the top of a practice screen (getting started's kit, order and
 * warranty): what step it is, that nothing is real, and the way back.
 */
export function PracticeBanner({ number, title, viewAs, back = true }: { number: number; title: string; viewAs: boolean; back?: boolean }) {
  return (
    <div className="mb-5 flex flex-col gap-2">
      {back && (
        <Link href="/portal/get-started/" className="group inline-flex w-fit items-center gap-1.5 text-sm text-[var(--p-muted)] transition hover:text-[var(--p-ink)]">
          <ArrowLeft className="h-4 w-4 transition group-hover:-translate-x-0.5" /> All steps
        </Link>
      )}
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-2xl bg-[color-mix(in_oklab,var(--p-accent)_10%,transparent)] px-4 py-3 text-sm text-[var(--p-ink)] ring-1 ring-[color-mix(in_oklab,var(--p-accent)_28%,transparent)]">
        <FlaskConical className="h-4 w-4 shrink-0 text-[var(--p-accent)]" />
        <span className="min-w-0 flex-1">
          <strong>Practice · step {number}: {title}.</strong> Nothing here is real: no quote, order, warranty, email or charge.
        </span>
        <InfoTip label="Practice mode" help={HELP} size="xs" className="-my-1.5" />
      </p>
      {viewAs && (
        <p className="flex items-start gap-2 rounded-2xl bg-white/[0.04] px-4 py-2.5 text-xs text-[var(--p-muted)] ring-1 ring-white/[0.07]">
          <Eye className="mt-0.5 h-3.5 w-3.5 shrink-0" /> You’re viewing as this contractor: you can show them this screen, but it won’t save or count. Steps only count when they do them.
        </p>
      )}
    </div>
  )
}
