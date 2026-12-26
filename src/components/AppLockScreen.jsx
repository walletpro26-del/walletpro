import { useState, useEffect, useCallback, useRef } from 'react'
import {
  readAppLockConfig,
  getRemainingLockoutMs,
  verifyAppLockPin,
  verifyBiometricUnlock,
} from '../utils/appLock'
import { showConfirm } from './CustomDialogModal'

const KEYPAD_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
]

function formatCountdown(ms) {
  const totalSec = Math.max(1, Math.ceil(ms / 1000))
  const min = Math.floor(totalSec / 60)
  const sec = totalSec % 60
  return min > 0 ? `${min}:${String(sec).padStart(2, '0')}` : `${sec}s`
}

export default function AppLockScreen({ user, onUnlock, onForgotPinLogout, onBiometricPromptChange }) {
  const config = readAppLockConfig(user?.uid)
  const pinLength = config?.pinLength === 6 ? 6 : 4
  const biometricEnabled = Boolean(config?.biometricEnabled && config?.credentialIdB64)

  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [shaking, setShaking] = useState(false)
  const [lockoutMs, setLockoutMs] = useState(() => getRemainingLockoutMs(user?.uid))
  const [biometricBusy, setBiometricBusy] = useState(false)
  const autoPromptedRef = useRef(false)
  const verifyingRef = useRef(false)
  const pinRef = useRef('')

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
        setError(`Too many attempts. Try again in ${formatCountdown(result.remainingMs)}.`)
      } else {
        setError(result.failedAttempts >= 3
          ? `Incorrect PIN (${5 - Math.min(result.failedAttempts, 5)} left before cooldown)`
          : 'Incorrect PIN. Please try again.')
      }
      triggerShake()
    } catch {
      pinRef.current = ''
      setPin('')
      setError('Could not verify PIN right now.')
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

  const handleBiometricUnlock = useCallback(async () => {
    if (!biometricEnabled || !user?.uid || biometricBusy || lockoutMs > 0) return
    setBiometricBusy(true)
    setError('')
    onBiometricPromptChange?.(true)
    try {
      const result = await verifyBiometricUnlock(user.uid)
      if (result.ok) {
        pinRef.current = ''
        setPin('')
        onUnlock?.()
      } else if (!result.cancelled && result.unavailable) {
        setError('Biometric unlock is unavailable here. Enter your PIN.')
      }
    } finally {
      onBiometricPromptChange?.(false)
      setBiometricBusy(false)
    }
  }, [biometricEnabled, user?.uid, biometricBusy, lockoutMs, onUnlock, onBiometricPromptChange])

  useEffect(() => {
    if (!biometricEnabled || autoPromptedRef.current || lockoutMs > 0) return
    autoPromptedRef.current = true
    const timer = setTimeout(() => {
      handleBiometricUnlock()
    }, 300)
    return () => clearTimeout(timer)
  }, [biometricEnabled, lockoutMs, handleBiometricUnlock])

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
        pinRef.current = ''
        setPin('')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [appendDigit, backspace])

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

  return (
    <main className="app-lock-screen" role="dialog" aria-modal="true" aria-label="WalletVibe is locked">
      <div className="app-lock-card">
        <header className="app-lock-brand">
          <svg className="app-lock-logo" viewBox="0 0 64 64" fill="none" aria-hidden="true">
            <circle cx="32" cy="32" r="30" fill="#286348" fillOpacity="0.16" />
            <circle cx="32" cy="32" r="24.5" fill="#286348" fillOpacity="0.24" />
            <circle cx="32" cy="32" r="22.5" stroke="#b7d7c4" strokeOpacity="0.3" strokeWidth="0.45" />
            <rect x="14" y="15" width="36" height="36" rx="8" fill="#0c120f" fillOpacity="0.34" />
            <g transform="translate(12 12)">
              <rect x="2" y="2" width="36" height="36" rx="8" fill="#286348" />
              <rect x="2.35" y="2.35" width="35.3" height="35.3" rx="7.65" stroke="#ffffff" strokeOpacity="0.16" strokeWidth="0.55" />
              <path d="M14 11H26M14 15.5H26M17.5 11L20.5 12.5L21.5 15L20.5 18L18 19.5H14.5L24 27" stroke="#ffffff" strokeWidth="1.95" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M9 30Q14.5 32.4 20 30T31 30" stroke="#bdd9c9" strokeWidth="1.15" strokeLinecap="round" />
            </g>
          </svg>
          <h1 className="app-lock-title">Wallet<span>Vibe</span></h1>
          <div className="app-lock-badge">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
            <span>Secured</span>
          </div>
          <p className="app-lock-subtitle">
            {lockoutMs > 0
              ? `Locked for ${formatCountdown(lockoutMs)}`
              : verifying
              ? 'Verifying PIN…'
              : biometricBusy
              ? 'Waiting for fingerprint…'
              : `Enter your ${pinLength}-digit PIN to unlock`}
          </p>
          <div className="app-lock-status" role="status" aria-live="polite">
            {error || (user?.email ? `Signed in as ${user.email}` : '')}
          </div>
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

            <button
              type="button"
              className="app-lock-key app-lock-key-ghost"
              aria-label={biometricEnabled ? 'Unlock with fingerprint or device lock' : 'Clear PIN'}
              disabled={verifying || lockoutMs > 0 || (!biometricEnabled && !pin.length)}
              onClick={() => {
                if (biometricEnabled) handleBiometricUnlock()
                else { pinRef.current = ''; setPin(''); setError('') }
              }}
            >
              {biometricEnabled ? (
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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
              ) : (
                <span className="app-lock-key-label">Clear</span>
              )}
            </button>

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
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 6H9l-6 6 6 6h12a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2Z" />
                <path d="m12 9 6 6" />
                <path d="m18 9-6 6" />
              </svg>
            </button>
          </div>

          <button type="button" className="app-lock-forgot" onClick={handleForgotPin}>
            Forgot PIN? Sign out
          </button>
        </div>
      </div>
    </main>
  )
}
