import { NextResponse } from 'next/server'
import { getProUser } from '@/lib/pro/auth'
import { certificatePath } from '@/lib/warranty/certificate'
import { certificateOpens, reviewIsOn } from '@/lib/warranty/review'
import { loadJobsForPro, loadProContext } from '@/lib/pro/context'

export async function GET() {
  const user = await getProUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const ctx = await loadProContext(user)
  const jobs = await loadJobsForPro(ctx)
  // Under the warranty review (migration 060) a certificate is linked once it's approved.
  const reviewOn = await reviewIsOn()

  return NextResponse.json({
    registrations: jobs.registrations.map((r) => ({
      ...r,
      certificatePath: certificateOpens(r.status, reviewOn, r.review_required) ? certificatePath(r.id) : null,
    })),
    claims: jobs.claims,
    transfers: jobs.transfers,
  })
}
