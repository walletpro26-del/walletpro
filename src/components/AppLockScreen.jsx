import { useState, useEffect, useCallback, useRef } from 'react'
import {
  readAppLockConfig,
  getRemainingLockoutMs,
  hasRegisteredBiometricCredential,
  verifyAppLockPin,
  verifyBiometricUnlock,
} from '../utils/appLock'
import { showConfirm } from './CustomDialogModal'

const KEYPAD_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
]

let _biometricPromptInFlight = false
let _lockSessionSeq = 1
let _autoPromptedSessionSeq = 0
let _activeAbortController = null
const _biometricListeners = new Set()

function setBiometricInFlight(active) {
  _biometricPromptInFlight = Boolean(active)
  for (const listener of _biometricListeners) {
    try { listener(_biometricPromptInFlight) } catch {}
  }
}

export function cancelActiveBiometricPrompt() {
  if (_activeAbortController) {
    try { _activeAbortController.abort() } catch {}
    _activeAbortController = null
  }
  if (_biometricPromptInFlight) {
    setBiometricInFlight(false)
  }
}

export function resetBiometricAutoPromptGuard() {
  _lockSessionSeq += 1
  cancelActiveBiometricPrompt()
}

function formatCountdown(ms) {
  const totalSec = Math.max(1, Math.ceil(ms / 1000))
  const min = Math.floor(totalSec / 60)
  const sec = totalSec % 60
  return min > 0 ? `${min}:${String(sec).padStart(2, '0')}` : `${sec}s`
}

export default function AppLockScreen({ user, configVersion = 0, onUnlock, onForgotPinLogout }) {
  const [localConfigVersion, setLocalConfigVersion] = useState(0)
  void configVersion
  void localConfigVersion
  const config = readAppLockConfig(user?.uid)
  const pinLength = config?.pinLength === 6 ? 6 : 4
  const configHashKey = `${pinLength}:${config?.saltB64 || ''}:${config?.hashB64 || ''}`
  const hasRegisteredCredential = hasRegisteredBiometricCredential(config)

  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [shaking, setShaking] = useState(false)
  const [lockoutMs, setLockoutMs] = useState(() => getRemainingLockoutMs(user?.uid))
  const [biometricBusy, setBiometricBusy] = useState(() => _biometricPromptInFlight)
  const [showCancelBio, setShowCancelBio] = useState(false)
  const verifyingRef = useRef(false)
  const pinRef = useRef('')
  const onUnlockRef = useRef(onUnlock)
  const mountedRef = useRef(false)
  const promptRef = useRef(null)

  // Keep every mounted instance synchronized with module-level in-flight state
  // so handing off between boot lock and authenticated lock can never freeze the keypad.
  useEffect(() => {
    mountedRef.current = true
    const sync = (busy) => setBiometricBusy(Boolean(busy))
    _biometricListeners.add(sync)
    setBiometricBusy(_biometricPromptInFlight)
    return () => {
      mountedRef.current = false
      _biometricListeners.delete(sync)
      if (promptRef.current && _activeAbortController === promptRef.current) cancelActiveBiometricPrompt()
    }
  }, [])

  // Show a calm escape action if the browser/OS biometric prompt stalls or stays hidden.
  useEffect(() => {
    if (!biometricBusy) {
      setShowCancelBio(false)
      return
    }
    const timer = setTimeout(() => setShowCancelBio(true), 1200)
    return () => clearTimeout(timer)
  }, [biometricBusy])

  useEffect(() => {
    onUnlockRef.current = onUnlock
  }, [onUnlock])

  useEffect(() => {
    pinRef.current = ''
    setPin('')
    setError('')
  }, [configHashKey])

  useEffect(() => {
    if (!hasRegisteredCredential && promptRef.current && _activeAbortController === promptRef.current) {
      cancelActiveBiometricPrompt()
    }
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
      if (!mountedRef.current) return
      if (result.ok && !result.skipped) {
        pinRef.current = ''
        setPin('')
        onUnlockRef.current?.('pin')
        return
      }
      pinRef.current = ''
      setPin('')
      if (result.lockedOut) {
        setLockoutMs(result.remainingMs)
        setError(`Try again in ${formatCountdown(result.remainingMs)}`)
      } else if (result.configChanged) {
        setLocalConfigVersion((v) => v + 1)
        setError('Your App Lock settings changed. Enter your current PIN.')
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
  }, [user?.uid, lockoutMs, triggerShake])

  const appendDigit = useCallback((digit) => {
    if (verifyingRef.current || lockoutMs > 0) return
    if (_biometricPromptInFlight) cancelActiveBiometricPrompt()
    if (pinRef.current.length >= pinLength) return
    const next = pinRef.current + digit
    pinRef.current = next
    setError('')
    setPin(next)
    if (next.length === pinLength) {
      submitPin(next)
    }
  }, [pinLength, lockoutMs, submitPin])

  const backspace = useCallback(() => {
    if (verifyingRef.current || lockoutMs > 0) return
    if (_biometricPromptInFlight) cancelActiveBiometricPrompt()
    const next = pinRef.current.slice(0, -1)
    pinRef.current = next
    setError('')
    setPin(next)
  }, [lockoutMs])

  const clearPin = useCallback(() => {
    if (verifyingRef.current || lockoutMs > 0) return
    if (_biometricPromptInFlight) cancelActiveBiometricPrompt()
    pinRef.current = ''
    setPin('')
    setError('')
  }, [lockoutMs])

  const handleBiometricUnlock = useCallback(async () => {
    if (!hasRegisteredCredential || !user?.uid || lockoutMs > 0 || verifyingRef.current || _biometricPromptInFlight) return
    const controller = new AbortController()
    promptRef.current = controller
    _activeAbortController = controller
    setBiometricInFlight(true)
    setError('')
    try {
      const result = await verifyBiometricUnlock(user.uid, { signal: controller.signal })
      if (controller.signal.aborted || !mountedRef.current) return
      if (result.ok) {
        pinRef.current = ''
        setPin('')
        onUnlockRef.current?.('biometric')
      } else if (result.stale) {
        setLocalConfigVersion((v) => v + 1)
        setError('Enter your PIN, then set up device unlock again in Settings.')
      } else if (result.lockedOut) {
        setLockoutMs(getRemainingLockoutMs(user.uid))
      } else if (result.transient) {
        setError('Device verification is busy. Try again or enter your PIN.')
      } else if (result.unavailable) {
        setError('Device verification is unavailable. Enter your PIN.')
      } else if (!result.cancelled) {
        setError('Device verification failed. Try again or enter your PIN.')
      }
    } catch {
      if (!controller.signal.aborted && mountedRef.current) setError('Could not verify your device. Enter your PIN.')
    } finally {
      if (promptRef.current === controller) promptRef.current = null
      if (_activeAbortController === controller) {
        _activeAbortController = null
        setBiometricInFlight(false)
      }
    }
  }, [hasRegisteredCredential, user?.uid, lockoutMs])

  // Auto-prompt once per lock session immediately on mount when a credential is registered.
  // Session-scoped guarding prevents duplicate prompts even across auth/boot handoffs.
  useEffect(() => {
    if (!hasRegisteredCredential || _autoPromptedSessionSeq === _lockSessionSeq || lockoutMs > 0 || localConfigVersion > 0) return
    const sessionAtEffect = _lockSessionSeq
    let disposed = false
    const trigger = () => queueMicrotask(() => {
      if (disposed || _lockSessionSeq !== sessionAtEffect || _autoPromptedSessionSeq === sessionAtEffect ||
          pinRef.current.length > 0 || verifyingRef.current || _biometricPromptInFlight) return
      _autoPromptedSessionSeq = sessionAtEffect
      handleBiometricUnlock()
    })
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        document.removeEventListener('visibilitychange', onVisible)
        trigger()
      }
    }
    if (document.visibilityState === 'visible') trigger()
    else document.addEventListener('visibilitychange', onVisible)
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [hasRegisteredCredential, lockoutMs, localConfigVersion, handleBiometricUnlock])

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey || document.querySelector('[role="alertdialog"]')) return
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
    cancelActiveBiometricPrompt()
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
    ? 'Waiting for device verification…'
    : hasRegisteredCredential
    ? 'Use device unlock or enter your WalletVibe PIN'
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
          {biometricBusy && showCancelBio && (
            <button
              type="button"
              className="app-lock-cancel-bio"
              onClick={() => {
                cancelActiveBiometricPrompt()
                setError('')
              }}
            >
              Use PIN instead
            </button>
          )}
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
                disabled={verifying || lockoutMs > 0}
                onClick={() => appendDigit(digit)}
              >
                {digit}
              </button>
            )))}

            {hasRegisteredCredential && pin.length === 0 ? (
              <button
                type="button"
                className={`app-lock-key app-lock-key-ghost app-lock-key-bio${biometricBusy ? ' is-busy' : ''}`}
                aria-label="Unlock with device verification"
                title="Unlock with device verification"
                disabled={verifying || lockoutMs > 0 || biometricBusy}
                onClick={handleBiometricUnlock}
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 22s7-3.5 7-10V5l-7-3-7 3v7c0 6.5 7 10 7 10Z" />
                  <path d="m9 12 2 2 4-4" />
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
              disabled={verifying || lockoutMs > 0}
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
