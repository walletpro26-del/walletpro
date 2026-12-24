import { useEffect, useState } from 'react'
import { confirmAndroidUpdate, findAndroidUpdate, installedAndroidVersionCode, rememberAndroidDownload } from '../utils/androidRelease.js'

const pendingKey = 'wv_update_pending'
const currentVersion = __WV_BUILD_VERSION__

async function deployedVersion(signal) {
  const response = await fetch('/version.json', { cache: 'no-store', signal })
  if (!response.ok) throw new Error('Version check failed')
  const { version } = await response.json()
  if (typeof version !== 'string' || !version) throw new Error('Missing release version')
  return version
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
    let checking = false
    try {
      const pending = JSON.parse(sessionStorage.getItem(pendingKey) || 'null')
      if (pending?.from) {
        sessionStorage.removeItem(pendingKey)
        if (pending.to === currentVersion) {
          setNotice({ text: 'WalletVibe is up to date.', tone: 'success' })
        } else {
          setAvailable(pending.to)
          setNotice({ text: 'The update did not finish. Try again when connected.', tone: 'warning' })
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
        if (!controller.signal.aborted) setAvailable(version === currentVersion ? '' : version)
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
    document.addEventListener('visibilitychange', check)
    navigator.serviceWorker?.addEventListener('message', handleWorker)
    return () => {
      controller.abort()
      clearInterval(timer)
      window.removeEventListener('online', check)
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
    async function checkAndroid() {
      if (activeCheck || document.visibilityState === 'hidden') return
      const controller = new AbortController()
      activeCheck = controller
      const timeout = setTimeout(() => controller.abort(), 5000)
      try {
        const release = await findAndroidUpdate(installedAndroidVersionCode, controller.signal)
        if (!controller.signal.aborted) setAndroidUpdate(release)
      } catch {
        // Keep the last release notice on temporary network failures.
      } finally {
        clearTimeout(timeout)
        activeCheck = null
      }
    }
    checkAndroid()
    const timer = setInterval(checkAndroid, 5 * 60 * 1000)
    window.addEventListener('online', checkAndroid)
    document.addEventListener('visibilitychange', checkAndroid)
    return () => {
      activeCheck?.abort()
      clearInterval(timer)
      window.removeEventListener('online', checkAndroid)
      document.removeEventListener('visibilitychange', checkAndroid)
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
      window.location.reload()
    } catch {
      setNotice({ text: 'Could not check for the update. Check your connection and retry.', tone: 'warning' })
    } finally {
      clearTimeout(timeout)
      setBusy(false)
    }
  }

  const showUpdate = !!available && available !== dismissed
  const showAndroid = androidUpdate && androidUpdate.code !== dismissedAndroid
  if (!showUpdate && !notice && showAndroid) return (
    <div className={`app-update${floating ? ' app-update-floating' : ''}`}>
      <div role="status" aria-live="polite" className="app-update-copy">
        <strong>Android update available</strong>
        <span>{requestedAndroid === androidUpdate.code
          ? 'Open the APK and choose Update to keep your data.'
          : `WalletVibe ${androidUpdate.name} is ready for Android 9 or newer.`}</span>
      </div>
      <a className="app-update-download" href={androidUpdate.download} download onClick={() => {
        rememberAndroidDownload(androidUpdate.code)
        setRequestedAndroid(androidUpdate.code)
      }}>Download APK</a>
      <button type="button" className="app-update-close" aria-label="Remind me later about the Android update"
        onClick={() => setDismissedAndroid(androidUpdate.code)}>×</button>
    </div>
  )
  if (!showUpdate && !notice) return null

  return (
    <div className={`app-update${floating ? ' app-update-floating' : ''}${notice ? ' is-' + notice.tone : ''}`}>
      <div role="status" aria-live="polite" className="app-update-copy">
        <strong>{busy ? 'Checking for update…' : showUpdate ? 'Update available' : notice.text}</strong>
        {showUpdate && notice && <span>{notice.text}</span>}
      </div>
      {showUpdate && <button type="button" onClick={update} disabled={busy}>{notice?.tone === 'warning' ? 'Retry' : 'Update now'}</button>}
      <button type="button" className="app-update-close" aria-label={showUpdate ? 'Remind me later' : 'Dismiss update notification'} disabled={busy}
        onClick={() => { setDismissed(available); setNotice(null) }}>×</button>
    </div>
  )
}
