import { useState, useEffect, useCallback, useRef } from 'react'
import {
  readAppLockConfig,
  getRemainingLockoutMs,
  hasRegisteredBiometricCredential,
  isBiometricAllowedForConfig,
  isPlatformBiometricAvailable,
  verifyAppLockPin,
  unlockWithBiometric,
} from '../utils/appLock'
import { showConfirm } from './CustomDialogModal'

const KEYPAD_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
]

let _biometricPromptInFlight = false
let _lastBiometricSuccessAt = 0

export function resetBiometricAutoPromptGuard() {
  _lastBiometricSuccessAt = 0
}

function formatCountdown(ms) {
  const totalSec = Math.max(1, Math.ceil(ms / 1000))
  const min = Math.floor(totalSec / 60)
  const sec = totalSec % 60
  return min > 0 ? `${min}:${String(sec).padStart(2, '0')}` : `${sec}s`
}

export default function AppLockScreen({ user, configVersion = 0, onUnlock, onForgotPinLogout, onBiometricPromptChange }) {
  const [localConfigVersion, setLocalConfigVersion] = useState(0)
  void configVersion
  void localConfigVersion
  const config = readAppLockConfig(user?.uid)
  const pinLength = config?.pinLength === 6 ? 6 : 4
  const configHashKey = `${pinLength}:${config?.saltB64 || ''}:${config?.hashB64 || ''}`
  const biometricAllowed = isBiometricAllowedForConfig(config)
  const hasRegisteredCredential = hasRegisteredBiometricCredential(config)

  const [biometricAvailable, setBiometricAvailable] = useState(false)
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [shaking, setShaking] = useState(false)
  const [lockoutMs, setLockoutMs] = useState(() => getRemainingLockoutMs(user?.uid))
  const [biometricBusy, setBiometricBusy] = useState(() => _biometricPromptInFlight)
  const autoPromptedRef = useRef(false)
  const verifyingRef = useRef(false)
  const pinRef = useRef('')
  const onUnlockRef = useRef(onUnlock)
  const onBiometricPromptChangeRef = useRef(onBiometricPromptChange)

  useEffect(() => {
    onUnlockRef.current = onUnlock
  }, [onUnlock])

  useEffect(() => {
    onBiometricPromptChangeRef.current = onBiometricPromptChange
  }, [onBiometricPromptChange])

  const showBiometric = biometricAllowed && (hasRegisteredCredential || biometricAvailable)

  useEffect(() => {
    pinRef.current = ''
    setPin('')
    setError('')
  }, [configHashKey])

  useEffect(() => {
    if (hasRegisteredCredential) return
    let active = true
    isPlatformBiometricAvailable().then((ok) => {
      if (active) setBiometricAvailable(ok)
    })
    return () => { active = false }
  }, [hasRegisteredCredential])

  useEffect(() => {
    if (lockoutMs <= 0) return
    const timer = setInterval(() => {
      const next = getRemainingLockoutMs(user?.uid)
      setLockoutMs(next)
      if (next <= 0) setError('')
    }, 250)
    return () => clearInterval(timer)
  }, [lockoutMs > 0, user?.uid])

  const triggerShake = useCallback(() => {
    setShaking(false)
    requestAnimationFrame(() => setShaking(true))
  }, [])

  const submitPin = useCallback(async (candidate) => {
    if (!user?.uid || verifyingRef.current || lockoutMs > 0) return
    verifyingRef.current = true
    setVerifying(true)
    setError('')
    try {
      const result = await verifyAppLockPin(user.uid, candidate)
      if (result.ok) {
        pinRef.current = ''
        setPin('')
        onUnlock?.()
        return
      }
      pinRef.current = ''
      setPin('')
      if (result.lockedOut) {
        setLockoutMs(result.remainingMs)
        setError(`Try again in ${formatCountdown(result.remainingMs)}`)
      } else {
        setError(result.failedAttempts >= 3
          ? `Incorrect PIN · ${Math.max(0, 5 - Math.min(result.failedAttempts, 5))} left`
          : 'Incorrect PIN')
      }
      triggerShake()
    } catch {
      pinRef.current = ''
      setPin('')
      setError('Could not verify PIN')
      triggerShake()
    } finally {
      verifyingRef.current = false
      setVerifying(false)
    }
  }, [user?.uid, lockoutMs, onUnlock, triggerShake])

  const appendDigit = useCallback((digit) => {
    if (verifyingRef.current || lockoutMs > 0 || biometricBusy) return
    if (pinRef.current.length >= pinLength) return
    const next = pinRef.current + digit
    pinRef.current = next
    setError('')
    setPin(next)
    if (next.length === pinLength) {
      submitPin(next)
    }
  }, [pinLength, lockoutMs, biometricBusy, submitPin])

  const backspace = useCallback(() => {
    if (verifyingRef.current || lockoutMs > 0 || biometricBusy) return
    const next = pinRef.current.slice(0, -1)
    pinRef.current = next
    setError('')
    setPin(next)
  }, [lockoutMs, biometricBusy])

  const clearPin = useCallback(() => {
    if (verifyingRef.current || lockoutMs > 0 || biometricBusy) return
    pinRef.current = ''
    setPin('')
    setError('')
  }, [lockoutMs, biometricBusy])

  const handleBiometricUnlock = useCallback(async (isAuto = false) => {
    if (!showBiometric || !user?.uid || lockoutMs > 0) return
    if (_biometricPromptInFlight) return
    if (isAuto && Date.now() - _lastBiometricSuccessAt < 4000) return
    _biometricPromptInFlight = true
    setBiometricBusy(true)
    setError('')
    onBiometricPromptChangeRef.current?.(true)
    try {
      const result = await unlockWithBiometric(user)
      if (result.ok) {
        _lastBiometricSuccessAt = Date.now()
        pinRef.current = ''
        setPin('')
        onUnlockRef.current?.()
      } else if (result.stale) {
        setLocalConfigVersion((v) => v + 1)
        setError('Tap fingerprint again, or enter PIN')
      } else if (!result.cancelled && (result.unavailable || result.disabled)) {
        setError('Fingerprint unavailable · enter PIN')
      } else if (!result.cancelled) {
        setError('Fingerprint failed · tap again or enter PIN')
      }
    } finally {
      _biometricPromptInFlight = false
      onBiometricPromptChangeRef.current?.(false)
      setBiometricBusy(false)
    }
  }, [showBiometric, user, lockoutMs])

  // Auto-prompt immediately on mount when a credential is already registered on this device.
  // If launched while the document is still transitioning to visible, wait for visibilitychange.
  // First-time fingerprint enrollment runs directly when the user taps the icon.
  useEffect(() => {
    if (!hasRegisteredCredential || autoPromptedRef.current || lockoutMs > 0 || localConfigVersion > 0) return
    const trigger = () => {
      if (autoPromptedRef.current || pinRef.current.length > 0 || verifyingRef.current) return
      autoPromptedRef.current = true
      handleBiometricUnlock(true)
    }
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      trigger()
      return
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        document.removeEventListener('visibilitychange', onVisible)
        trigger()
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [hasRegisteredCredential, lockoutMs, localConfigVersion, handleBiometricUnlock])

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault()
        appendDigit(event.key)
      } else if (event.key === 'Backspace') {
        event.preventDefault()
        backspace()
      } else if (event.key === 'Escape') {
        clearPin()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [appendDigit, backspace, clearPin])

  async function handleForgotPin() {
    const confirmed = await showConfirm({
      title: 'Reset App Lock via Sign Out',
      message: 'To protect your data, resetting a forgotten PIN requires signing out and verifying your Google account again. Proceed?',
      confirmText: 'Sign Out & Reset Lock',
      cancelText: 'Stay Locked',
      variant: 'danger',
      icon: '🔒',
    })
    if (confirmed) onForgotPinLogout?.()
  }

  const statusText = lockoutMs > 0
    ? `Locked · ${formatCountdown(lockoutMs)}`
    : error
    ? error
    : verifying
    ? 'Verifying…'
    : biometricBusy
    ? 'Verify fingerprint…'
    : showBiometric && hasRegisteredCredential
    ? 'Use fingerprint or PIN'
    : showBiometric
    ? 'Tap fingerprint to enable, or enter PIN'
    : 'Enter PIN'

  const isStatusError = Boolean(error) || lockoutMs > 0

  return (
    <main className="app-lock-screen" role="dialog" aria-modal="true" aria-label="WalletVibe is locked">
      <div className="app-lock-card">
        <header className="app-lock-brand">
          <svg className="app-lock-logo" viewBox="0 0 40 40" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="36" height="36" rx="9" fill="#286348" />
            <path d="M14 11H26M14 15.5H26M17.5 11L20.5 12.5L21.5 15L20.5 18L18 19.5H14.5L24 27" stroke="#ffffff" strokeWidth="1.95" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M9 30Q14.5 32.4 20 30T31 30" stroke="#bdd9c9" strokeWidth="1.15" strokeLinecap="round" />
          </svg>
          <h1 className="app-lock-title">Wallet<span>Vibe</span></h1>
          <p className={`app-lock-status${isStatusError ? ' is-error' : ''}`} role="status" aria-live="polite">
            {statusText}
          </p>
        </header>

        <div className="app-lock-controls">
          <div
            className={`app-lock-dots${shaking ? ' is-shaking' : ''}`}
            role="group"
            aria-label={`Entered ${pin.length} of ${pinLength} digits`}
            onAnimationEnd={() => setShaking(false)}
          >
            {Array.from({ length: pinLength }).map((_, idx) => (
              <span
                key={idx}
                className={`app-lock-dot${idx < pin.length ? ' is-filled' : ''}${error ? ' is-error' : ''}`}
                aria-hidden="true"
              />
            ))}
          </div>

          <div className="app-lock-keypad" role="group" aria-label="PIN keypad">
            {KEYPAD_ROWS.map((row) => row.map((digit) => (
              <button
                key={digit}
                type="button"
                className="app-lock-key"
                disabled={verifying || lockoutMs > 0 || biometricBusy}
                onClick={() => appendDigit(digit)}
              >
                {digit}
              </button>
            )))}

            {showBiometric ? (
              <button
                type="button"
                className={`app-lock-key app-lock-key-ghost app-lock-key-bio${biometricBusy ? ' is-busy' : ''}${!hasRegisteredCredential ? ' is-setup' : ''}`}
                aria-label={hasRegisteredCredential ? 'Unlock with fingerprint or device lock' : 'Enable fingerprint unlock'}
                title={hasRegisteredCredential ? 'Unlock with fingerprint' : 'Enable fingerprint unlock'}
                disabled={verifying || lockoutMs > 0 || biometricBusy}
                onClick={() => handleBiometricUnlock(false)}
              >
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4" />
                  <path d="M14 13.12c0 2.38 0 6.38-1 8.88" />
                  <path d="M17.29 21.02c.12-.6.43-2.3.5-3.02" />
                  <path d="M2 12a10 10 0 0 1 18-6" />
                  <path d="M2 16h.01" />
                  <path d="M21.8 16c.2-2 .131-5.354 0-6" />
                  <path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2" />
                  <path d="M8.65 22c.21-.66.45-1.32.57-2" />
                  <path d="M9 6.8a6 6 0 0 1 9 5.2v2" />
                </svg>
              </button>
            ) : pin.length > 0 ? (
              <button
                type="button"
                className="app-lock-key app-lock-key-ghost"
                aria-label="Clear PIN"
                disabled={verifying || lockoutMs > 0}
                onClick={clearPin}
              >
                <span className="app-lock-key-label">Clear</span>
              </button>
            ) : (
              <span className="app-lock-key-spacer" aria-hidden="true" />
            )}

            <button
              type="button"
              className="app-lock-key"
              disabled={verifying || lockoutMs > 0 || biometricBusy}
              onClick={() => appendDigit('0')}
            >
              0
            </button>

            <button
              type="button"
              className="app-lock-key app-lock-key-ghost"
              aria-label="Delete last digit"
              disabled={verifying || lockoutMs > 0 || !pin.length}
              onClick={backspace}
            >
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 6H9l-6 6 6 6h12a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2Z" />
                <path d="m12 9 6 6" />
                <path d="m18 9-6 6" />
              </svg>
            </button>
          </div>

          <button type="button" className="app-lock-forgot" onClick={handleForgotPin}>
            Forgot PIN?
          </button>
        </div>
      </div>
    </main>
  )
}
