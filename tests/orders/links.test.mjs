// The customer's order page link (/order-status/<id>/?t=<signature>): it opens only the order it was
// made for, can't be made by counting up ids, and a certificate's signature can't stand in for it.
import test from 'node:test'
import assert from 'node:assert/strict'

process.env.NEXT_PUBLIC_SITE_URL = 'https://crazyseal.com'
process.env.PDF_SECRET = 'test-pdf-secret'
delete process.env.ORDER_PAGE_SECRET
delete process.env.ORDER_PAGE_SECRET_PREVIOUS

const { orderPageId, orderPagePath, orderPageToken, orderPageUrl, verifyOrderPageToken } = await import('@/lib/orders/links')
const { certificateToken } = await import('@/lib/warranty/certificate')

const tokenOf = (url) => new URL(url).searchParams.get('t')

test('the link is the order page on the site, from the order gid or its number alike', () => {
  const url = orderPageUrl('gid://shopify/Order/7186116673606')
  assert.match(url, /^https:\/\/crazyseal\.com\/order-status\/7186116673606\/\?t=[A-Za-z0-9_-]{32}$/)
  assert.equal(orderPageUrl('7186116673606'), url)
  assert.equal(orderPagePath('7186116673606'), url.replace('https://crazyseal.com', ''))
  assert.ok(verifyOrderPageToken('7186116673606', tokenOf(url)))
  assert.ok(verifyOrderPageToken('gid://shopify/Order/7186116673606', tokenOf(url)))
})

test('a signature opens only its own order', () => {
  const t = orderPageToken('7186116673606')
  assert.equal(verifyOrderPageToken('7186116673607', t), false, 'the next order up')
  assert.equal(verifyOrderPageToken('7186116673606', t.slice(0, -1) + (t.endsWith('A') ? 'B' : 'A')), false, 'one character changed')
  assert.equal(verifyOrderPageToken('7186116673606', ''), false)
  assert.equal(verifyOrderPageToken('7186116673606', null), false)
  assert.equal(verifyOrderPageToken('7186116673606', t.slice(0, 16)), false, 'cut short')
  assert.equal(verifyOrderPageToken('7186116673606', [t]), false, 'not a string')
})

test('a warranty certificate signature, made with the same secret, does not open an order page', () => {
  const id = '7186116673606'
  assert.equal(verifyOrderPageToken(id, certificateToken(id)), false)
})

test('only order ids make links', () => {
  for (const bad of ['', 'abc', '12a', 'gid://shopify/Customer/123', '../123', '1'.repeat(21), null, undefined]) {
    assert.equal(orderPageId(bad), null, String(bad))
    assert.equal(orderPageUrl(bad ?? ''), null, String(bad))
  }
})

test('no signing secret: no link at all, and nothing verifies', () => {
  const saved = { pdf: process.env.PDF_SECRET, supa: process.env.SUPABASE_SECRET_KEY }
  delete process.env.PDF_SECRET
  delete process.env.SUPABASE_SECRET_KEY
  try {
    assert.equal(orderPageUrl('7186116673606'), null)
    assert.equal(verifyOrderPageToken('7186116673606', 'x'.repeat(32)), false)
  } finally {
    process.env.PDF_SECRET = saved.pdf
    if (saved.supa) process.env.SUPABASE_SECRET_KEY = saved.supa
  }
})

test('changing ORDER_PAGE_SECRET keeps old links working while the old value is in ORDER_PAGE_SECRET_PREVIOUS', () => {
  const old = orderPageToken('7186116673606')
  process.env.ORDER_PAGE_SECRET = 'a-brand-new-order-page-secret'
  try {
    assert.notEqual(orderPageToken('7186116673606'), old, 'new links are signed with the new secret')
    assert.equal(verifyOrderPageToken('7186116673606', old), false, 'without the previous secret, old links stop')
    process.env.ORDER_PAGE_SECRET_PREVIOUS = 'test-pdf-secret'
    assert.equal(verifyOrderPageToken('7186116673606', old), true, 'with it, they still open')
    assert.equal(verifyOrderPageToken('7186116673606', orderPageToken('7186116673606')), true)
  } finally {
    delete process.env.ORDER_PAGE_SECRET
    delete process.env.ORDER_PAGE_SECRET_PREVIOUS
  }
})
