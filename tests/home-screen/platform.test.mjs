// How each phone, tablet and browser can put Crazy Seal on its home screen (src/lib/home-screen/platform.ts),
// checked against real browsers' user agents.
import test from 'node:test'
import assert from 'node:assert/strict'

const { homeScreenWay, isPhoneOrTablet, isAppleMobile, canOffer, needsOtherBrowser } = await import('@/lib/home-screen/platform')

const UA = {
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  // iOS 26 Safari keeps saying 18_6 in its user agent.
  iphoneSafari26: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1',
  iphoneChromeOld: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/110.0.5481.83 Mobile/15E148 Safari/604.1',
  iphoneChrome164: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/112.0.5615.46 Mobile/15E148 Safari/604.1',
  iphoneEdge: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/126.0.2592.56 Version/17.0 Mobile/15E148 Safari/604.1',
  iphoneFirefox: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/127.0 Mobile/15E148 Safari/605.1.15',
  iphoneFacebook: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/470.0.0.38.109;FBBV/618186513;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/17.5;FBSS/3;FBID/phone;FBLC/en_US;FBOP/5]',
  iphoneGoogleApp: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/322.0.648915268 Mobile/15E148 Safari/604.1',
  iphoneWebView: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  ipadClassic: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  // An iPad asks for desktop sites and calls itself a Mac: only its touch screen gives it away.
  ipadDesktop: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  ipadChromeDesktop: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Version/17.0 Safari/605.1.15',
  macSafari17: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  macSafari16: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Safari/605.1.15',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  androidChrome: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  androidSamsung: 'Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:127.0) Gecko/127.0 Firefox/127.0',
  androidEdge: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36 EdgA/126.0.2592.80',
  androidWebView: 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A.240605.024; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.71 Mobile Safari/537.36',
  androidTabletChrome: 'Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  androidFacebook: 'Mozilla/5.0 (Linux; Android 14; SM-S911B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.71 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/470.0.0.43.109;]',
  // A big Android tablet's Chrome asks for desktop sites and says Linux.
  androidTabletDesktopMode: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  winChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  winEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.2592.68',
  winFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0',
}

const way = (userAgent, extra = {}) =>
  homeScreenWay({ userAgent, platform: extra.platform ?? '', maxTouchPoints: extra.maxTouchPoints ?? 0, coarse: extra.coarse ?? false, standalone: extra.standalone ?? false, canPrompt: extra.canPrompt ?? false })

test('opened from the home screen: installed, whatever the device (the menu item hides)', () => {
  for (const ua of Object.values(UA)) {
    assert.deepEqual(way(ua, { standalone: true }), { kind: 'installed' })
    assert.equal(canOffer(way(ua, { standalone: true })), false)
  }
})

test('the browser offered its install prompt: one tap, on Android and on a computer', () => {
  assert.deepEqual(way(UA.androidChrome, { canPrompt: true }), { kind: 'one-tap', touch: true })
  assert.deepEqual(way(UA.androidSamsung, { canPrompt: true }), { kind: 'one-tap', touch: true })
  assert.deepEqual(way(UA.winChrome, { canPrompt: true }), { kind: 'one-tap', touch: false })
  assert.deepEqual(way(UA.winEdge, { canPrompt: true }), { kind: 'one-tap', touch: false })
})

test('iPhone: Safari always can; Chrome, Edge and Firefox can since iOS 16.4; apps’ own browsers need Safari', () => {
  assert.deepEqual(way(UA.iphoneSafari), { kind: 'ios', device: 'iphone', browser: 'safari', needsSafari: false })
  assert.deepEqual(way(UA.iphoneSafari26), { kind: 'ios', device: 'iphone', browser: 'safari', needsSafari: false })
  assert.deepEqual(way(UA.iphoneChrome), { kind: 'ios', device: 'iphone', browser: 'chrome', needsSafari: false })
  assert.deepEqual(way(UA.iphoneChrome164), { kind: 'ios', device: 'iphone', browser: 'chrome', needsSafari: false })
  assert.deepEqual(way(UA.iphoneChromeOld), { kind: 'ios', device: 'iphone', browser: 'chrome', needsSafari: true })
  assert.deepEqual(way(UA.iphoneEdge), { kind: 'ios', device: 'iphone', browser: 'edge', needsSafari: false })
  assert.deepEqual(way(UA.iphoneFirefox), { kind: 'ios', device: 'iphone', browser: 'firefox', needsSafari: false })
  for (const ua of [UA.iphoneFacebook, UA.iphoneGoogleApp, UA.iphoneWebView]) {
    assert.deepEqual(way(ua), { kind: 'ios', device: 'iphone', browser: 'other', needsSafari: true }, ua)
  }
})

test('iPad: found by its touch screen even when it calls itself a Mac', () => {
  assert.deepEqual(way(UA.ipadClassic), { kind: 'ios', device: 'ipad', browser: 'safari', needsSafari: false })
  assert.deepEqual(way(UA.ipadDesktop, { platform: 'MacIntel', maxTouchPoints: 5 }), { kind: 'ios', device: 'ipad', browser: 'safari', needsSafari: false })
  assert.deepEqual(way(UA.ipadChromeDesktop, { platform: 'MacIntel', maxTouchPoints: 5 }), { kind: 'ios', device: 'ipad', browser: 'chrome', needsSafari: false })
  assert.equal(isPhoneOrTablet({ userAgent: UA.ipadDesktop, platform: 'MacIntel', maxTouchPoints: 5 }), true)
  assert.equal(isAppleMobile({ userAgent: UA.ipadDesktop, platform: 'MacIntel', maxTouchPoints: 5 }), true)
  // The same words from a real Mac (no touch screen) are Safari on a computer.
  assert.deepEqual(way(UA.macSafari17, { platform: 'MacIntel', maxTouchPoints: 0 }), { kind: 'desktop', browser: 'safari' })
  assert.equal(isPhoneOrTablet({ userAgent: UA.macSafari17, platform: 'MacIntel', maxTouchPoints: 0 }), false)
})

test('Android without the prompt: steps through each browser’s menu; an app’s own browser is sent to Chrome', () => {
  assert.deepEqual(way(UA.androidChrome), { kind: 'android', browser: 'chrome' })
  assert.deepEqual(way(UA.androidSamsung), { kind: 'android', browser: 'samsung' })
  assert.deepEqual(way(UA.androidFirefox), { kind: 'android', browser: 'firefox' })
  assert.deepEqual(way(UA.androidEdge), { kind: 'android', browser: 'edge' })
  assert.deepEqual(way(UA.androidWebView), { kind: 'android', browser: 'in-app' })
  assert.deepEqual(way(UA.androidFacebook), { kind: 'android', browser: 'in-app' })
  // Neither in-app browser gets the pop-up; the menu sends them to another browser.
  assert.equal(needsOtherBrowser(way(UA.androidFacebook)), true)
  assert.equal(needsOtherBrowser(way(UA.iphoneFacebook)), true)
  assert.equal(needsOtherBrowser(way(UA.androidChrome)), false)
  assert.equal(needsOtherBrowser(way(UA.iphoneSafari)), false)
  assert.deepEqual(way(UA.androidTabletChrome), { kind: 'android', browser: 'chrome' })
  assert.equal(isPhoneOrTablet({ userAgent: UA.androidTabletChrome }), true)
})

test('computers: Chrome, Edge, and Safari 17+ (Add to Dock) have steps; Firefox and older Safari can’t, so nothing is offered', () => {
  assert.deepEqual(way(UA.winChrome), { kind: 'desktop', browser: 'chrome' })
  assert.deepEqual(way(UA.macChrome), { kind: 'desktop', browser: 'chrome' })
  assert.deepEqual(way(UA.winEdge), { kind: 'desktop', browser: 'edge' })
  assert.deepEqual(way(UA.macSafari16), { kind: 'none' })
  assert.deepEqual(way(UA.winFirefox), { kind: 'none' })
  assert.equal(canOffer(way(UA.winFirefox)), false)
  for (const ua of [UA.winChrome, UA.winEdge, UA.winFirefox, UA.macChrome]) assert.equal(isPhoneOrTablet({ userAgent: ua }), false, ua)
})

test('phones and tablets, for the pop-up', () => {
  for (const ua of [UA.iphoneSafari, UA.iphoneChrome, UA.ipadClassic, UA.androidChrome, UA.androidSamsung, UA.androidFirefox]) {
    assert.equal(isPhoneOrTablet({ userAgent: ua }), true, ua)
  }
  assert.equal(isAppleMobile({ userAgent: UA.androidChrome }), false)
  assert.equal(isAppleMobile({ userAgent: UA.iphoneChrome }), true)
})

test('an Android tablet asking for desktop sites: a tablet (finger-first screen), not a computer', () => {
  assert.equal(isPhoneOrTablet({ userAgent: UA.androidTabletDesktopMode, coarse: true }), true)
  assert.deepEqual(way(UA.androidTabletDesktopMode, { coarse: true, canPrompt: true }), { kind: 'one-tap', touch: true })
  // The same words with a mouse are a Linux computer; a Windows touch laptop stays a computer.
  assert.equal(isPhoneOrTablet({ userAgent: UA.androidTabletDesktopMode, coarse: false }), false)
  assert.equal(isPhoneOrTablet({ userAgent: UA.winChrome, coarse: true }), false)
})
