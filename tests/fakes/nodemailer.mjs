// nodemailer in tests: createTransport().sendMail records the message on globalThis.__cs.mail, or
// fails the way Gmail does when it is unreachable while globalThis.__cs.mailFails is set (true, or
// a function of the message for failing only some; it may return a promise, for a send that hangs).
const transport = {
  async sendMail(message) {
    const cs = globalThis.__cs
    cs.mailAttempts = (cs.mailAttempts ?? 0) + 1
    const fails = typeof cs.mailFails === 'function' ? await cs.mailFails(message) : cs.mailFails
    if (fails) throw Object.assign(new Error('fake: Gmail is unreachable'), { code: typeof fails === 'string' ? fails : 'EAUTH' })
    cs.mail.push(message)
    return { messageId: `<fake-${cs.mail.length}@test>` }
  },
  async verify() {
    if (globalThis.__cs.mailFails) throw Object.assign(new Error('fake: Gmail refused the sign-in'), { code: 'EAUTH' })
    return true
  },
  close() {},
}
export function createTransport() {
  return transport
}
const nodemailer = { createTransport }
export default nodemailer
