import { NextRequest, NextResponse } from 'next/server'
import { requireStaff } from '@/lib/admin/require-staff'
import { createAdminClient } from '@/lib/supabase/admin'
import { listContactMarketingReviews, updateContactMarketingReview, ZohoScopeError } from '@/lib/zoho/client'
import { REVIEWS_FOR_MARKETING } from '@/lib/warranty/classification'
import { MARKETING_REVIEW_VALUES } from '@/lib/warranty/marketing-reviews'

export async function POST() {
  const staff = await requireStaff('warranties')
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const contacts = await listContactMarketingReviews(MARKETING_REVIEW_VALUES)
    const supabase = createAdminClient()

    let matched = 0
    let updated = 0
    const unmatched: string[] = []

    for (const contact of contacts) {
      // Any case, but otherwise exactly this email: `%` and `_` are escaped (an underscore in an
      // address would match any character), and rows are checked for exact equality after.
      const wanted = String(contact.email ?? '').trim().toLowerCase()
      if (!wanted || wanted.includes('*')) {
        unmatched.push(contact.email)
        continue
      }
      const { data: found, error } = await supabase
        .from('warranty_registrations')
        .select('id, email, reviews_for_marketing')
        .ilike('email', wanted.replace(/[\\%_]/g, '\\$&'))
      const data = (found ?? []).filter((row) => String(row.email ?? '').trim().toLowerCase() === wanted)

      if (error) {
        console.error('[sync-reviews] lookup error:', error.message)
        continue
      }
      if (!data?.length) {
        unmatched.push(contact.email)
        continue
      }

      matched += data.length
      const stale = data.filter((row) => row.reviews_for_marketing !== contact.reviews_for_marketing)
      if (!stale.length) continue

      const { error: updateError } = await supabase
        .from('warranty_registrations')
        .update({ reviews_for_marketing: contact.reviews_for_marketing })
        .in('id', stale.map((row) => row.id))

      if (updateError) {
        console.error('[sync-reviews] update error:', updateError.message)
        continue
      }
      updated += stale.length
    }

    return NextResponse.json({
      success: true,
      zoho_contacts: contacts.length,
      matched,
      updated,
      unmatched: unmatched.length,
    })
  } catch (err) {
    if (err instanceof ZohoScopeError) {
      return NextResponse.json({ error: err.message, code: 'ZOHO_SCOPE' }, { status: 403 })
    }
    console.error('[sync-reviews]', err)
    return NextResponse.json({ error: 'Failed to sync reviews from Zoho.' }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest) {
  const staff = await requireStaff('warranties')
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await request.json()
    const { id, reviews_for_marketing, email, push_to_zoho } = body as {
      id?: string
      reviews_for_marketing?: string | null
      email?: string
      push_to_zoho?: boolean
    }

    if (!id) {
      return NextResponse.json({ error: 'id is required' }, { status: 400 })
    }
    // The old Zoho picklist's values (the Warranties page no longer sorts registrations for marketing).
    if (reviews_for_marketing && !(REVIEWS_FOR_MARKETING as readonly string[]).includes(reviews_for_marketing)) {
      return NextResponse.json({ error: 'Unknown classification' }, { status: 400 })
    }

    const supabase = createAdminClient()
    const { error } = await supabase
      .from('warranty_registrations')
      .update({ reviews_for_marketing: reviews_for_marketing || null })
      .eq('id', id)

    if (error) {
      return NextResponse.json({ error: 'Failed to save review.' }, { status: 500 })
    }

    let zoho_pushed = false
    if (push_to_zoho && email) {
      try {
        zoho_pushed = await updateContactMarketingReview(email, reviews_for_marketing || null)
      } catch (err) {
        if (!(err instanceof ZohoScopeError)) {
          console.error('[sync-reviews] zoho push:', err)
        }
      }
    }

    return NextResponse.json({ success: true, zoho_pushed })
  } catch (err) {
    console.error('[sync-reviews] PATCH', err)
    return NextResponse.json({ error: 'Failed to save review.' }, { status: 500 })
  }
}
