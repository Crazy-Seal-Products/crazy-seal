// Emails built from what visitors typed: every value is escaped, links only point at our own files,
// and a recipient is always exactly one address. (Blocker 4 and finding N3 of the 2026-12 review.)
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, mail } from '../helpers.mjs'

const { leadAutoReplyEmail, leadNotificationEmail, warrantyNotificationEmail, warrantyAutoReplyEmail, sendEmail, UndeliverableEmailError } = await import('@/lib/email/gmail')
const { customerConfirmationHtml, installerConfirmationEmail } = await import('@/lib/email/warranty')
const { escapeHtml, ownUrl, isSingleEmailAddress } = await import('@/lib/email/html')

const EVIL = '<img src=x onerror=alert(1)><a href="https://evil.example">Pay your invoice</a>'

test('the lead auto-reply shows typed HTML as text, never as markup', () => {
  const { html, to } = leadAutoReplyEmail({ name: `${EVIL} Smith`, email: 'dana@example.com', message: EVIL, city: '<b>Tampa</b>', business_name: '"><script>x</script>' })
  assert.equal(to, 'dana@example.com')
  assert.ok(!html.includes('<img src=x'), 'no injected tag in the greeting or the table')
  assert.ok(!html.includes('<a href="https://evil.example"'), 'no injected link')
  assert.ok(!html.includes('<script>'), 'no script tag')
  assert.ok(!html.includes('<b>Tampa</b>'))
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'), 'the text is still there, escaped')
})

test('the staff lead email escapes values and only links photos on our own media host', () => {
  const { html } = leadNotificationEmail({
    name: 'Dana', email: 'dana@example.com', message: EVIL, source_page: '"><svg onload=1>',
    photo_urls: ['https://media.crazyseal.com/user-uploads/lead-photos/a.jpg', 'https://evil.example/x.jpg', 'javascript:alert(1)', 'https://media.crazyseal.com/x"onmouseover="1'],
  })
  assert.ok(!html.includes('<svg'))
  assert.ok(html.includes('href="https://media.crazyseal.com/user-uploads/lead-photos/a.jpg"'))
  assert.ok(!html.includes('evil.example/x.jpg'))
  assert.ok(!html.includes('javascript:'))
  assert.ok(!html.includes('"onmouseover="'), 'a quote in a URL cannot close the attribute')
})

test('warranty emails escape the name, every field and the certificate link', () => {
  const staff = warrantyNotificationEmail({ kind: 'claim', name: EVIL, email: 'dana@example.com', fields: { 'Issue Description': EVIL, '<i>Label</i>': 'x' } })
  assert.ok(!staff.html.includes('<img src=x'))
  assert.ok(!staff.html.includes('<i>Label</i>'), 'labels are escaped too')
  const reply = warrantyAutoReplyEmail({ kind: 'registration', name: `${EVIL} Smith`, email: 'dana@example.com', fields: {}, certificate_url: 'https://crazyseal.com/print/x?t=1"><script>1</script>' })
  assert.ok(!reply.html.includes('<img src=x'))
  assert.ok(!reply.html.includes('<script>'))
  const branded = customerConfirmationHtml({ name: EVIL, email: 'dana@example.com', order_number: EVIL, certificate_url: 'https://crazyseal.com/print/warranty-certificate/x?t=1', photo_urls: ['https://evil.example/pixel.gif', 'https://media.crazyseal.com/user-uploads/warranty/b.jpg'] })
  assert.ok(!branded.includes('<img src=x'))
  assert.ok(!branded.includes('evil.example/pixel.gif'), 'no outside image is loaded in the customer email')
  assert.ok(branded.includes('media.crazyseal.com/user-uploads/warranty/b.jpg'))
})

test('the installer copy only goes to a single, different address', () => {
  const base = { name: 'Dana', email: 'dana@example.com', certificate_url: 'https://crazyseal.com/c' }
  assert.equal(installerConfirmationEmail({ ...base, installer_email: 'a@x.com, b@y.com' }), null)
  assert.equal(installerConfirmationEmail({ ...base, installer_email: 'DANA@example.com' }), null, 'not a second copy to the customer')
  assert.equal(installerConfirmationEmail({ ...base, installer_email: ' chase@roofs.com ' }).to, 'chase@roofs.com')
})

test('sendEmail refuses anything that is not exactly one address per recipient', async () => {
  setup()
  for (const to of ['a@x.com, b@y.com', 'a@x.com;b@y.com', 'a@x.com\nBcc: b@y.com', 'A <a@x.com>', 'not-an-email', '']) {
    await assert.rejects(sendEmail({ to, subject: 's', html: 'h' }), UndeliverableEmailError, `refused: ${JSON.stringify(to)}`)
  }
  assert.equal(mail().length, 0)
  await sendEmail({ to: 'dana@example.com', subject: 'Line one\r\nBcc: x@y.com', html: 'h', replyTo: 'a@x.com, b@y.com' })
  assert.equal(mail().length, 1)
  assert.equal(mail()[0].to, 'dana@example.com')
  assert.ok(!/[\r\n]/.test(mail()[0].subject), 'no line break in the subject')
  assert.equal(mail()[0].replyTo, undefined, 'a Reply-To that is a list is dropped')
})

test('sendEmail refuses a demo address: ".invalid" never takes mail (View as demos, src/lib/contractor/demo.ts)', async () => {
  setup()
  for (const to of ['3f2a9c01de.0badf00d@demo.crazyseal.invalid', 'anyone@somewhere.INVALID', ['dana@example.com', 'x@demo.crazyseal.invalid']]) {
    await assert.rejects(sendEmail({ to, subject: 's', html: 'h' }), UndeliverableEmailError, `refused: ${JSON.stringify(to)}`)
  }
  assert.equal(mail().length, 0, 'not even to the real address beside it')
})

test('helpers', () => {
  assert.equal(escapeHtml(`<a href="x">Tom & 'Jerry'</a>`), '&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/a&gt;')
  assert.equal(ownUrl('https://media.crazyseal.com/a.jpg'), 'https://media.crazyseal.com/a.jpg')
  assert.equal(ownUrl('http://media.crazyseal.com/a.jpg'), null, 'https only')
  assert.equal(ownUrl('https://media.crazyseal.com.evil.example/a.jpg'), null)
  assert.equal(ownUrl('https://user:pw@media.crazyseal.com/a.jpg'), null)
  assert.equal(ownUrl(['https://media.crazyseal.com/a.jpg']), null)
  assert.ok(isSingleEmailAddress('dana.lopez+roof@example.co.uk'))
  assert.ok(!isSingleEmailAddress('dana@example'))
  assert.ok(!isSingleEmailAddress('dana@example.com,eve@example.com'))
})
