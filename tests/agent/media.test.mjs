// What "Record a video" offers on each browser, and in which format (src/components/curtis/media.ts).
// Each profile is what that browser reports: its user agent, which capture APIs exist, and what
// MediaRecorder.isTypeSupported answers. The real browsers were also driven where they could be
// reached (see the hand-back notes); these hold the decisions for all of them.
import test from 'node:test'
import assert from 'node:assert/strict'

const { recordOptions, platformOf, pickRecorderType, baseType, captureError, bitrateFor, policyAllows, captureBlocked, needsPolicyReload, needsPortalMicReload } = await import('@/components/curtis/media')

const supports = (...types) => (t) => types.includes(t)
const MP4 = 'video/mp4;codecs=avc1.42E01E,mp4a.40.2'

const PROFILES = {
  'macOS Chrome 140': { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', maxTouchPoints: 0, hasGetDisplayMedia: true, hasGetUserMedia: true, hasMediaRecorder: true, isTypeSupported: supports(MP4, 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'), secure: true },
  'macOS Chrome 120 (no MP4 recording yet)': { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36', maxTouchPoints: 0, hasGetDisplayMedia: true, hasGetUserMedia: true, hasMediaRecorder: true, isTypeSupported: supports('video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'), secure: true },
  'macOS Safari 18': { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15', maxTouchPoints: 0, hasGetDisplayMedia: true, hasGetUserMedia: true, hasMediaRecorder: true, isTypeSupported: supports(MP4, 'video/mp4'), secure: true },
  'macOS Firefox 133': { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0', maxTouchPoints: 0, hasGetDisplayMedia: true, hasGetUserMedia: true, hasMediaRecorder: true, isTypeSupported: supports('video/webm;codecs=vp8,opus', 'video/webm'), secure: true },
  'macOS Edge 140': { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0', maxTouchPoints: 0, hasGetDisplayMedia: true, hasGetUserMedia: true, hasMediaRecorder: true, isTypeSupported: supports(MP4, 'video/webm'), secure: true },
  'Windows Chrome 140': { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', maxTouchPoints: 0, hasGetDisplayMedia: true, hasGetUserMedia: true, hasMediaRecorder: true, isTypeSupported: supports(MP4, 'video/webm'), secure: true },
  'Windows Edge 140 (touch laptop)': { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0', maxTouchPoints: 10, hasGetDisplayMedia: true, hasGetUserMedia: true, hasMediaRecorder: true, isTypeSupported: supports(MP4, 'video/webm'), secure: true },
  'iPhone Safari 18': { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1', maxTouchPoints: 5, hasGetDisplayMedia: false, hasGetUserMedia: true, hasMediaRecorder: true, isTypeSupported: supports(MP4, 'video/mp4'), secure: true },
  'iPhone Chrome (WebKit)': { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.0.0 Mobile/15E148 Safari/604.1', maxTouchPoints: 5, hasGetDisplayMedia: false, hasGetUserMedia: true, hasMediaRecorder: true, isTypeSupported: supports('video/mp4'), secure: true },
  'iPad Safari 18 (asks for desktop sites)': { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15', maxTouchPoints: 5, hasGetDisplayMedia: true, hasGetUserMedia: true, hasMediaRecorder: true, isTypeSupported: supports(MP4, 'video/mp4'), secure: true },
  'Android Chrome 140': { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', maxTouchPoints: 5, hasGetDisplayMedia: true, hasGetUserMedia: true, hasMediaRecorder: true, isTypeSupported: supports(MP4, 'video/webm;codecs=vp9,opus', 'video/webm'), secure: true },
  'Android Samsung Internet': { userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36', maxTouchPoints: 5, hasGetDisplayMedia: false, hasGetUserMedia: true, hasMediaRecorder: true, isTypeSupported: supports('video/webm;codecs=vp8,opus', 'video/webm'), secure: true },
  'iPhone Safari 14.0 (no MediaRecorder)': { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 14_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.0 Mobile/15E148 Safari/604.1', maxTouchPoints: 5, hasGetDisplayMedia: false, hasGetUserMedia: true, hasMediaRecorder: false, isTypeSupported: () => false, secure: true },
}

const EXPECTED = {
  'macOS Chrome 140': { platform: 'desktop', screen: true, camera: true, mime: MP4 },
  'macOS Chrome 120 (no MP4 recording yet)': { platform: 'desktop', screen: true, camera: true, mime: 'video/webm;codecs=vp9,opus' },
  'macOS Safari 18': { platform: 'desktop', screen: true, camera: true, mime: MP4 },
  'macOS Firefox 133': { platform: 'desktop', screen: true, camera: true, mime: 'video/webm;codecs=vp8,opus' },
  'macOS Edge 140': { platform: 'desktop', screen: true, camera: true, mime: MP4 },
  'Windows Chrome 140': { platform: 'desktop', screen: true, camera: true, mime: MP4 },
  'Windows Edge 140 (touch laptop)': { platform: 'desktop', screen: true, camera: true, mime: MP4 },
  'iPhone Safari 18': { platform: 'ios', screen: false, camera: true, mime: MP4 },
  'iPhone Chrome (WebKit)': { platform: 'ios', screen: false, camera: true, mime: 'video/mp4' },
  'iPad Safari 18 (asks for desktop sites)': { platform: 'ios', screen: false, camera: true, mime: MP4 },
  'Android Chrome 140': { platform: 'android', screen: false, camera: true, mime: MP4 },
  'Android Samsung Internet': { platform: 'android', screen: false, camera: true, mime: 'video/webm;codecs=vp8,opus' },
  'iPhone Safari 14.0 (no MediaRecorder)': { platform: 'ios', screen: false, camera: false, mime: null },
}

for (const [name, env] of Object.entries(PROFILES)) {
  test(`${name}: what “Record a video” offers`, () => {
    const o = recordOptions(env)
    assert.deepEqual({ platform: o.platform, screen: o.screen, camera: o.camera, mime: o.mime }, EXPECTED[name])
    assert.equal(o.pickFile, true, 'choosing or taking a video is always there')
    assert.equal(o.why === null, o.screen || o.camera, 'a reason is given only when it can’t record in the page')
  })
}

test('a page that isn’t secure can’t record, and says so', () => {
  const o = recordOptions({ ...PROFILES['macOS Chrome 140'], secure: false })
  assert.deepEqual([o.screen, o.camera], [false, false])
  assert.match(o.why, /isn’t secure/)
})

test('a browser that throws when asked about formats records nothing in the page', () => {
  assert.equal(pickRecorderType(() => { throw new Error('nope') }), null)
})

test('platform: iPadOS’s desktop user agent is still an iPad', () => {
  assert.equal(platformOf({ userAgent: PROFILES['iPad Safari 18 (asks for desktop sites)'].userAgent, maxTouchPoints: 5 }), 'ios')
  assert.equal(platformOf({ userAgent: PROFILES['macOS Safari 18'].userAgent, maxTouchPoints: 0 }), 'desktop')
})

test('the type a recording uploads as, and its bitrate', () => {
  assert.equal(baseType('video/webm;codecs=vp9,opus'), 'video/webm')
  assert.equal(baseType('Video/MP4'), 'video/mp4')
  assert.ok(bitrateFor('screen') * 180 / 8 < 250 * 1024 * 1024, 'three minutes fit under the size limit')
})

test('the page’s own Permissions-Policy: read where the browser can say, unknown elsewhere', () => {
  const chromium = (allowed) => ({ featurePolicy: { features: () => ['camera', 'microphone', 'display-capture', 'geolocation'], allowsFeature: (f) => allowed.includes(f) } })
  assert.equal(policyAllows(chromium(['camera']), 'camera'), true)
  assert.equal(policyAllows(chromium([]), 'camera'), false, 'an admin page reached from sign-in keeps camera=()')
  assert.equal(policyAllows({ permissionsPolicy: { allowsFeature: () => true } }, 'display-capture'), true, 'the newer API name works too')
  assert.equal(policyAllows({ featurePolicy: { features: () => ['camera'], allowsFeature: () => false } }, 'display-capture'), null, 'a feature the browser doesn’t know is unknown, not blocked')
  assert.equal(policyAllows({}, 'camera'), null, 'Safari and Firefox can’t say')
  assert.equal(policyAllows({ featurePolicy: { allowsFeature: () => { throw new Error('x') } } }, 'camera'), null)
})

test('an admin page loaded as another page (signing in) reloads once; a page loaded as an admin page never does', () => {
  const chromium = (allowed) => ({ featurePolicy: { features: () => ['camera', 'microphone', 'display-capture'], allowsFeature: (f) => allowed.includes(f) } })
  assert.equal(captureBlocked(chromium(['display-capture'])), true, 'the sign-in page’s camera=() is still in force')
  assert.equal(captureBlocked(chromium(['camera', 'microphone', 'display-capture'])), false)
  assert.equal(captureBlocked({}), null, 'Safari and Firefox can’t say')

  assert.equal(needsPolicyReload('/portal/login/', true), true, 'Chrome after sign-in')
  assert.equal(needsPolicyReload('/portal/login/', null), true, 'Safari after sign-in: it can’t say, so reload to be safe')
  assert.equal(needsPolicyReload('/portal/login/', false), false, 'nothing to fix')
  assert.equal(needsPolicyReload('/portal/admin/orders/', true), false, 'loaded as an admin page: a reload wouldn’t change anything, so no loop')
  assert.equal(needsPolicyReload('/portal/admin/orders/', null), false)
  assert.equal(needsPolicyReload(null, true), false, 'no navigation entry: leave it')
})

test('the contractor portal reloads once when it was loaded as a page with the microphone off', () => {
  assert.equal(needsPortalMicReload('/pro/login/', '/portal/', true), true, 'Chrome, signed in on the Pro Hub page')
  assert.equal(needsPortalMicReload('/', '/portal/welcome/', null), true, 'Safari, from a public page: it can’t say, so reload to be safe')
  assert.equal(needsPortalMicReload('/pro/login/', '/portal/', false), false, 'nothing to fix')
  assert.equal(needsPortalMicReload('/portal/sign-in/', '/portal/', true), false, 'loaded as a portal page: a reload wouldn’t change anything, so no loop')
  assert.equal(needsPortalMicReload('/portal/admin/contractors/', '/portal/', null), false, 'View as from the admin: its pages allow the microphone too')
  assert.equal(needsPortalMicReload('/portal', '/portal/brand/', null), false)
  assert.equal(needsPortalMicReload('/pro/login/', '/pro/dashboard/', true), false, 'not a portal page now: a reload would load it the same way again')
  assert.equal(needsPortalMicReload('/portalx/', '/portal/', true), true, 'a look-alike path isn’t a portal page')
  assert.equal(needsPortalMicReload(null, '/portal/', true), false, 'no navigation entry: leave it')
})

test('blocked by the page itself: reload, not browser settings', () => {
  assert.match(captureError({ name: 'NotAllowedError' }, 'camera', false), /reloaded before it can record/)
  assert.doesNotMatch(captureError({ name: 'NotAllowedError' }, 'camera', false), /settings/)
  assert.match(captureError({ name: 'NotAllowedError' }, 'mic', false), /no sound\. This page has to be reloaded/)
  assert.match(captureError({ name: 'NotAllowedError' }, 'camera', null), /If you just signed in, reload the page first/, 'where the browser can’t say, reloading is suggested too')
  assert.doesNotMatch(captureError({ name: 'NotAllowedError' }, 'camera', true), /reload/, 'allowed by the page: the person said no')
})

test('capture errors in plain words', () => {
  assert.match(captureError({ name: 'NotAllowedError' }, 'screen'), /blocked or cancelled/)
  assert.match(captureError({ name: 'NotAllowedError' }, 'camera'), /Allow the camera/)
  assert.match(captureError({ name: 'NotFoundError' }, 'camera'), /No camera/)
  assert.match(captureError({ name: 'NotReadableError' }, 'camera'), /Another app/)
  assert.match(captureError(new Error('x'), 'screen'), /couldn’t start/)
})
