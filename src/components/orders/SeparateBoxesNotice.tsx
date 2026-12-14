import { Boxes } from 'lucide-react'
import { SEPARATE_BOXES_DETAIL, SEPARATE_BOXES_HEADLINE } from '@/lib/orders/notice'

/** The bold "may arrive in more than one box" notice. `compact` is the smaller one in Crazy Curtis's order card. */
export function SeparateBoxesNotice({ emphasis = false, compact = false }: { emphasis?: boolean; compact?: boolean }) {
  if (compact) {
    return (
      <div role="note" className="flex items-start gap-2.5 rounded-xl bg-highlight/20 px-3 py-3 ring-2 ring-highlight/80">
        <Boxes className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-[14px] font-extrabold leading-snug text-primary">{SEPARATE_BOXES_HEADLINE}</p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-gray-800">{SEPARATE_BOXES_DETAIL}</p>
        </div>
      </div>
    )
  }
  return (
    <div role="note" className={`flex items-start gap-3 rounded-2xl px-4 py-4 ring-2 sm:px-5 ${emphasis ? 'bg-highlight/25 ring-highlight' : 'bg-highlight/15 ring-highlight/70'}`}>
      <Boxes className="mt-0.5 h-6 w-6 shrink-0 text-primary" aria-hidden="true" />
      <div className="min-w-0">
        <p className="text-base font-extrabold leading-snug text-primary sm:text-lg">{SEPARATE_BOXES_HEADLINE}</p>
        <p className="mt-1 text-sm leading-relaxed text-gray-800">{SEPARATE_BOXES_DETAIL}</p>
      </div>
    </div>
  )
}
