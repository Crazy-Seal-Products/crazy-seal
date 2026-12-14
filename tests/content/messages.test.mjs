// Content parity with main (final check): the messages a visitor or customer can see from the form,
// upload, quote and sign-in routes are main's own. A refusal main didn't have reuses the message
// main gives on that route. (The certificate request page and its email are the exception Eric
// chose for the old /pdf/ links; their wording is listed for the client in fixes/crazy-seal.md.)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const repo = path.resolve(import.meta.dirname, '../..')
const read = (f) => readFileSync(path.join(repo, f), 'utf8')

// What each route says on main (`git show origin/main:<file>`), as of bb8101e.
const MAIN = {
  'src/app/api/leads/route.ts': ['Failed to save lead.', 'Internal server error.', 'Name and email are required.', 'Verification failed. Please try again.', 'Verification required.'],
  'src/app/api/warranty/register/route.ts': ['Before and after photos are required.', 'Failed to save registration.', 'Internal server error.', 'Name, email, and order number are required.', 'Verification failed. Please try again.', 'Warranty consent is required.'],
  'src/app/api/warranty/claim/route.ts': ['Failed to save claim.', 'Internal server error.', 'Name, email, and a description of the issue are required.', 'Verification failed. Please try again.'],
  'src/app/api/warranty/transfer/route.ts': ['Failed to save transfer request.', 'Internal server error.', 'Name, email, order number, and original owner email are required.', 'Verification failed. Please try again.'],
  'src/app/api/contractors/quote/route.ts': ['Bad request.', 'Please complete the verification check.', 'Something went wrong. Please call or email them instead.', 'This contractor isn’t taking requests here right now.', 'Verification failed. Please try again.'],
  'src/app/api/upload/presign/route.ts': ['Failed to generate upload URL', 'Only image uploads are allowed', 'fileName is required'],
  'src/app/api/portal/warranty/register/route.ts': ['Add the order number for this job’s Crazy Seal.', 'Add the owner’s name and a valid email.', 'Before and after photos are required.', 'Could not save the registration. Try again.', 'Forbidden', 'Something went wrong. Try again.', 'That order number isn’t one of your company’s orders.', 'That project isn’t one of yours. Refresh the page.', 'Warranty consent is required.'],
  'src/app/api/portal/warranty/claim/route.ts': ['Add the owner’s name and a valid email.', 'Could not save the claim. Try again.', 'Describe the problem.', 'Forbidden', 'Something went wrong. Try again.', 'That project isn’t one of yours. Refresh the page.'],
  'src/app/api/store/checkout/route.ts': ['Checkout failed', 'Invalid line items', 'Invalid request body'],
  'src/app/api/quotes/[token]/specialist/route.ts': ['Quote not found.', 'Too many tries. Wait a few minutes.'],
  'src/app/api/quotes/[token]/refresh/route.ts': ['Couldn’t refresh prices. Try again.', 'Quote not found.', 'Too many tries. Wait a few minutes.'],
  'src/app/api/quotes/[token]/info/route.ts': ['Bad request.', 'Check the phone number.', 'Couldn’t save that. Try again.', 'Quote not found.', 'The ZIP needs 5 digits.', 'Too many tries. Wait a few minutes.'],
  'src/app/api/pro/auth/login/route.ts': ['Could not sign in. Try again.', 'Email or password is wrong.', 'Enter your email and password.', 'Please complete the verification and try again.', 'Pro Hub tables are not in the database yet. Run supabase/migrations/013_pro_hub.sql.', 'This account does not have a password yet. Use Forgot password to set one, or email yourself a sign-in link.'],
}

/** The messages a route answers with: every `error: '…'` (an `error:` naming a constant or a template is reported as such). */
function messages(source) {
  const found = []
  for (const m of source.matchAll(/\berror:\s*(?:(['"])((?:\\.|(?!\1).)*)\1|(`[^`]*`|[A-Za-z_][A-Za-z0-9_.]*(?:\([^)]*\))?))/g)) {
    if (m[2] !== undefined) found.push(m[2].replace(/\\'/g, "'"))
    // Names whose text is main's own on that route (quote.error from cleanQuote, the portal's
    // access answer, ALREADY, WRONG, a QuoteError's message), and CROSS_ORIGIN: the answer to a
    // request from another site, which a visitor on crazyseal.com never gets. And `demo`: the refusal
    // only staff ever see, working in a View as demo company (src/lib/contractor/demo.ts).
    else if (!/^(quote\.error|g\.error|ALREADY|WRONG|err\.message|CROSS_ORIGIN|user|problem|demo)$/.test(m[3])) found.push(`<not a fixed message: ${m[3].slice(0, 60)}>`)
  }
  return [...new Set(found)]
}

test('the form, upload, quote and sign-in routes answer only with main\'s messages', () => {
  const extra = {}
  for (const [file, allowed] of Object.entries(MAIN)) {
    const added = messages(read(file)).filter((m) => !allowed.includes(m))
    if (added.length) extra[file] = added
  }
  assert.deepEqual(extra, {})
})

test('the photo box and uploads use main\'s messages too', async () => {
  const { photoProblem, photoCountProblem } = await import('@/lib/storage/photo-types')
  const { PHOTOS_FAILED, UploadVerificationError } = await import('@/lib/storage/photo-upload-client')
  const { TURNSTILE_RETRY_MESSAGE } = await import('@/lib/forms/messages')
  assert.equal(photoProblem('setup.exe', 'application/octet-stream', 1000), 'Only image uploads are allowed', 'main\'s upload message for a file that isn\'t a photo')
  assert.equal(photoProblem('big.jpg', 'image/jpeg', 40 * 1024 * 1024), 'Failed to generate upload URL', 'main\'s upload message for one it can\'t take')
  assert.equal(photoProblem('empty.jpg', 'image/jpeg', 0), 'Failed to generate upload URL')
  assert.equal(photoCountProblem(30, 1), 'Failed to generate upload URL')
  assert.equal(PHOTOS_FAILED, 'Something went wrong.', 'the forms\' own message on main')
  assert.equal(new UploadVerificationError().message, TURNSTILE_RETRY_MESSAGE, 'main\'s verification message')
  assert.equal(TURNSTILE_RETRY_MESSAGE, 'Tick "Verify you are human" above, then tap submit again. If you don\'t see it, check your signal and try again.', 'as on main')
  assert.ok(read('src/components/forms/FormTurnstile.tsx').includes("export { TURNSTILE_RETRY_MESSAGE } from '@/lib/forms/messages'"), 'still exported where main had it')
  const check = read('src/components/forms/UploadHumanCheck.tsx')
  assert.ok(check.includes('Please complete the verification check below.'), 'main\'s words above the human check (from the contractor quote form)')
  assert.ok(!/not a robot/.test(check + read('src/lib/storage/photo-upload-client.ts') + read('src/app/api/upload/presign/route.ts')))
})

test('sign-in waits use main\'s words: the staff lockout message, and the Pro sign-in\'s own', async () => {
  const guard = read('src/lib/security/sign-in-guard.ts')
  assert.ok(!/Too many wrong passwords/.test(guard + read('src/lib/portal/actions.ts') + read('src/app/api/pro/auth/login/route.ts')))
  assert.ok(read('src/lib/portal/actions.ts').includes('Too many attempts. Try again in 15 minutes.'), 'main\'s staff lockout message')
})
