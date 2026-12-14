// Renders the emails the site already sent before the production-readiness work (the final check
// added the portal's warranty forms, the team invite and the chat and support emails), each with the
// same ordinary inputs, so their wording and layout can be compared with how they were written
// (tests/email/unchanged-wording.test.mjs and tests/email/golden-emails.json).
//
// The scenarios go through the real routes where a route decides what goes in the email (which
// rows, which recipients), and call the template directly otherwise. Inputs contain no characters
// that need escaping, because escaping typed values is the one intended difference.
import { setup, post, runAfter, mail, json } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
process.env.NEXT_PUBLIC_SITE_URL = 'https://crazyseal.com'
process.env.PDF_SECRET = 'render-secret'
// The order page's links are signed with PDF_SECRET here (src/lib/orders/links.ts), whatever the shell has.
delete process.env.ORDER_PAGE_SECRET
delete process.env.ORDER_PAGE_SECRET_PREVIOUS
process.env.LEAD_NOTIFICATION_EMAIL = 'staff@crazyseal.com'
process.env.GMAIL_CLIENT_ID = 'id'
process.env.GMAIL_CLIENT_SECRET = 'secret'
process.env.GMAIL_REFRESH_TOKEN = 'token'
process.env.ZOHO_CLIENT_ID = 'z'
process.env.ZOHO_CLIENT_SECRET = 'z'
process.env.ZOHO_REFRESH_TOKEN = 'z'
process.env.SHOPIFY_STORE_DOMAIN = 'render.myshopify.com'
process.env.SHOPIFY_CLIENT_ID = 'id'
process.env.SHOPIFY_CLIENT_SECRET = 'secret'
process.env.TURNSTILE_SECRET_KEY = 'x'
process.env.PORTAL_SESSION_SECRET = 'render-session-secret-that-is-long-enough'
process.env.PORTAL_ADMIN_USERS = 'amber@crazyseal.com|Amber Zep|salt:hash'
delete process.env.EMAIL_CAPTURE_DIR

export async function renderEmails() {
  const quiet = { log: console.log, error: console.error, warn: console.warn }
  console.log = console.error = console.warn = () => {}
  const out = {}
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const PHOTO = (n) => `https://media.crazyseal.com/user-uploads/warranty/170000000000${n}-abcdef12.jpg`
  const fetchStub = (url) => {
    if (url.includes('accounts.zoho')) return json({ access_token: 'tok', expires_in: 3600 })
    if (url.includes('zohoapis')) return json({ data: [{ status: 'success', code: 'SUCCESS', details: { id: 'zoho-1' } }] }, 201)
    if (url.includes('/admin/oauth/access_token')) return json({ access_token: 'tok', expires_in: 86400 })
    if (url.includes('myshopify.com')) return json({ data: { customers: { nodes: [] }, orders: { nodes: [] } } })
    if (url.includes('graph.facebook.com')) return json({ events_received: 1 })
  }
  const world = (tables = {}) => setup({ fetch: fetchStub, tables: { leads: [], visitors: [], sessions: [], journey_events: [], warranty_registrations: [], warranty_claims: [], warranty_transfers: [], shopify_orders: [], shopify_customers: [], outbox: [], rate_limits: [], ...tables } })
  /** Everything sent, however it was started: after(), a detached promise, or the outbox. */
  async function settle() {
    for (let i = 0; i < 4; i++) { await runAfter(); await sleep(40) }
    return mail().map((m) => ({ from: m.from ?? null, to: m.to, subject: m.subject, replyTo: m.replyTo ?? null, html: m.html }))
  }
  async function scenario(name, run) {
    try { out[name] = await run() } catch (err) { out[name] = { error: String(err?.message ?? err).slice(0, 300) } }
  }

  await scenario('lead: quote request with a photo', async () => {
    world()
    const { POST } = await import('@/app/api/leads/route')
    const res = await post(POST, '/api/leads/', { name: 'Dana Lopez', email: 'dana.lopez@example.com', phone: '813-555-0199', street_address: '12 Bay St', city: 'Tampa', state: 'FL', zip_code: '33601', project_type: 'RV Roof', rv_length: '32', lead_type: 'quote', how_heard: 'Google', message: 'Leak over the slide out', source_page: '/contact', photo_urls: [PHOTO(1), PHOTO(2)], texting_consent: true, turnstile_token: 'ok' })
    return { status: res.status, emails: await settle() }
  })
  await scenario('lead: dealer enquiry', async () => {
    world()
    const { POST } = await import('@/app/api/leads/route')
    const res = await post(POST, '/api/leads/', { name: 'Mike Roofer', email: 'mike@mikesroofing.com', phone: '205-555-0101', city: 'Alabaster', state: 'AL', zip_code: '35007', business_name: 'Mikes Roofing', business_type: 'Roofing contractor', business_website: 'https://mikesroofing.com', lead_type: 'business', square_footage: '5000', message: 'We would like to become a dealer', source_page: '/professionals', turnstile_token: 'ok' })
    return { status: res.status, emails: await settle() }
  })
  await scenario('lead: plain contact, minimal', async () => {
    world()
    const { POST } = await import('@/app/api/leads/route')
    const res = await post(POST, '/api/leads/', { name: 'Sam', email: 'sam@example.com', lead_type: 'contact', turnstile_token: 'ok' })
    return { status: res.status, emails: await settle() }
  })
  // The public form before the warranty review (migration 060 not applied): the certificate goes
  // with the confirmation at once, as it always did. The review's emails are further down.
  await scenario('warranty registration: installed by a contractor (before the review, 060)', async () => {
    delete world().functions.warranty_review_on
    const { POST } = await import('@/app/api/warranty/register/route')
    const res = await post(POST, '/api/warranty/register/', { name: 'Ruth Carter', email: 'ruth@example.com', phone: '555-0144', customer_details: 'Carter Camping LLC', order_number: '9001', project_type: 'RV Roof', rv_length: '32', install_type: 'contractor', installer_name: 'Chase Stiver', installer_phone: '205-555-0101', installer_email: 'chase@roadsiderv.com', before_photo_urls: [PHOTO(1)], after_photo_urls: [PHOTO(2)], rating: 5, experience_notes: 'Great product and easy to apply', contractor_notes: 'Two coats', warranty_consent: true, photo_display_consent: true, turnstile_token: 'ok' })
    return { status: res.status, emails: await settle() }
  })
  await scenario('warranty registration: self installed (before the review, 060)', async () => {
    delete world().functions.warranty_review_on
    const { POST } = await import('@/app/api/warranty/register/route')
    const res = await post(POST, '/api/warranty/register/', { name: 'Hank Hill', email: 'hank@example.com', phone: '555-0122', order_number: '#7002', project_type: 'Other', square_footage: '1200', install_type: 'diy', before_photo_urls: [PHOTO(1)], after_photo_urls: [PHOTO(2)], rating: 4, experience_notes: 'Went on fine', warranty_consent: true, photo_display_consent: false, turnstile_token: 'ok' })
    return { status: res.status, emails: await settle() }
  })
  await scenario('warranty claim', async () => {
    world({ warranty_registrations: [{ id: 'reg-1', order_number: '9001', email: 'ruth@example.com', created_at: '2026-10-01T00:00:00Z' }] })
    const { POST } = await import('@/app/api/warranty/claim/route')
    const res = await post(POST, '/api/warranty/claim/', { name: 'Ruth Carter', email: 'ruth@example.com', phone: '555-0144', order_number: '9001', failure_description: 'A seam is lifting at the front cap', photo_urls: [PHOTO(3)], turnstile_token: 'ok' })
    return { status: res.status, emails: await settle() }
  })
  await scenario('warranty transfer', async () => {
    world()
    const { POST } = await import('@/app/api/warranty/transfer/route')
    const res = await post(POST, '/api/warranty/transfer/', { new_owner_name: 'Nora Newowner', new_owner_email: 'nora@example.com', new_owner_phone: '555-0111', original_owner_email: 'ruth@example.com', order_number: '9001', transfer_notes: 'Bought the RV in May', turnstile_token: 'ok' })
    return { status: res.status, emails: await settle() }
  })
  await scenario('contractor quote request', async () => {
    world({ contractors: [{ id: '11111111-1111-4111-8111-111111111111', slug: 'roadside-rv-repair', segment: 'rv', company: 'Roadside RV Repair', first_name: 'Chase', last_name: 'Stiver', email: 'chase@roadsiderv.com', phone: '(205) 555-0101', city: 'Alabaster', state: 'AL', zip: '35007', is_listed: true, deleted_at: null }], contractor_redirects: [] })
    const { POST } = await import('@/app/api/contractors/quote/route')
    const res = await post(POST, '/api/contractors/quote/', { slug: 'roadside-rv-repair', name: 'Pat Camper', email: 'pat@example.com', phone: '205-555-0188', zip: '35007', size: '28', message: 'Roof is chalking', texting_consent: true, turnstile_token: 'ok' })
    return { status: res.status, emails: await settle() }
  })
  await scenario('sign-in, sign-up, reset and staff set-password links', async () => {
    world()
    const g = await import('@/lib/email/gmail')
    await g.sendProMagicLink('mike@mikesroofing.com', 'https://crazyseal.com/pro/auth/verify/?token=0123456789abcdef')
    await g.sendProSignupLink('mike@mikesroofing.com', 'https://crazyseal.com/pro/reset/?token=0123456789abcdef&welcome=1')
    await g.sendProPasswordReset('mike@mikesroofing.com', 'https://crazyseal.com/pro/reset/?token=0123456789abcdef')
    await g.sendStaffPasswordLink('sam@crazyseal.com', 'Sam Staff', 'https://crazyseal.com/portal/set-password/?token=0123456789abcdef', 60)
    await g.sendStaffPasswordLink('sam@crazyseal.com', null, 'https://crazyseal.com/portal/set-password/?token=0123456789abcdef', 30)
    return { emails: await settle() }
  })
  await scenario('warranty confirmations, called directly', async () => {
    world()
    const w = await import('@/lib/email/warranty')
    const data = { name: 'Ruth Carter', email: 'ruth@example.com', phone: '555-0144', customer_details: 'Carter Camping LLC', order_number: '9001', project_type: 'RV Roof', rv_length: '32', install_type: 'contractor', installer_name: 'Chase Stiver', installer_phone: '205-555-0101', installer_email: 'chase@roadsiderv.com', before_photo_urls: [PHOTO(1)], after_photo_urls: [PHOTO(2)], rating: 5, experience_notes: 'Great product', contractor_notes: 'Two coats', certificate_url: 'https://crazyseal.com/print/warranty-certificate/11111111-1111-4111-8111-111111111111?t=0123456789abcdef0123456789abcdef' }
    return { customer: w.customerConfirmationHtml(data), installer: w.installerConfirmationHtml(data) }
  })
  await scenario('quote emails', async () => {
    world({ sales_reps: [{ id: 'rep-1', staff_email: 'riley@crazyseal.com', is_active: true }], quotes: [], quote_events: [] })
    const e = await import('@/lib/quotes/emails')
    const q = {
      id: '22222222-2222-4222-8222-222222222222', number: 'Q-1001', token: 'a'.repeat(32), audience: 'public', source: 'builder', status: 'open', revision: 1, contractor_id: null, rep_id: 'rep-1',
      name: 'Quinn Builder', company: 'Quinn Storage', email: 'quinn@example.com', phone: '813-555-0123', zip: '33601',
      inputs: { application: 'commercial', installMethod: 'over-existing', color: 'White', sqft: 2400, rvLengthFt: null, seamsFt: 120, roofType: null },
      lines: [{ variant_id: 'v1', product_title: 'Crazy Seal', variant_title: '5 Gallon', quantity: 4, unit_price: 350.1, line_total: 1400.4 }, { variant_id: 'v2', product_title: 'Crazy Patch', variant_title: '1 Gallon', quantity: 1, unit_price: 99, line_total: 99 }],
      subtotal_full: 1655, discount_pct: 10, discount_total: 155.6, tier_name: null, total: 1499.4, shipping: 'free', shipping_total: 0, missing: [], handoff: 'freight', price_override: null,
      ship_to: { name: 'Quinn Builder', company: 'Quinn Storage', street: '1 Main St', street2: null, city: 'Tampa', state: 'FL', zip: '33601' },
      shopify_draft_order_id: null, invoice_url: null, draft_revision: null, expires_at: '2026-12-10T20:15:00Z', priced_at: '2026-12-07T20:15:00Z', created_at: '2026-12-07T20:15:00Z', notes: 'Call before delivery',
    }
    await e.emailQuoteToBuyer(q)
    await e.emailQuoteToBuyer({ ...q, status: 'checkout', invoice_url: 'https://buy.crazyseal.com/invoice/1' }, 'Here is the quote we talked about.')
    await e.emailStaff(q, 'New quote from the builder')
    await e.emailStaff({ ...q, handoff: 'no_access' }, 'Checkout failed: send this buyer an invoice', 'Shopify said: no response. Create the checkout from the admin, or invoice them in Shopify.')
    await e.emailReminder(q)
    await e.emailReoffer(q, 72)
    return { emails: await settle() }
  })

  // ── Added in the final check: the portal's warranty forms, the team invite, and the site chat's
  // and support desk's emails. Everything else above is as before. ──
  const US = '11111111-1111-4111-8111-111111111111'
  const portalTables = () => ({
    pro_users: [{ id: 'pro-owner', email: 'chase@roadsiderv.com', display_name: 'Chase Stiver', shopify_customer_id: null }],
    pro_sessions: [],
    pro_magic_links: [],
    contractors: [{ id: US, slug: 'roadside-rv-repair', name: 'Roadside RV Repair', company: 'Roadside RV Repair', company_name: 'Roadside RV Repair', email: 'office@roadsiderv.com', phone: '205-555-0101', status: 'active', is_listed: true }],
    contractor_members: [{ pro_user_id: 'pro-owner', contractor_id: US, role: 'owner', status: 'active' }],
    contractor_projects: [],
    contractor_project_orders: [],
    contractor_activity: [],
    media_assets: [],
    quotes: [],
  })
  await scenario('portal: warranty registration and claim (before the review, 060)', async () => {
    delete world(portalTables()).functions.warranty_review_on
    const { createSession } = await import('@/lib/pro/auth')
    globalThis.__cs.cookies.set('cs_pro_session', await createSession('pro-owner'))
    const { POST: register } = await import('@/app/api/portal/warranty/register/route')
    const { POST: claim } = await import('@/app/api/portal/warranty/claim/route')
    const r = await post(register, '/api/portal/warranty/register/', { name: 'Lee Owner', email: 'lee.owner@example.com', phone: '555-0100', order_number: '4412', project_type: 'RV Roof', rv_length: '30', before_photo_urls: [PHOTO(1)], after_photo_urls: [PHOTO(2)], rating: 5, experience_notes: 'Went on easily', contractor_notes: 'Two coats', warranty_consent: true })
    const c = await post(claim, '/api/portal/warranty/claim/', { name: 'Lee Owner', email: 'lee.owner@example.com', phone: '555-0100', order_number: '4412', failure_description: 'A seam lifted at the front cap', photo_urls: [PHOTO(3)] })
    return { status: `${r.status}/${c.status}`, emails: await settle() }
  })
  await scenario('contractor team invite', async () => {
    world(portalTables())
    const { inviteMember } = await import('@/lib/contractor/invite')
    const r = await inviteMember({ contractorId: US, email: 'nia.member@example.com', name: 'Nia Member', role: 'sales_rep', invitedBy: 'pro-owner', inviterName: 'Chase Stiver', origin: 'https://crazyseal.com' })
    return { status: r.ok ? 200 : `400 ${r.error}`, emails: await settle() }
  })
  await scenario('assistant: talk to a person', async () => {
    const db = world({ ai_conversations: [], ai_messages: [], support_tickets: [], support_messages: [], staff: [{ id: 's1', name: 'Sam Staff', email: 'sam@crazyseal.com', role: 'admin', is_active: true }], admin_role_permissions: [] })
    // The ticket number the database would give it.
    db.hooks.before.push(({ table, op, query }) => {
      if (table === 'support_tickets' && op === 'insert') query.payload = query.payload.map((r) => ({ number: 1043, status: 'open', ...r }))
    })
    const { POST } = await import('@/app/api/assistant/handoff/route')
    const res = await post(POST, '/api/assistant/handoff/', { name: 'Dana Lopez', email: 'dana.lopez@example.com', phone: '813-555-0199', message: 'Which sealant for a rubber roof', turnstileToken: 'ok', pageUrl: 'https://crazyseal.com/products/' })
    return { status: res.status, emails: await settle() }
  })
  await scenario('support: replies and resolution', async () => {
    const ticket = { id: '55555555-5555-4555-8555-555555555555', number: 1042, kind: 'dealer_support', status: 'open', subject: 'Order question', body: 'Where is my order', pro_user_id: 'pro-owner', contact_name: null, contact_email: null, assignee_email: 'sam@crazyseal.com', conversation_id: null }
    world({ ...portalTables(), support_tickets: [{ ...ticket }], support_messages: [], staff: [{ id: 's1', name: 'Sam Staff', email: 'sam@crazyseal.com', role: 'admin', is_active: true }], admin_role_permissions: [] })
    const t = await import('@/lib/support/tickets')
    await t.addTicketReply(ticket, { authorType: 'staff', name: 'Sam Staff', email: 'sam@crazyseal.com', body: 'It shipped today.' })
    await t.addTicketReply({ ...ticket, contact_email: 'dana.lopez@example.com', pro_user_id: null }, { authorType: 'staff', name: 'Sam Staff', email: 'sam@crazyseal.com', body: 'We can help with that.' })
    await t.addTicketReply(ticket, { authorType: 'pro', name: 'Chase Stiver', email: 'chase@roadsiderv.com', body: 'Thank you.' })
    await t.notifyResolved(ticket, 'Shipped with tracking.')
    return { emails: await settle() }
  })

  // ── Added in Wave 1 (2026-12-08): the sales rep's phone-call flow. The quote a rep sends, with its
  // price lock and pay link; the same without a pay link (payment terms, and one staff must finish);
  // and the order confirmation once it's paid, with tracking and the warranty link. Since
  // 2026-12-14 the confirmation's tracking button is our own order page, with Shopify's order
  // status page as a second link under it. ──
  await scenario('quote sent by a sales rep, and its order confirmation', async () => {
    world({ sales_reps: [{ id: 'rep-1', name: 'Amber', staff_email: 'amber@crazyseal.com', is_active: true }], quotes: [], quote_events: [] })
    const e = await import('@/lib/quotes/emails')
    const { sendEmail } = await import('@/lib/email/gmail')
    const q = {
      id: '22222222-2222-4222-8222-222222222222', number: 'Q-1001', token: 'a'.repeat(32), audience: 'public', source: 'admin', status: 'checkout', revision: 1, contractor_id: null, rep_id: 'rep-1',
      name: 'Quinn Builder', company: 'Quinn Storage', email: 'quinn@example.com', phone: '813-555-0123', zip: '33601',
      inputs: { application: 'commercial', installMethod: 'over-existing', color: 'White', sqft: 2400, rvLengthFt: null, seamsFt: 120, roofType: null },
      lines: [{ variant_id: 'v1', product_title: 'Crazy Seal', variant_title: '5 Gallon', quantity: 4, unit_price: 350.1, line_total: 1400.4 }, { variant_id: 'v2', product_title: 'Crazy Patch', variant_title: '1 Gallon', quantity: 1, unit_price: 99, line_total: 99 }],
      subtotal_full: 1655, discount_pct: 10, discount_total: 155.6, tier_name: null, total: 1499.4, shipping: 'free', shipping_total: 0, missing: [], handoff: null, price_override: null,
      ship_to: { name: 'Quinn Builder', company: 'Quinn Storage', street: '1 Main St', street2: null, city: 'Tampa', state: 'FL', zip: '33601' },
      shopify_draft_order_id: 'gid://shopify/DraftOrder/1', invoice_url: 'https://render.myshopify.com/invoices/1', draft_revision: 1, expires_at: '2026-12-10T20:15:00Z', priced_at: '2026-12-07T20:15:00Z', created_at: '2026-12-07T20:15:00Z', notes: null,
    }
    const rep = await e.quoteRep('rep-1')
    await e.emailQuoteSent(q, { payUrl: q.invoice_url, how: 'pay', repName: rep.name, replyTo: rep.email })
    await e.emailQuoteSent({ ...q, status: 'open', invoice_url: null, shopify_draft_order_id: null, audience: 'contractor', handoff: 'terms' }, { payUrl: null, how: 'terms', repName: rep.name, replyTo: rep.email })
    await e.emailQuoteSent({ ...q, status: 'open', invoice_url: null, shopify_draft_order_id: null, rep_id: null }, { payUrl: null, how: 'rep' })
    const { orderPageUrl } = await import('@/lib/orders/links')
    await sendEmail(e.quoteOrderConfirmationEmail({ ...q, status: 'ordered' }, { name: '#1042', trackUrl: orderPageUrl('gid://shopify/Order/1042'), shopifyUrl: 'https://render.myshopify.com/orders/status/1042' }, { replyTo: rep.email }))
    await sendEmail(e.quoteOrderConfirmationEmail({ ...q, status: 'ordered' }, { name: '#1043', trackUrl: null }))
    return { emails: await settle() }
  })

  // ── Added with the warranty review (2026-12-08 meeting, migration 060): "we received it, our team
  // is reviewing it" on submission, the certificate on approval, and "we need a little more". ──
  const RUTH_FORM = { name: 'Ruth Carter', email: 'ruth@example.com', phone: '555-0144', customer_details: 'Carter Camping LLC', order_number: '9001', project_type: 'RV Roof', rv_length: '32', install_type: 'contractor', installer_name: 'Chase Stiver', installer_phone: '205-555-0101', installer_email: 'chase@roadsiderv.com', before_photo_urls: [PHOTO(1)], after_photo_urls: [PHOTO(2)], rating: 5, experience_notes: 'Great product and easy to apply', contractor_notes: 'Two coats', warranty_consent: true, photo_display_consent: true, turnstile_token: 'ok' }
  const reviewer = async () => {
    const { startAdminSession } = await import('@/lib/portal/admin/auth')
    await startAdminSession({ email: 'amber@crazyseal.com', name: 'Amber Zep', role: 'developer', via: 'env' })
    const { clearAdminCache } = await import('@/lib/portal/admin/cache')
    clearAdminCache()
    return import('@/lib/portal/admin/warranty-actions')
  }
  const reviewTables = { warranty_review_events: [], admin_access_log: [], admin_role_permissions: [], staff: [] }
  await scenario('warranty review: registered on the website, then approved', async () => {
    const db = world(reviewTables)
    const { POST } = await import('@/app/api/warranty/register/route')
    const res = await post(POST, '/api/warranty/register/', RUTH_FORM)
    const actions = await reviewer()
    const r = await actions.approveRegistration(db.tables.warranty_registrations[0].id)
    return { status: `${res.status}/${r.ok ? 'approved' : r.error}`, emails: await settle() }
  })
  await scenario('warranty review: self installed, asked for more, the customer adds photos, approved', async () => {
    const db = world(reviewTables)
    const { POST } = await import('@/app/api/warranty/register/route')
    const res = await post(POST, '/api/warranty/register/', { name: 'Hank Hill', email: 'hank@example.com', phone: '555-0122', order_number: '#7002', project_type: 'Other', square_footage: '1200', install_type: 'diy', before_photo_urls: [PHOTO(1)], after_photo_urls: [PHOTO(2)], rating: 4, experience_notes: 'Went on fine', warranty_consent: true, photo_display_consent: false, turnstile_token: 'ok' })
    const id = db.tables.warranty_registrations[0].id
    const actions = await reviewer()
    const asked = await actions.requestMoreInfo(id, { items: ['before_photos', 'close_ups'], note: 'The before photo is too dark to see the roof. Please send a few in daylight, from a ladder if you can.' })
    // The request goes out right after it's made (its own send), before anyone approves: an approval
    // takes back a request for more that hasn't gone yet.
    await settle()
    const { POST: more } = await import('@/app/api/warranty/more-info/route')
    const { moreInfoToken } = await import('@/lib/warranty/certificate')
    const added = await post(more, '/api/warranty/more-info/', { id, t: moreInfoToken(id), before_photo_urls: [PHOTO(4)], more_photo_urls: [PHOTO(5)], details: 'New photos from the ladder' })
    const approved = await actions.approveRegistration(id)
    return { status: `${res.status}/${asked.ok ? 'asked' : asked.error}/${added.status}/${approved.ok ? 'approved' : approved.error}`, emails: await settle() }
  })
  await scenario('warranty review: contractor portal registration, asked for more, approved', async () => {
    const db = world({ ...portalTables(), ...reviewTables })
    const { createSession } = await import('@/lib/pro/auth')
    globalThis.__cs.cookies.set('cs_pro_session', await createSession('pro-owner'))
    const { POST: register } = await import('@/app/api/portal/warranty/register/route')
    const res = await post(register, '/api/portal/warranty/register/', { name: 'Lee Owner', email: 'lee.owner@example.com', phone: '555-0100', order_number: '4412', project_type: 'RV Roof', rv_length: '30', before_photo_urls: [PHOTO(1)], after_photo_urls: [PHOTO(2)], rating: 5, experience_notes: 'Went on easily', contractor_notes: 'Two coats', warranty_consent: true })
    const id = db.tables.warranty_registrations[0].id
    const actions = await reviewer()
    const asked = await actions.requestMoreInfo(id, { items: ['after_photos', 'order_number'], note: null })
    await settle()
    const approved = await actions.approveRegistration(id)
    return { status: `${res.status}/${asked.ok ? 'asked' : asked.error}/${approved.ok ? 'approved' : approved.error}`, emails: await settle() }
  })

  await scenario('warranty review: marked Doesn’t qualify (nobody is emailed; the sales rep tells the customer)', async () => {
    const db = world(reviewTables)
    const { POST } = await import('@/app/api/warranty/register/route')
    const res = await post(POST, '/api/warranty/register/', RUTH_FORM)
    await settle()
    globalThis.__cs.mail.length = 0
    const actions = await reviewer()
    const r = await actions.markNotApproved(db.tables.warranty_registrations[0].id, 'A patch on one seam, not a full coating.')
    return { status: `${res.status}/${r.ok ? 'not approved' : r.error}`, emails: await settle() }
  })

  await scenario('warranty review: certificate asked for while it is still being reviewed', async () => {
    const db = world(reviewTables)
    const { POST } = await import('@/app/api/warranty/register/route')
    await post(POST, '/api/warranty/register/', RUTH_FORM)
    const actions = await reviewer()
    await actions.requestMoreInfo(db.tables.warranty_registrations[0].id, { items: ['after_photos'], note: null })
    await settle()
    globalThis.__cs.mail.length = 0
    const { sendCertificateLinks } = await import('@/lib/warranty/certificate-request')
    const n = await sendCertificateLinks({ email: 'ruth@example.com' })
    return { status: `${n} under review`, emails: await settle() }
  })

  Object.assign(console, quiet)
  return out
}
