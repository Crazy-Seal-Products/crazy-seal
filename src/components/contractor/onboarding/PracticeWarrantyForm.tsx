'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, BadgeCheck, Check } from 'lucide-react'
import { Panel } from '@/components/portal/ui'
import { portalButton, portalGhostButton } from '@/components/portal/portal-styles'
import { RegisterWarrantyForm, type PracticeWarrantyForm as Practice } from '@/components/contractor/warranties/WarrantyForms'
import { registerPracticeWarranty } from '@/lib/onboarding/actions'
import { PRACTICE_ORDER_NUMBER } from '@/lib/onboarding/practice'
import { GET_STARTED, STEP_INFO } from '@/lib/onboarding/steps'

/**
 * Getting started's practice warranty (step 3): the real registration form
 * for the practice order. Photos are optional and stay on this device, and
 * nothing is filed or emailed (registerPracticeWarranty only checks the
 * answers and records the step). Then See your branding; when that was done
 * before, finishing this makes the company Qualified and their portal opens.
 */
export function PracticeWarrantyForm({ installer }: { installer: { name: string; phone: string; email: string } }) {
  const [qualified, setQualified] = useState(false)
  const practice = useMemo<Practice>(
    () => ({
      submit: async (answers) => {
        // The server says why when this person can't (View as, or a role that can't register warranties).
        const r = await registerPracticeWarranty(answers)
        if (r.ok && r.qualified) setQualified(true)
        return r.ok ? { ok: true } : r
      },
      done: (
        <Panel className="py-10 text-center">
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-[var(--p-primary)] bg-[image:var(--p-primary-grad)] text-[var(--p-primary-ink)] shadow-[var(--p-glow)]">
            {qualified ? <BadgeCheck className="h-8 w-8" /> : <Check className="h-8 w-8" strokeWidth={3} />}
          </span>
          <h2 className="mt-5 text-2xl font-extrabold text-[var(--p-ink)]">{qualified ? 'You’re Qualified!' : 'Practice warranty registered'}</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-[var(--p-muted)]">
            {qualified ? 'That was the last step: your company is a Qualified Crazy Seal contractor. ' : ''}
            Nothing was sent: it was practice. With a real one, your customer gets an email and Crazy Seal’s warranty team checks the photos.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            {qualified ? (
              <Link href="/portal/" className={portalButton}>
                Go to your portal <ArrowRight className="h-4 w-4" />
              </Link>
            ) : (
              <>
                <Link href={STEP_INFO.page.href} className={portalButton}>
                  Next: {STEP_INFO.page.title.toLowerCase()} <ArrowRight className="h-4 w-4" />
                </Link>
                <Link href={GET_STARTED} className={portalGhostButton}>
                  All steps
                </Link>
              </>
            )}
          </div>
        </Panel>
      ),
    }),
    [qualified],
  )
  return (
    <RegisterWarrantyForm
      projects={[]}
      orders={[{ name: PRACTICE_ORDER_NUMBER, hasWarranty: false }]}
      prefill={{ projectId: '', firstName: '', lastName: '', email: '', phone: '', projectType: '', squareFootage: '', orderNumber: PRACTICE_ORDER_NUMBER }}
      installer={installer}
      practice={practice}
    />
  )
}
