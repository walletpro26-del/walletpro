import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import AppLockScreen from './AppLockScreen'
import {
  clearAppHidden,
  clearAppLock,
  clearNoCloudAppLockConfirmed,
  readAppLockConfig,
} from '../utils/appLock'

function readBootLockHint() {
  try {
    const lastUid = localStorage.getItem('wv_last_uid') || ''
    const lastEmail = localStorage.getItem('wv_last_email') || ''
    const cfg = lastUid ? readAppLockConfig(lastUid) : null
    if (lastUid && cfg?.enabled) {
      return { uid: lastUid, email: lastEmail, name: lastEmail ? lastEmail.split('@')[0] : '' }
    }
  } catch {}
  return null
}

// Kick off the main App chunk download immediately in parallel with BootShell render
// without blocking Frame 1 paint or biometric prompt on Firebase SDK/IndexedDB startup.
const appModulePromise = import('../App.jsx')

export default function BootShell() {
  const [bootLockHint] = useState(() => readBootLockHint())
  const bootLockUser = useMemo(
    () => (bootLockHint ? { loggedIn: true, ...bootLockHint } : null),
    [bootLockHint]
  )
  const [LoadedApp, setLoadedApp] = useState(null)
  const [bootUnlockedUid, setBootUnlockedUid] = useState('')
  const [bootDismissed, setBootDismissed] = useState(false)
  const [bootBiometricActive, setBootBiometricActive] = useState(false)
  const [lockConfigVersion, setLockConfigVersion] = useState(0)
  const forgotPinHandlerRef = useRef(null)
  const pendingForgotPinRef = useRef(false)
  const forgotPinFallbackRef = useRef(null)

  const bootLockActive = Boolean(bootLockUser) && !bootDismissed && bootUnlockedUid !== bootLockUser.uid

  useEffect(() => {
    let alive = true
    appModulePromise
      .then((mod) => {
        if (alive && mod?.default) {
          setLoadedApp(() => mod.default)
        }
      })
      .catch((err) => {
        console.error('[BootShell] Failed to load main app chunk:', err)
      })
    return () => { alive = false }
  }, [])

  // Fade out static HTML launch splash immediately once the Frame 1 App Lock renders.
  useEffect(() => {
    if (!bootLockActive) return
    const loader = document.getElementById('startup-loader')
    if (!loader) return
    let removeTimer
    const frame = requestAnimationFrame(() => {
      loader.classList.add('is-hiding')
      removeTimer = setTimeout(() => loader.remove(), 150)
    })
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(removeTimer)
    }
  }, [bootLockActive])

  useEffect(() => () => {
    if (forgotPinFallbackRef.current) clearTimeout(forgotPinFallbackRef.current)
  }, [])

  const handleBootAuthResolved = useCallback((state) => {
    if (!bootLockUser) return
    if (!state?.loggedIn || state.uid !== bootLockUser.uid) {
      clearAppHidden()
      setBootDismissed(true)
    }
  }, [bootLockUser])

  const handleBootLockCleared = useCallback(() => {
    clearAppHidden()
    setBootDismissed(true)
  }, [])

  const handleBootLockUpdated = useCallback(() => {
    setLockConfigVersion((v) => v + 1)
  }, [])

  const handleBootForgotPinReady = useCallback((fn) => {
    forgotPinHandlerRef.current = fn
    if (pendingForgotPinRef.current && fn) {
      pendingForgotPinRef.current = false
      if (forgotPinFallbackRef.current) {
        clearTimeout(forgotPinFallbackRef.current)
        forgotPinFallbackRef.current = null
      }
      setBootDismissed(true)
      fn()
    }
  }, [])

  const handleForgotPinLogout = useCallback(() => {
    if (forgotPinHandlerRef.current) {
      setBootDismissed(true)
      forgotPinHandlerRef.current()
      return
    }
    pendingForgotPinRef.current = true
    if (!forgotPinFallbackRef.current && bootLockUser?.uid) {
      forgotPinFallbackRef.current = setTimeout(() => {
        if (!pendingForgotPinRef.current) return
        pendingForgotPinRef.current = false
        clearAppLock(bootLockUser.uid)
        clearNoCloudAppLockConfirmed(bootLockUser.uid)
        clearAppHidden()
        try {
          localStorage.removeItem('wv_last_uid')
          localStorage.removeItem('wv_last_email')
        } catch {}
        setBootDismissed(true)
      }, 4000)
    }
  }, [bootLockUser])

  return (
    <>
      {bootLockActive && bootLockUser && (
        <AppLockScreen
          key={`boot-lock-${bootLockUser.uid}`}
          user={bootLockUser}
          configVersion={lockConfigVersion}
          onUnlock={() => {
            clearAppHidden()
            setBootUnlockedUid(bootLockUser.uid)
          }}
          onForgotPinLogout={handleForgotPinLogout}
          onBiometricPromptChange={setBootBiometricActive}
        />
      )}

      {LoadedApp ? (
        <LoadedApp
          bootLockActive={bootLockActive}
          bootUnlockedUid={bootUnlockedUid}
          bootBiometricActive={bootBiometricActive}
          onBootAuthResolved={handleBootAuthResolved}
          onBootLockCleared={handleBootLockCleared}
          onBootLockUpdated={handleBootLockUpdated}
          onBootForgotPinReady={handleBootForgotPinReady}
        />
      ) : bootLockUser && bootUnlockedUid === bootLockUser.uid ? (
        <main className="app-lock-screen" role="status" aria-label="Opening WalletVibe">
          <span aria-hidden="true" className="view-loading-spinner" />
        </main>
      ) : null}
    </>
  )
}
