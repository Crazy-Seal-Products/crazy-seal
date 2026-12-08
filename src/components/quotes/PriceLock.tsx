import type { ReactNode } from 'react'
import { Clock, Lock } from 'lucide-react'
import { twMerge } from 'tailwind-merge'

/**
 * The 72-hour price lock, said loudly: every public quote's price holds for
 * pricing_settings.offer_hours (72) from when it's saved. A round "72 HOURS"
 * seal, then the headline and a line of detail. Used by the public builder
 * (before saving) and the buyer's quote page (with the live countdown as the
 * detail).
 */
export function HoursSeal({ hours, className, tone = 'gold', size = 'md' }: { hours: number; className?: string; tone?: 'gold' | 'red'; size?: 'md' | 'lg' }) {
  return (
    <span
      aria-hidden="true"
      className={twMerge(
        'relative grid shrink-0 place-items-center rounded-full text-center shadow-[0_10px_24px_-10px_rgb(0_0_0/0.45)] ring-4',
        size === 'lg' ? 'h-24 w-24' : 'h-[4.5rem] w-[4.5rem]',
        tone === 'gold' ? 'bg-gradient-to-b from-[#ffe27a] to-[#f5c542] text-primary-dark ring-[#f5c542]/35' : 'bg-gradient-to-b from-red-500 to-red-600 text-white ring-red-500/25',
        className,
      )}
    >
      <span className="absolute inset-1.5 rounded-full border-2 border-dashed border-current opacity-25" />
      <span className="leading-none">
        <span className={twMerge('block font-black tracking-tight font-[family-name:var(--font-display)]', size === 'lg' ? 'text-[2.25rem]' : 'text-[1.65rem]')}>{hours}</span>
        <span className={twMerge('block font-extrabold uppercase tracking-[0.18em]', size === 'lg' ? 'text-[10.5px]' : 'text-[9px]')}>hours</span>
      </span>
    </span>
  )
}

export function PriceLockBanner({
  hours,
  title,
  children,
  tone = 'gold',
  className,
}: {
  hours: number
  title: ReactNode
  children?: ReactNode
  tone?: 'gold' | 'red'
  className?: string
}) {
  return (
    <div
      className={twMerge(
        'relative flex items-center gap-4 overflow-hidden rounded-2xl p-4 ring-1',
        tone === 'gold' ? 'bg-gradient-to-br from-[#fff3c4] via-[#fff8dc] to-white ring-[#f5c542]' : 'bg-gradient-to-br from-red-50 to-white ring-red-200',
        className,
      )}
    >
      <HoursSeal hours={hours} tone={tone} />
      <div className="min-w-0">
        <p className={twMerge('flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.18em]', tone === 'gold' ? 'text-[#8a5a00]' : 'text-red-700')}>
          {tone === 'gold' ? <Lock className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />}
          {tone === 'gold' ? `${hours}-hour price lock` : 'Price lock ended'}
        </p>
        <p className="mt-0.5 text-[17px] font-extrabold leading-snug text-primary-dark">{title}</p>
        {children && <div className="mt-1 text-[13px] leading-snug text-gray-700">{children}</div>}
      </div>
    </div>
  )
}
