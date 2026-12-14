import { Sparkles } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { BUTTON } from './styles'
import { InfoTip } from './InfoTip'

/**
 * "New contractor demo": opens the portal, in a new tab, as a brand-new
 * contractor that was just made (src/lib/contractor/demo.ts). Each press
 * deletes the last demo and everything done in it, so it always starts from
 * the very beginning. A plain form post, so it needs no client JavaScript.
 */
export function DemoButton({ className }: { className?: string }) {
  return (
    <span className={twMerge('inline-flex items-center gap-1', className)}>
      <form action="/api/admin/view-as/demo/" method="post" target="_blank" className="inline-flex">
        <button type="submit" title="Open the portal as a brand-new contractor, from the very start" className={BUTTON.gold}>
          <Sparkles className="h-3.5 w-3.5" />
          New contractor demo
        </button>
      </form>
      <InfoTip
        label="New contractor demo"
        help={{
          what: 'Opens the portal in a new tab as a brand-new contractor, so you can walk a contractor through exactly what they’ll see on their first day.',
          points: [
            'Every press starts over: your last demo, and everything done in it (quotes, jobs, customers, photos and files), is deleted, and a new one is made with the standard look. A second press within a few seconds opens the same new one.',
            'It’s your own demo: other staff each have theirs.',
            'It starts at the portal, signed in. Signing up, the invite email, setting a password and the “Add to home screen” offer aren’t part of it (nothing is emailed, and View as never offers the home screen).',
            'Click around freely. Nothing leaves it: no emails, orders, warranties or messages to Crazy Seal go out.',
            'It’s never on the website, and it’s left out of the admin lists.',
            'Like any View as, it ends after 1 hour or when you click “Back to admin”.',
          ],
        }}
      />
    </span>
  )
}
