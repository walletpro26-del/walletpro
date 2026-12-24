const installedKey = 'wv_android_version_code'
const pendingKey = 'wv_android_pending_version_code'
const notifiedKey = 'wv_android_notified_version_code'

function versionCode(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return 0
  if (typeof value === 'string' && !/^[1-9]\d*$/.test(value)) return 0
  const code = Number(value)
  return Number.isSafeInteger(code) && code > 0 && code <= 2_100_000_000 ? code : 0
}

function installedAndroidVersion() {
  const url = new URL(window.location.href)
  const launched = url.searchParams.get('wv_android')
  if (launched !== null) {
    const installed = versionCode(launched)
    try {
      if (installed) sessionStorage.setItem(installedKey, String(installed))
      else {
        sessionStorage.removeItem(installedKey)
        localStorage.removeItem(pendingKey)
      }
    } catch {}
    url.searchParams.delete('wv_android')
    try { window.history.replaceState(window.history.state, '', url) } catch {}
    return installed
  }
  try { return versionCode(sessionStorage.getItem(installedKey)) } catch { return 0 }
}

export const installedAndroidVersionCode = typeof window === 'undefined' ? 0 : installedAndroidVersion()

export async function findAndroidUpdate(installed, signal) {
  const response = await fetch('/api/android-release', { cache: 'no-store', signal })
  if (response.status === 404 || response.status === 204) return null
  if (!response.ok) throw new Error('Android release check failed')
  const release = await response.json()
  const code = versionCode(release?.versionCode)
  if (code <= installed || typeof release.versionName !== 'string' || !/^\d+\.\d+\.\d+$/.test(release.versionName)) return null
  return { code, name: release.versionName, download: '/downloads/WalletVibe-' + code + '.apk' }
}

export function rememberAndroidDownload(code) {
  try { localStorage.setItem(pendingKey, String(code)) } catch {}
}

export function confirmAndroidUpdate(installed) {
  if (!installed) return false
  try {
    const expected = versionCode(localStorage.getItem(pendingKey))
    if (!expected || installed < expected) return false
    localStorage.removeItem(pendingKey)
    localStorage.removeItem(notifiedKey)
    return true
  } catch { return false }
}

export function shouldNotifyAndroidUpdate(code, storage = typeof localStorage === 'undefined' ? null : localStorage) {
  const validCode = versionCode(code)
  if (!validCode || !storage) return false
  try {
    return versionCode(storage.getItem(notifiedKey)) < validCode
  } catch {
    return false
  }
}

export function markAndroidUpdateNotified(code, storage = typeof localStorage === 'undefined' ? null : localStorage) {
  const validCode = versionCode(code)
  if (!validCode || !storage) return
  try { storage.setItem(notifiedKey, String(validCode)) } catch {}
}
