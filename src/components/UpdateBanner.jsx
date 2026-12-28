import { useEffect, useState } from 'react'
import {
  confirmAndroidUpdate,
  findAndroidUpdate,
  installedAndroidVersionCode,
  markAndroidUpdateNotified,
  rememberAndroidDownload,
  shouldNotifyAndroidUpdate,
} from '../utils/androidRelease.js'
import { sendNativeNotification } from '../utils/notification.js'

const pendingKey = 'wv_update_pending'
const reloadParam = 'wv_r'
const currentVersion = __WV_BUILD_VERSION__

async function deployedVersion(signal) {
  const response = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store', signal })
  if (!response.ok) throw new Error('Version check failed')
  const { version } = await response.json()
  if (typeof version !== 'string' || !version) throw new Error('Missing release version')
  return version
}

function consumeReloadMarker() {
  try {
    const url = new URL(window.location.href)
    if (!url.searchParams.has(reloadParam)) return false
    url.searchParams.delete(reloadParam)
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
    return true
  } catch {
    return false
  }
}

async function clearAppShellCaches() {
  try {
    if ('caches' in window) {
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter((key) => key.startsWith('walletvibe-cache-') || key === 'wv-meta')
          .map((key) => caches.delete(key))
      )
    }
  } catch {
    // Proceeding with a cache-busted navigation still bypasses HTTP cache.
  }
}

async function refreshServiceWorker() {
  if (!('serviceWorker' in navigator)) return
  try {
    const registration = await Promise.race([
      navigator.serviceWorker.getRegistration(),
      new Promise((resolve) => setTimeout(() => resolve(null), 1500)),
    ])
    if (!registration) return
    await Promise.race([
      registration.update(),
      new Promise((resolve) => setTimeout(resolve, 2000)),
    ])
    if (registration.waiting) {
      registration.waiting.postMessage({ type: 'SKIP_WAITING' })
    }
  } catch {
    // Ignore transient SW update errors so the fresh page load still proceeds.
  }
}

function navigateFresh() {
  const url = new URL(window.location.href)
  url.searchParams.set(reloadParam, String(Date.now()))
  window.location.replace(url.toString())
}

export default function UpdateBanner({ floating = false }) {
  const [available, setAvailable] = useState('')
  const [dismissed, setDismissed] = useState('')
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(false)
  const [androidUpdate, setAndroidUpdate] = useState(null)
  const [dismissedAndroid, setDismissedAndroid] = useState(0)
  const [requestedAndroid, setRequestedAndroid] = useState(0)

  useEffect(() => {
    if (import.meta.env.DEV) return
    const controller = new AbortController()
    const reloaded = consumeReloadMarker()
    let checking = false
    try {
      const pending = JSON.parse(sessionStorage.getItem(pendingKey) || 'null')
      if (pending?.from) {
        sessionStorage.removeItem(pendingKey)
        if (pending.to === currentVersion) {
          setNotice({ text: 'WalletVibe is up to date.', tone: 'success' })
        } else {
          setAvailable(pending.to)
          setNotice({
            text: reloaded
              ? 'The update is still rolling out or blocked by cache. Please retry in a moment.'
              : 'The update did not finish. Try again when connected.',
            tone: 'warning',
          })
        }
      }
    } catch {
      // Version detection also works without access to session storage.
    }

    async function check() {
      if (checking || controller.signal.aborted || document.visibilityState === 'hidden') return
      checking = true
      try {
        const version = await deployedVersion(controller.signal)
        if (!controller.signal.aborted) {
          setAvailable(version === currentVersion ? '' : version)
          if (version === currentVersion) {
            setNotice((prev) => (prev?.tone === 'warning' ? null : prev))
          }
        }
      } catch {
        // An offline background check should leave the current notice in place.
      } finally {
        checking = false
      }
    }

    function handleWorker(event) {
      if (['APP_UPDATED', 'SW_ACTIVATED'].includes(event.data?.type)) check()
    }

    check()
    const timer = setInterval(check, 5 * 60 * 1000)
    window.addEventListener('online', check)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    navigator.serviceWorker?.addEventListener('message', handleWorker)
    return () => {
      controller.abort()
      clearInterval(timer)
      window.removeEventListener('online', check)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
      navigator.serviceWorker?.removeEventListener('message', handleWorker)
    }
  }, [])

  useEffect(() => {
    if (import.meta.env.DEV || !installedAndroidVersionCode) return
    if (confirmAndroidUpdate(installedAndroidVersionCode)) {
      setNotice({ text: 'WalletVibe for Android has been updated.', tone: 'success' })
    }
    let activeCheck
    async function checkAndroid(forceReveal = false) {
      if (forceReveal) setDismissedAndroid(0)
      if (activeCheck || (!forceReveal && document.visibilityState === 'hidden')) return
      const controller = new AbortController()
      activeCheck = controller
      const timeout = setTimeout(() => controller.abort(), 5000)
      try {
        const release = await findAndroidUpdate(installedAndroidVersionCode, controller.signal)
        if (!controller.signal.aborted) {
          setAndroidUpdate(release)
          if (release && typeof Notification !== 'undefined' && Notification.permission === 'granted' && shouldNotifyAndroidUpdate(release.code)) {
            const sent = await sendNativeNotification(`WalletVibe ${release.name} is ready`, {
              body: 'Tap to download and update in place without uninstalling or losing your data.',
              tag: 'wv-android-update',
              url: '/?action=update',
              requireInteraction: false,
            })
            if (sent) markAndroidUpdateNotified(release.code)
          }
        }
      } catch {
        // Keep the last release notice on temporary network failures.
      } finally {
        clearTimeout(timeout)
        activeCheck = null
      }
    }

    function handleDeepLinkCheck() {
      checkAndroid(true)
    }
    function handleRoutineCheck() {
      checkAndroid(false)
    }

    if (window.__wv_pending_android_update_check) {
      window.__wv_pending_android_update_check = false
      checkAndroid(true)
    } else {
      checkAndroid(false)
    }

    const timer = setInterval(handleRoutineCheck, 5 * 60 * 1000)
    window.addEventListener('online', handleRoutineCheck)
    window.addEventListener('focus', handleRoutineCheck)
    document.addEventListener('visibilitychange', handleRoutineCheck)
    window.addEventListener('wv-check-android-update', handleDeepLinkCheck)
    return () => {
      activeCheck?.abort()
      clearInterval(timer)
      window.removeEventListener('online', handleRoutineCheck)
      window.removeEventListener('focus', handleRoutineCheck)
      document.removeEventListener('visibilitychange', handleRoutineCheck)
      window.removeEventListener('wv-check-android-update', handleDeepLinkCheck)
    }
  }, [])

  useEffect(() => {
    if (notice?.tone !== 'success') return
    const timeout = setTimeout(() => setNotice(null), 7000)
    return () => clearTimeout(timeout)
  }, [notice])

  async function update() {
    if (busy) return
    setBusy(true)
    setNotice(null)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 5000)
    try {
      const version = await deployedVersion(controller.signal)
      if (version === currentVersion) {
        setAvailable('')
        setNotice({ text: 'WalletVibe is already up to date.', tone: 'success' })
        return
      }
      try { sessionStorage.setItem(pendingKey, JSON.stringify({ from: currentVersion, to: version })) } catch {}
      await Promise.all([clearAppShellCaches(), refreshServiceWorker()])
      navigateFresh()
    } catch {
      setNotice({ text: 'Could not check for the update. Check your connection and retry.', tone: 'warning' })
    } finally {
      clearTimeout(timeout)
      setBusy(false)
    }
  }

  const showUpdate = !!available && available !== dismissed
  const showWeb = showUpdate || Boolean(notice)
  const showAndroid = Boolean(androidUpdate && androidUpdate.code !== dismissedAndroid)
  if (!showWeb && !showAndroid) return null

  return (
    <div className={`app-update-stack${floating ? ' is-floating' : ''}`}>
      {showWeb && (
        <div className={`app-update${notice ? ' is-' + notice.tone : ''}`}>
          <div role="status" aria-live="polite" className="app-update-copy">
            <strong>{busy ? 'Checking for update…' : showUpdate ? 'Update available' : notice.text}</strong>
            {showUpdate && notice && <span>{notice.text}</span>}
          </div>
          {showUpdate && <button type="button" onClick={update} disabled={busy}>{notice?.tone === 'warning' ? 'Retry' : 'Update now'}</button>}
          <button type="button" className="app-update-close" aria-label={showUpdate ? 'Remind me later' : 'Dismiss update notification'} disabled={busy}
            onClick={() => { setDismissed(available); setNotice(null) }}>×</button>
        </div>
      )}
      {showAndroid && (
        <div className="app-update">
          <div role="status" aria-live="polite" className="app-update-copy">
            <strong>Android update available</strong>
            <span>{requestedAndroid === androidUpdate.code
              ? 'Open the downloaded APK and tap Update — your old app is replaced with all data kept.'
              : `WalletVibe ${androidUpdate.name} is ready. Install directly over this app (Android 9+).`}</span>
          </div>
          <a className="app-update-download" href={androidUpdate.download} download onClick={() => {
            rememberAndroidDownload(androidUpdate.code)
            setRequestedAndroid(androidUpdate.code)
          }}>Download APK</a>
          <button type="button" className="app-update-close" aria-label="Remind me later about the Android update"
            onClick={() => setDismissedAndroid(androidUpdate.code)}>×</button>
        </div>
      )}
    </div>
  )
}
