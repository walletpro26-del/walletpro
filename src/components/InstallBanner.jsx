import { useEffect, useState } from 'react'
import { showAlert } from './CustomDialogModal'
import { findAndroidUpdate } from '../utils/androidRelease'

let savedInstallPrompt = null

function isIOS() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

function isAndroid() {
  return navigator.userAgentData?.platform === 'Android' || /android/i.test(navigator.userAgent)
}

function configuredAndroidApkUrl() {
  const configured = import.meta.env.VITE_ANDROID_APK_URL?.trim()
  if (!configured) return ''
  try {
    const url = new URL(configured, window.location.origin)
    if (url.protocol === 'https:' && !url.username && !url.password && /\.apk$/i.test(url.pathname)) return url.href
  } catch {}
  return ''
}

export function useAndroidApkUrl(enabled) {
  const [published, setPublished] = useState('')
  const android = enabled && isAndroid()
  const configured = android ? configuredAndroidApkUrl() : ''
  useEffect(() => {
    if (!android || configured) return
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 5000)
    findAndroidUpdate(0, controller.signal).then(release => {
      if (release && !controller.signal.aborted) setPublished(release.download)
    }).catch(() => {}).finally(() => clearTimeout(timeout))
    return () => {
      controller.abort()
      clearTimeout(timeout)
    }
  }, [android, configured])
  return android ? configured || published : ''
}

export function checkIsStandaloneMode() {
  if (typeof window === 'undefined') return false
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true ||
    document.referrer.startsWith('android-app://')
  )
}

export function checkIsPwaInstalled() {
  if (checkIsStandaloneMode()) return true
  try {
    return ['wv_pwa_installed_success', 'wv_pwa_installed', 'wv_app_installed'].some(key => localStorage.getItem(key) === 'true')
  } catch {
    return false
  }
}

export function markPwaInstalled() {
  try {
    for (const key of ['wv_pwa_installed_success', 'wv_pwa_installed', 'wv_app_installed']) localStorage.setItem(key, 'true')
  } catch {}
}

export default function InstallBanner({ inline = false }) {
  const [deferredPrompt, setDeferredPrompt] = useState(() => savedInstallPrompt)
  const [standalone, setStandalone] = useState(checkIsStandaloneMode)
  const [installed, setInstalled] = useState(checkIsPwaInstalled)
  const [dismissed, setDismissed] = useState(false)
  const apk = useAndroidApkUrl(!standalone && !dismissed)

  useEffect(() => {
    const media = window.matchMedia('(display-mode: standalone)')
    const handleBeforeInstall = event => {
      event.preventDefault()
      savedInstallPrompt = event
      setDeferredPrompt(event)
    }
    const handleInstalled = () => {
      markPwaInstalled()
      setInstalled(true)
      savedInstallPrompt = null
      setDeferredPrompt(null)
    }
    const handleMediaChange = () => setStandalone(checkIsStandaloneMode())

    window.addEventListener('beforeinstallprompt', handleBeforeInstall)
    window.addEventListener('appinstalled', handleInstalled)
    media.addEventListener?.('change', handleMediaChange)
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall)
      window.removeEventListener('appinstalled', handleInstalled)
      media.removeEventListener?.('change', handleMediaChange)
    }
  }, [])

  if (standalone || dismissed || (!apk && (installed || (!deferredPrompt && !isIOS())))) return null

  async function installWebApp() {
    if (!deferredPrompt) {
      await showAlert({ title: 'Add WalletVibe to your Home Screen', message: 'Open this page in Safari, tap Share, and select Add to Home Screen.' })
      return
    }
    try {
      // Keep the browser prompt directly tied to the user's click.
      await deferredPrompt.prompt()
      const choice = await deferredPrompt.userChoice
      if (choice?.outcome === 'accepted') {
        markPwaInstalled()
        setInstalled(true)
      }
    } catch {
      await showAlert({ title: 'Install WalletVibe', message: 'Use Install app or Add to Home Screen in your browser menu.' })
    } finally {
      savedInstallPrompt = null
      setDeferredPrompt(null)
    }
  }

  return (
    <div className={`install-offer${inline ? ' install-offer-inline' : ''}`}>
      {apk
        ? <a href={apk}>Download Android APK</a>
        : <button type="button" onClick={installWebApp}>{deferredPrompt ? 'Install web app' : 'Add to Home Screen'}</button>}
      {!inline && <button type="button" className="install-offer-close" aria-label="Dismiss installation offer" onClick={() => setDismissed(true)}>×</button>}
    </div>
  )
}
