// A registration's job type is worked out, so nobody picks it in the review (2026-12-13): the type
// already on the record (old Zoho data) wins; otherwise the form's project type decides.
import test from 'node:test'
import assert from 'node:assert/strict'

const { jobTypeOf } = await import('@/lib/warranty/classification')

test('RV roof on the form is RV', () => {
  assert.equal(jobTypeOf({ customer_details: 'Project type: RV Roof' }), 'RV')
  assert.equal(jobTypeOf({ customer_details: 'Sunny Acres RV Park\nProject type: RV Roof' }), 'RV')
})

test('any other roof is Commercial with a business name, Non-RV without one', () => {
  assert.equal(jobTypeOf({ customer_details: 'Acme Storage LLC\nProject type: Other\nSquare footage: 4000' }), 'Commercial')
  assert.equal(jobTypeOf({ customer_details: 'Project type: Other\nSquare footage: 1200' }), 'Non-RV')
})

test('a type already on the record wins; nothing to go on is null', () => {
  assert.equal(jobTypeOf({ image_type: 'Residential', customer_details: 'Project type: Other' }), 'Residential')
  assert.equal(jobTypeOf({ image_type: '-None-', customer_details: 'Project type: RV Roof' }), 'RV')
  assert.equal(jobTypeOf({ customer_details: 'Bob’s Roofing' }), null)
  assert.equal(jobTypeOf({}), null)
})
