import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('web and Android launch surfaces use matching charcoal colors', () => {
  const web = JSON.parse(read('public/manifest.json'))
  const bundled = JSON.parse(read('app/src/main/res/raw/web_app_manifest.json'))
  const android = JSON.parse(read('twa-manifest.json'))
  assert.equal(web.background_color, '#202b27')
  assert.equal(web.theme_color, '#202b27')
  assert.equal(bundled.background_color, web.background_color)
  assert.equal(bundled.theme_color, web.theme_color)
  for (const key of ['backgroundColor', 'themeColor', 'themeColorDark', 'navigationColor', 'navigationColorDark']) {
    assert.equal(android[key].toLowerCase(), web.theme_color)
  }
  assert.match(read('index.html'), /name="theme-color" content="#202b27"/)
  assert.doesNotMatch(read('app/build.gradle'), /#0F172A/i)
})

test('web startup and Android launch surfaces display the WalletVibe logo consistently', () => {
  const html = read('index.html')
  const startup = html.slice(html.indexOf('<div id="startup-loader"'), html.indexOf('<script type="module"'))
  assert.match(startup, /background:.*#202b27/)
  assert.match(startup, /<svg[^>]*class="wv-launch-mark"/)
  assert.match(startup, /#286348/)
  assert.match(startup, /Wallet<span>Vibe<\/span>/)
  assert.match(startup, /prefers-reduced-motion:\s*reduce/)
  assert.doesNotMatch(startup, /#6366f1|#818cf8|#a855f7|#0f172a/i)

  const manifest = read('app/src/main/AndroidManifest.xml')
  assert.match(manifest, /android:theme="@style\/Theme\.WalletVibe\.Launcher"/)
  assert.match(manifest, /SPLASH_IMAGE_DRAWABLE"[\s\S]*?@drawable\/splash_mark/)
  assert.match(manifest, /SPLASH_SCREEN_BACKGROUND_COLOR"[\s\S]*?@color\/backgroundColor/)
  assert.match(read('app/src/main/res/values/styles.xml'), /@drawable\/launch_background/)
  assert.match(read('app/src/main/res/values-v31/styles.xml'), /windowSplashScreenAnimatedIcon">@drawable\/splash_icon_v31/)
  assert.match(read('app/src/main/res/drawable/splash_mark.xml'), /#286348/)
  assert.match(read('app/src/main/res/drawable/splash_icon_v31.xml'), /viewportWidth="76"/)
  assert.match(read('app/src/main/res/drawable/launch_background.xml'), /top\|center_horizontal/)
  assert.match(read('app/src/main/res/drawable/launch_background.xml'), /@dimen\/splash_mark_top/)
  assert.match(read('app/src/main/res/values/dimens.xml'), /splash_mark_top/)
  assert.match(read('app/src/main/res/values-h720dp-port/dimens.xml'), /splash_mark_top/)
  assert.match(read('app/src/main/res/values-land/dimens.xml'), /splash_mark_top/)
  assert.match(read('app/src/main/res/values-sw600dp/dimens.xml'), /splash_mark_top/)
  assert.match(read('app/src/main/java/app/netlify/walletvibe/twa/LauncherActivity.java'), /getSplashImageTransformationMatrix/)
  assert.match(startup, /justify-content:flex-start/)
  assert.match(read('src/styles.css'), /@media \(orientation: landscape\) and \(max-height: 560px\) and \(min-width: 560px\)/)

  assert.match(read('src/components/WalletVibeLogo.jsx'), /src="\/favicon\.svg"/)
  const app = read('src/App.jsx')
  assert.match(app, /if \(!authReady\)\s*{\s*return null/)
  assert.match(app, /loader\.classList\.add\('is-hiding'\)/)
  assert.match(app, /requestAnimationFrame/)
})

test('installed clients can revalidate the startup shell and recover quickly on slow networks', () => {
  const main = read('src/main.jsx')
  assert.match(main, /updateViaCache: 'none'/)
  assert.match(main, /vite:preloadError/)
  assert.match(main, /reg\.update\(\)/)
  const sw = read('public/service-worker.js')
  assert.match(sw, /walletvibe-cache-v(?:3[9]|[4-9]\d+)/)
  assert.match(sw, /extractShellAssetUrls/)
  assert.match(sw, /!contentType\.includes\('text\/html'\)/)
  assert.match(sw, /event\.waitUntil\(networkPromise\)/)
  assert.match(sw, /url\.searchParams\.has\('wv_r'\)/)
  assert.match(sw, /return cached/)
  assert.match(read('netlify.toml'), /for = "\/manifest.json"[\s\S]*?Cache-Control = "no-cache"/)
})

test('Android cold start renders App Lock on Frame 1 and triggers biometric without animation-frame delay', () => {
  const app = read('src/App.jsx')
  assert.match(app, /const showingBootLock = !authReady && Boolean\(bootLockUser\)/)
  assert.match(app, /key=\{`lock-\$\{bootLockUser\.uid\}`\}/)
  assert.match(app, /preUnlockedUidRef\.current === state\.uid/)

  const lockScreen = read('src/components/AppLockScreen.jsx')
  assert.match(lockScreen, /document\.visibilityState === 'visible'/)
  assert.doesNotMatch(lockScreen, /requestAnimationFrame\(\(\) => \{\s*autoPromptedRef\.current = true/)
  assert.match(lockScreen, /onUnlockRef\.current\?\.\(\)/)
  assert.match(lockScreen, /useState\(\(\) => _biometricPromptInFlight\)/)
  assert.match(lockScreen, /isAuto && Date\.now\(\) - _lastBiometricSuccessAt < 4000/)
  assert.match(lockScreen, /export function resetBiometricAutoPromptGuard/)
  assert.match(app, /const handleAppUnlock = useCallback/)
  assert.match(app, /onUnlock=\{\(\) => handleAppUnlock\(bootLockUser\.uid\)\}/)
  assert.match(app, /onUnlock=\{\(\) => handleAppUnlock\(authState\.uid\)\}/)
  assert.match(app, /resetBiometricAutoPromptGuard\(\)/)

  // Zero-Firebase BootShell renders AppLockScreen before main App/Firebase bundle parses
  const main = read('src/main.jsx')
  const boot = read('src/components/BootShell.jsx')
  const appLock = read('src/utils/appLock.js')
  assert.match(main, /import BootShell from '\.\/components\/BootShell\.jsx'/)
  assert.match(boot, /import\('\.\.\/App\.jsx'\)/)
  assert.doesNotMatch(boot, /from\s+['"][^'"]*firebase/i)
  assert.doesNotMatch(lockScreen, /from\s+['"][^'"]*firebase/i)
  assert.doesNotMatch(appLock, /from\s+['"][^'"]*firebase/i)

  // Shared reactive biometric in-flight state, lock-session guard & AbortController escape hatch
  assert.match(lockScreen, /_biometricListeners/)
  assert.match(lockScreen, /_autoPromptedSessionSeq === _lockSessionSeq/)
  assert.match(lockScreen, /AbortController/)
  assert.match(lockScreen, /Use PIN instead/)
  assert.match(appLock, /const stale = name === 'InvalidStateError' \|\| name === 'NotFoundError'/)
  assert.match(appLock, /const transient = name === 'UnknownError'/)
})
