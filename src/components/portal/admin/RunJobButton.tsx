'use client'

import { useRouter } from 'next/navigation'
import { ActionButton } from '@/components/portal/admin/controls'

/**
 * "Run now" for one scheduled job: a POST to /api/admin/jobs/run/ from this
 * page (the server checks the role and that the request came from the site),
 * then the page is read again so the row shows the new run.
 */
export function RunJobButton({ job, title }: { job: string; title: string }) {
  const router = useRouter()
  return (
    <ActionButton
      confirm={`Run “${title}” now?`}
      action={async () => {
        try {
          const res = await fetch('/api/admin/jobs/run/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ job }) })
          const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
          router.refresh()
          if (res.ok && data?.ok) return { ok: true as const, message: 'Ran' }
          return { ok: false as const, error: data?.error || (res.status === 500 ? 'It ran and failed. See the result.' : `Couldn’t run it (${res.status}).`) }
        } catch {
          return { ok: false as const, error: 'Couldn’t reach the server.' }
        }
      }}
    >
      Run now
    </ActionButton>
  )
}
