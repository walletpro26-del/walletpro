import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { serveAndroidRelease } from '../netlify/functions/android-release.js'
import { markAndroidUpdateNotified, shouldNotifyAndroidUpdate } from '../src/utils/androidRelease.js'
import manifest from '../twa-manifest.json' with { type: 'json' }

const code = manifest.appVersionCode
const payload = new Uint8Array([80, 75, 3, 4, 255, 0])
const load = async (version, method) => version === code || version === code - 1
  ? new Response(method === 'HEAD' ? null : payload)
  : new Response(null, { status: 404 })
const request = (path, method) => new Request('https://walletvibe.netlify.app' + path, { method })

test('Android update metadata is advertised only when the signed APK is available', async () => {
  const missing = await serveAndroidRelease(request('/api/android-release'), async () => new Response(null, { status: 404 }))
  assert.equal(missing.status, 404)
  const ready = await serveAndroidRelease(request('/api/android-release'), load)
  assert.equal(ready.headers.get('Cache-Control'), 'no-store')
  assert.deepEqual(await ready.json(), { versionCode: code, versionName: manifest.appVersionName })
})

test('website downloads serve the current and versioned APK with attachment headers', async () => {
  for (const name of ['Direct', String(code)]) {
    const path = '/downloads/WalletVibe-' + name + '.apk'
    const download = await serveAndroidRelease(request(path), load)
    assert.equal(download.status, 200)
    assert.equal(download.headers.get('Content-Type'), 'application/vnd.android.package-archive')
    assert.match(download.headers.get('Content-Disposition'), /^attachment;/)
    assert.deepEqual(new Uint8Array(await download.arrayBuffer()), payload)
    const head = await serveAndroidRelease(request(path, 'HEAD'), load)
    assert.equal(head.status, 200)
    assert.equal(head.body, null)
  }
  assert.equal((await serveAndroidRelease(request('/downloads/WalletVibe-' + (code + 1) + '.apk'), load)).status, 404)
  assert.equal((await serveAndroidRelease(request('/downloads/WalletVibe-108.apk'), async () => {
    assert.fail('The legacy APK must never be fetched')
  })).status, 404)
  assert.equal((await serveAndroidRelease(request('/downloads/unrelated.apk'), load)).status, 404)
  assert.equal((await serveAndroidRelease(request('/api/android-release', 'POST'), load)).status, 405)
})

test('latest APK remains available while a new signed release is being published', async () => {
  const onlyPrevious = async (version, method) => version === 140
    ? new Response(method === 'HEAD' ? null : payload)
    : new Response(null, { status: 404 })
  const metadata = await serveAndroidRelease(request('/api/android-release'), onlyPrevious)
  assert.deepEqual(await metadata.json(), { versionCode: 140, versionName: '1.0.39' })
  const download = await serveAndroidRelease(request('/downloads/WalletVibe-Direct.apk'), onlyPrevious)
  assert.equal(download.headers.get('Content-Disposition'), 'attachment; filename="WalletVibe-140.apk"')
  assert.deepEqual(new Uint8Array(await download.arrayBuffer()), payload)
  const unreleased = await serveAndroidRelease(request(`/downloads/WalletVibe-${code}.apk`), onlyPrevious)
  assert.equal(unreleased.status, 404)
})

test('Android update notification deduplication notifies once per versionCode', () => {
  const data = new Map()
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) }
  assert.equal(shouldNotifyAndroidUpdate(113, storage), true)
  markAndroidUpdateNotified(113, storage)
  assert.equal(shouldNotifyAndroidUpdate(113, storage), false)
  assert.equal(shouldNotifyAndroidUpdate(112, storage), false)
  assert.equal(shouldNotifyAndroidUpdate(114, storage), true)
  assert.equal(shouldNotifyAndroidUpdate(0, storage), false)
})

test('web and Android update surfaces stay synchronized and handle cold notification launches', () => {
  const versionJson = JSON.parse(readFileSync(new URL('../public/version.json', import.meta.url), 'utf8'))
  const gradle = readFileSync(new URL('../app/build.gradle', import.meta.url), 'utf8')
  const sw = readFileSync(new URL('../public/service-worker.js', import.meta.url), 'utf8')
  const androidReleaseSrc = readFileSync(new URL('../src/utils/androidRelease.js', import.meta.url), 'utf8')
  const updateBannerSrc = readFileSync(new URL('../src/components/UpdateBanner.jsx', import.meta.url), 'utf8')

  assert.equal(versionJson.version, manifest.appVersionName)
  assert.equal(manifest.appVersion, manifest.appVersionName)
  assert.match(gradle, new RegExp(`versionCode\\s+${manifest.appVersionCode}\\b`))
  assert.match(gradle, new RegExp(`versionName\\s+"${manifest.appVersionName.replace(/\./g, '\\.')}"`))
  assert.match(sw, /walletvibe-cache-v(?:5[4-9]|[6-9]\d+)/)
  assert.match(androidReleaseSrc, /wv_android_version_code_last/)
  assert.match(androidReleaseSrc, /isStandaloneAndroid\(\)/)
  assert.match(updateBannerSrc, /app-update-stack/)
  assert.match(updateBannerSrc, /window\.addEventListener\('focus', check\)/)
  assert.match(updateBannerSrc, /window\.addEventListener\('focus', handleRoutineCheck\)/)
})
