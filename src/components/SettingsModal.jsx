import useToolDialog from './useToolDialog'
import AppSelect from './AppSelect.jsx'
import { loadSnapshot, clearUserCache } from '../api/localCache'
import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { isAdminEmail } from '../api/subscription'
import { extractValidGeminiKeys } from '../api/pdfExtractor'
import { checkIsPwaInstalled, checkIsStandaloneMode, useAndroidApkUrl } from './InstallBanner'
import { findAndroidUpdate, installedAndroidVersionCode, rememberAndroidDownload } from '../utils/androidRelease'
import { requestNotificationPermission } from '../utils/notification'
import { formatUserFriendlyError } from '../utils/userFriendlyError'
import { showConfirm, showAlert } from './CustomDialogModal'
import {
  AUTO_LOCK_OPTIONS,
  clearAppLock,
  getBiometricModeForConfig,
  hasRegisteredBiometricCredential,
  isBiometricAllowedForConfig,
  isFaceLockAllowedForConfig,
  isFingerprintAllowedForConfig,
  isPlatformBiometricAvailable,
  isValidPinFormat,
  readAppLockConfig,
  registerBiometricUnlock,
  saveBiometricCredential,
  setAppLockEnabled,
  setupAppLockPin,
  updateAppLockPreferences,
  verifyAppLockPin,
  verifyBiometricUnlock,
} from '../utils/appLock'
import { pushCloudAppLock, resetCloudAppLock } from '../api/appLockSync'
import {
  BREAKDOWN_VIZ_OPTIONS,
  readAllDefaultVizModes,
  saveDefaultVizMode,
} from './StatBreakdownViz'
import {
  buildRankedPaymentModeOptions,
  readDefaultPaymentMode,
  saveDefaultPaymentMode,
} from '../utils/paymentModes'

export default function SettingsModal({ auth, subscription, paymentModeCounts = {}, onClose, onSave, onMigrate, onLockNow, onLockChanged, onBiometricPromptChange }) {
  const dialogRef = useToolDialog(onClose)
  const [theme, setTheme] = useState(localStorage.getItem('wv_theme') || localStorage.getItem('wp_theme') || 'light')
  const [currency, setCurrency] = useState(localStorage.getItem('wv_currency') || localStorage.getItem('wp_currency') || '₹')
  const [startScreen, setStartScreen] = useState(localStorage.getItem('wv_startScreen') || localStorage.getItem('wp_startScreen') || 'expense')
  const [defaultPaymentMode, setDefaultPaymentMode] = useState(() => readDefaultPaymentMode())
  const [defaultCharts, setDefaultCharts] = useState(() => readAllDefaultVizModes())
  const [gasUrl, setGasUrl] = useState(localStorage.getItem('wv_gas_url') || localStorage.getItem('wp_gas_url') || import.meta.env.VITE_GAS_URL || '')
  const [geminiApiKey, setGeminiApiKey] = useState(
    localStorage.getItem('wv_custom_gemini_api_keys') || localStorage.getItem('wv_custom_gemini_api_key') || ''
  )

  const isAdmin = subscription?.isAdmin || isAdminEmail(auth?.email)

  // Confirmations
  const [confirmStep, setConfirmStep] = useState(0)
  const confirmationRef = useToolDialog(() => setConfirmStep(0), confirmStep > 0)
  const [confirmInput, setConfirmInput] = useState('')
  const [androidCheckState, setAndroidCheckState] = useState({ status: 'idle', release: null })
  const [notifPermission, setNotifPermission] = useState(() => (typeof window !== 'undefined' && 'Notification' in window) ? Notification.permission : 'unsupported')
  const [lockConfig, setLockConfig] = useState(() => readAppLockConfig(auth?.uid))
  const [biometricAvailable, setBiometricAvailable] = useState(false)
  const [biometricChecked, setBiometricChecked] = useState(false)
  const [lockMode, setLockMode] = useState('') // '' | 'setup' | 'change' | 'disable' | 'remove'
  const [lockPinLength, setLockPinLength] = useState(4)
  const [currentPin, setCurrentPin] = useState('')
  const [newPin, setNewPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [lockError, setLockError] = useState('')
  const [lockSuccess, setLockSuccess] = useState('')
  const [lockBusy, setLockBusy] = useState(false)

  useEffect(() => {
    let active = true
    isPlatformBiometricAvailable().then((ok) => {
      if (active) {
        setBiometricAvailable(ok)
        setBiometricChecked(true)
      }
    })
    return () => { active = false }
  }, [])

  function resetLockFlow() {
    setLockMode('')
    setCurrentPin('')
    setNewPin('')
    setConfirmPin('')
    setLockError('')
  }

  function handleToggleLockScreen() {
    if (!auth?.uid || lockBusy) return
    setLockError('')
    setLockSuccess('')
    if (lockConfig?.enabled) {
      resetLockFlow()
      setLockMode('disable')
      return
    }
    if (lockConfig?.hashB64) {
      const next = setAppLockEnabled(auth.uid, true)
      setLockConfig(next)
      pushCloudAppLock(auth.uid, next).catch(() => {})
      onLockChanged?.()
      resetLockFlow()
      setLockSuccess('Lock screen enabled across your devices.')
      return
    }
    resetLockFlow()
    setLockPinLength(4)
    setLockMode('setup')
  }

  async function applyVerifiedDisable(removePin = false) {
    if (!auth?.uid) return
    if (removePin) {
      clearAppLock(auth.uid)
      setLockConfig(null)
      resetCloudAppLock(auth.uid, { timeoutMs: 0 }).catch(() => {})
      onLockChanged?.()
      resetLockFlow()
      setLockSuccess('Lock screen disabled and PIN removed across your devices.')
    } else {
      const next = setAppLockEnabled(auth.uid, false)
      setLockConfig(next)
      pushCloudAppLock(auth.uid, next).catch(() => {})
      onLockChanged?.()
      resetLockFlow()
      setLockSuccess('Lock screen disabled across your devices. Toggle it back on anytime.')
    }
  }

  async function handleBiometricDisable(removePin = false) {
    if (!auth?.uid || !lockConfig?.biometricEnabled || lockBusy) return
    setLockError('')
    setLockSuccess('')
    setLockBusy(true)
    onBiometricPromptChange?.(true)
    try {
      const result = await verifyBiometricUnlock(auth.uid)
      if (result.ok) {
        await applyVerifiedDisable(removePin)
      } else if (!result.cancelled) {
        setLockError('Fingerprint verification unavailable. Enter your PIN instead.')
      }
    } finally {
      onBiometricPromptChange?.(false)
      setLockBusy(false)
    }
  }

  async function handleConfirmLockFlow(removePinOverride) {
    if (!auth?.uid || lockBusy) return
    setLockError('')
    setLockSuccess('')
    setLockBusy(true)
    try {
      if (lockMode === 'disable' || lockMode === 'remove') {
        const res = await verifyAppLockPin(auth.uid, currentPin)
        if (!res.ok) {
          setLockError(res.lockedOut ? 'Too many wrong attempts. Please wait and try again.' : 'Incorrect current PIN.')
          return
        }
        await applyVerifiedDisable(Boolean(removePinOverride || lockMode === 'remove'))
        return
      }

      if (lockMode === 'change') {
        const res = await verifyAppLockPin(auth.uid, currentPin)
        if (!res.ok) {
          setLockError(res.lockedOut ? 'Too many wrong attempts. Please wait and try again.' : 'Incorrect current PIN.')
          return
        }
      }

      if (!isValidPinFormat(newPin, lockPinLength)) {
        setLockError(`Enter a ${lockPinLength}-digit numeric PIN.`)
        return
      }
      if (newPin !== confirmPin) {
        setLockError('PINs do not match.')
        return
      }

      let credentialIdB64 = lockMode === 'change' ? (lockConfig?.credentialIdB64 || '') : ''
      let rpId = lockMode === 'change' ? (lockConfig?.rpId || '') : ''
      let credentialTransports = lockMode === 'change' ? (lockConfig?.credentialTransports || []) : []
      let biometricEnabled = Boolean(lockMode === 'change' ? lockConfig?.biometricEnabled : false)
      let biometricDeferred = false
      let biometricDeferredErr = ''
      if (lockMode === 'setup' && biometricAvailable) {
        onBiometricPromptChange?.(true)
        try {
          const bio = await registerBiometricUnlock(auth, { skipAvailabilityCheck: true })
          credentialIdB64 = bio.credentialIdB64
          rpId = bio.rpId
          credentialTransports = bio.transports || ['internal']
          biometricEnabled = true
        } catch (bioErr) {
          biometricDeferred = true
          if (bioErr?.name && bioErr.name !== 'NotAllowedError' && bioErr.name !== 'AbortError') {
            biometricDeferredErr = bioErr.name
          }
        } finally {
          onBiometricPromptChange?.(false)
        }
      }

      const saved = await setupAppLockPin({
        uid: auth.uid,
        pin: newPin,
        autoLockMs: lockConfig?.autoLockMs,
        biometricEnabled,
        biometricDisabled: lockMode === 'setup' ? false : lockConfig?.biometricDisabled,
        credentialIdB64,
        rpId,
      })
      if (biometricEnabled && credentialIdB64) {
        const withTransports = saveBiometricCredential(auth.uid, {
          credentialIdB64,
          rpId,
          transports: credentialTransports,
        })
        setLockConfig(withTransports || saved)
      } else {
        setLockConfig(saved)
      }
      pushCloudAppLock(auth.uid, saved).catch(() => {})
      onLockChanged?.()
      resetLockFlow()
      setLockSuccess(
        lockMode === 'change'
          ? 'PIN updated across your devices.'
          : biometricEnabled
          ? 'App Lock enabled (PIN & fingerprint) across your devices.'
          : biometricDeferredErr
          ? `PIN enabled. Fingerprint setup returned ${biometricDeferredErr}; tap Enable now in Settings or the fingerprint icon on the lock screen.`
          : biometricDeferred
          ? 'PIN enabled across your devices. Tap Enable now in Settings or the fingerprint icon on the lock screen.'
          : 'App Lock enabled across your devices.'
      )
    } catch (err) {
      setLockError(formatUserFriendlyError(err, 'Could not update App Lock settings.'))
    } finally {
      setLockBusy(false)
    }
  }

  async function handleEnrollBiometricNow() {
    if (!auth?.uid || !lockConfig?.enabled || lockBusy) return
    setLockError('')
    setLockSuccess('')
    setLockBusy(true)
    onBiometricPromptChange?.(true)
    try {
      const bio = await registerBiometricUnlock(auth, { skipAvailabilityCheck: true })
      const next = saveBiometricCredential(auth.uid, bio)
      setLockConfig(next)
      pushCloudAppLock(auth.uid, next).catch(() => {})
      onLockChanged?.()
      setLockSuccess('Fingerprint / device lock is active on this device.')
    } catch (bioErr) {
      if (bioErr?.name === 'NotAllowedError' || bioErr?.name === 'AbortError') {
        setLockError('Fingerprint setup was cancelled. Tap Enable now to try again.')
      } else {
        setLockError(formatUserFriendlyError(bioErr, 'Could not enable fingerprint unlock on this device.'))
      }
    } finally {
      onBiometricPromptChange?.(false)
      setLockBusy(false)
    }
  }

  async function handleToggleBiometricModality(modality) {
    if (!auth?.uid || !lockConfig?.enabled || lockBusy) return
    const isFingerprint = modality === 'fingerprint'
    const label = isFingerprint ? 'Fingerprint lock' : 'Face lock'
    const flagKey = isFingerprint ? 'fingerprintDisabled' : 'faceLockDisabled'
    const currentlyAllowed = isFingerprint
      ? isFingerprintAllowedForConfig(lockConfig)
      : isFaceLockAllowedForConfig(lockConfig)
    const otherCurrentlyAllowed = isFingerprint
      ? isFaceLockAllowedForConfig(lockConfig)
      : isFingerprintAllowedForConfig(lockConfig)

    setLockError('')
    setLockSuccess('')
    setLockBusy(true)
    try {
      if (currentlyAllowed) {
        const next = updateAppLockPreferences(auth.uid, { [flagKey]: true })
        setLockConfig(next)
        pushCloudAppLock(auth.uid, next).catch(() => {})
        onLockChanged?.()
        setLockSuccess(
          otherCurrentlyAllowed
            ? `${label} turned off in WalletVibe. Note: your browser/OS shares one biometric prompt until you disable that sensor in device Settings.`
            : `${label} turned off · PIN only.`
        )
      } else {
        if (!isBiometricAllowedForConfig(lockConfig) && biometricAvailable) {
          onBiometricPromptChange?.(true)
          try {
            const bio = await registerBiometricUnlock(auth, { skipAvailabilityCheck: true })
            const unflagged = updateAppLockPreferences(auth.uid, { [flagKey]: false })
            const next = saveBiometricCredential(auth.uid, bio) || unflagged
            setLockConfig(next)
            pushCloudAppLock(auth.uid, next).catch(() => {})
            onLockChanged?.()
            setLockSuccess(`${label} enabled.`)
          } catch (bioErr) {
            if (bioErr?.name === 'NotAllowedError' || bioErr?.name === 'AbortError') {
              const next = updateAppLockPreferences(auth.uid, { [flagKey]: false })
              setLockConfig(next)
              pushCloudAppLock(auth.uid, next).catch(() => {})
              onLockChanged?.()
              setLockSuccess(`${label} enabled. Tap Enable now or the icon on the lock screen to verify.`)
            } else {
              throw bioErr
            }
          } finally {
            onBiometricPromptChange?.(false)
          }
        } else {
          const next = updateAppLockPreferences(auth.uid, { [flagKey]: false })
          setLockConfig(next)
          pushCloudAppLock(auth.uid, next).catch(() => {})
          onLockChanged?.()
          setLockSuccess(`${label} enabled.`)
        }
      }
    } catch (err) {
      setLockError(formatUserFriendlyError(err, `Could not update ${label.toLowerCase()}.`))
    } finally {
      setLockBusy(false)
    }
  }

  function handleAutoLockChange(value) {
    if (!auth?.uid || !lockConfig?.enabled) return
    const next = updateAppLockPreferences(auth.uid, { autoLockMs: Number(value) })
    setLockConfig(next)
    pushCloudAppLock(auth.uid, next).catch(() => {})
    onLockChanged?.()
  }

  function handleSave() {
    localStorage.setItem('wv_theme', theme)
    localStorage.setItem('wv_currency', currency)
    if (startScreen !== (localStorage.getItem('wv_startScreen') || localStorage.getItem('wp_startScreen') || 'expense')) {
      localStorage.removeItem('wv_last_active_tab')
    }
    localStorage.setItem('wv_startScreen', startScreen)
    saveDefaultPaymentMode(defaultPaymentMode)
    Object.entries(defaultCharts).forEach(([scope, mode]) => {
      saveDefaultVizMode(scope, mode)
    })
    localStorage.setItem('wv_gas_url', gasUrl)
    if (geminiApiKey.trim()) {
      localStorage.setItem('wv_custom_gemini_api_keys', geminiApiKey.trim())
      localStorage.setItem('wv_custom_gemini_api_key', geminiApiKey.trim())
    } else {
      localStorage.removeItem('wv_custom_gemini_api_keys')
      localStorage.removeItem('wv_custom_gemini_api_key')
    }
    document.documentElement.setAttribute('data-theme', theme)
    onSave?.({ theme, currency, startScreen, defaultPaymentMode, gasUrl, geminiApiKey })
    onClose()
  }

  async function handleClearCache() {
    const confirmed = await showConfirm({
      title: 'Clear Local Cache',
      message: 'Clear this account’s cached records and reload? Pending offline entries and preferences are retained. Cloud records will re-sync.',
      confirmText: 'Clear Cache & Reload',
      cancelText: 'Cancel',
      variant: 'danger',
      icon: '🧹',
    })
    if (!confirmed) return
    clearUserCache(auth?.uid)
    location.reload()
  }

  function handleExportBackup() {
    try {
      const exp = loadSnapshot('expenses', auth?.uid) || []
      const lend = loadSnapshot('lending', auth?.uid) || []
      const bank = loadSnapshot('bank', auth?.uid) || []

      const backupData = {
        app: 'WalletVibe',
        version: '1.0.0',
        exportDate: new Date().toISOString(),
        user: auth?.email || 'user',
        data: {
          expenses: exp,
          lending: lend,
          bankTransactions: bank,
        }
      }

      const jsonStr = JSON.stringify(backupData, null, 2)
      const blob = new Blob([jsonStr], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `WalletVibe_Backup_${new Date().toISOString().slice(0, 10)}.json`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
    } catch (err) {
      showAlert({
        title: 'Export Failed',
        message: formatUserFriendlyError(err, 'Could not export the cached records.'),
        icon: '⚠️',
        variant: 'danger',
      })
    }
  }

  const isInstalled = checkIsPwaInstalled()
  const apk = useAndroidApkUrl(!checkIsStandaloneMode())
  const keyCount = extractValidGeminiKeys(geminiApiKey).length

  async function handleCheckAndroidUpdate() {
    if (!installedAndroidVersionCode) return
    setAndroidCheckState({ status: 'checking', release: null })
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 6000)
    try {
      const release = await findAndroidUpdate(installedAndroidVersionCode, controller.signal)
      setAndroidCheckState({ status: release ? 'available' : 'current', release })
    } catch {
      setAndroidCheckState({ status: 'unavailable', release: null })
    } finally {
      clearTimeout(timeout)
    }
  }

  async function handleEnableNotifications() {
    const result = await requestNotificationPermission()
    setNotifPermission(result)
  }

  async function showInstallHelp() {
    await showAlert({
      title: 'Install WalletVibe',
      message: 'Use Install app or Add to Home Screen from your browser menu.',
      icon: 'fa-download',
    })
    onClose()
  }

  function beginMigration() {
    if (!gasUrl.trim()) {
      showAlert({
        title: 'Missing URL',
        message: 'Enter a Google Apps Script deployment URL first.',
        variant: 'warning',
      })
      return
    }
    setConfirmInput('')
    setConfirmStep(1)
  }

  return createPortal(
    <div className="modal-overlay drawer-overlay" style={{ zIndex: 130 }}>
      <div className="modal-backdrop" onClick={onClose} />
      <section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="settings-title"
        className="modal-container tool-dialog settings-dialog">
        <div className="tool-dialog-header">
          <h3 id="settings-title">Settings</h3>
          <button type="button" aria-label="Close settings" onClick={onClose}>×</button>
        </div>
        <form className="settings-form" onSubmit={event => { event.preventDefault(); handleSave() }}>
          <div className="settings-body modal-body custom-scrollbar">
            <section className="settings-group" aria-labelledby="settings-preferences">
              <h4 id="settings-preferences">Preferences</h4>
              <div className="settings-row">
                <span id="settings-theme-label">Theme</span>
                <AppSelect ariaLabelledBy="settings-theme-label" value={theme} onChange={setTheme} align="end" minWidth={148}>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                  <option value="midnight">Midnight</option>
                  <option value="forest">Forest</option>
                </AppSelect>
              </div>
              <div className="settings-row">
                <span id="settings-currency-label">Currency</span>
                <AppSelect ariaLabelledBy="settings-currency-label" value={currency} onChange={setCurrency} align="end" minWidth={148}>
                  <option value="₹">Rupee (₹)</option>
                  <option value="$">Dollar ($)</option>
                  <option value="€">Euro (€)</option>
                  <option value="£">Pound (£)</option>
                  <option value="¥">Yen (¥)</option>
                </AppSelect>
              </div>
              <div className="settings-row">
                <span id="settings-start-label">Start screen</span>
                <AppSelect ariaLabelledBy="settings-start-label" value={startScreen} onChange={setStartScreen} align="end" minWidth={148}>
                  <option value="expense">Expenses</option>
                  <option value="lending">Lend / Borrow</option>
                  <option value="bank">Bank History</option>
                  <option value="reports">Reports</option>
                </AppSelect>
              </div>
              <div className="settings-row">
                <span id="settings-paymode-label">Default payment type</span>
                <AppSelect
                  ariaLabelledBy="settings-paymode-label"
                  value={defaultPaymentMode}
                  onChange={setDefaultPaymentMode}
                  options={buildRankedPaymentModeOptions(paymentModeCounts, [], defaultPaymentMode)}
                  searchable
                  align="end"
                  minWidth={172}
                />
              </div>
            </section>

            <section className="settings-group" aria-labelledby="settings-default-charts">
              <h4 id="settings-default-charts">Default charts</h4>
              {[
                { scope: 'expense', label: 'Expenses' },
                { scope: 'lending', label: 'Lend / Borrow' },
                { scope: 'bank', label: 'Bank History' },
                { scope: 'reports', label: 'Reports' },
                { scope: 'drawer', label: 'Detail drawers' },
              ].map(({ scope, label }) => (
                <div key={scope} className="settings-row">
                  <span id={`settings-chart-${scope}-label`}>{label}</span>
                  <AppSelect
                    ariaLabelledBy={`settings-chart-${scope}-label`}
                    value={defaultCharts[scope]}
                    onChange={(val) => setDefaultCharts((prev) => ({ ...prev, [scope]: val }))}
                    align="end"
                    minWidth={158}
                    options={BREAKDOWN_VIZ_OPTIONS.map((opt) => ({ value: opt.id, label: opt.label }))}
                  />
                </div>
              ))}
            </section>

            <section className="settings-group" aria-labelledby="settings-security">
              <h4 id="settings-security">App lock &amp; security</h4>
              <div className="settings-row">
                <div className="settings-row-copy">
                  <span>Lock screen</span>
                  <small className="settings-row-hint">
                    {lockConfig?.enabled
                      ? `Enabled (${lockConfig.pinLength}-digit PIN${
                          biometricAvailable && isBiometricAllowedForConfig(lockConfig)
                            ? getBiometricModeForConfig(lockConfig) === 'face'
                              ? ' & face lock'
                              : getBiometricModeForConfig(lockConfig) === 'fingerprint'
                              ? ' & fingerprint'
                              : ' & biometrics'
                            : ''
                        })`
                      : lockConfig?.hashB64
                      ? 'Disabled · saved PIN ready to re-enable'
                      : biometricAvailable
                      ? 'Protect WalletVibe with PIN & biometrics'
                      : 'Protect WalletVibe with a PIN'}
                  </small>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(lockConfig?.enabled)}
                  aria-label={lockConfig?.enabled ? 'Disable lock screen' : 'Enable lock screen'}
                  className={`settings-switch${lockConfig?.enabled ? ' is-on' : ''}`}
                  disabled={lockBusy}
                  onClick={handleToggleLockScreen}
                >
                  <span className="settings-switch-thumb" aria-hidden="true" />
                </button>
              </div>

              {lockConfig?.enabled && !lockMode && (() => {
                const fpAllowed = isFingerprintAllowedForConfig(lockConfig)
                const faceAllowed = isFaceLockAllowedForConfig(lockConfig)
                const anyBioAllowed = isBiometricAllowedForConfig(lockConfig)
                const bioMode = getBiometricModeForConfig(lockConfig)
                const credReady = hasRegisteredBiometricCredential(lockConfig)
                const needsEnroll = biometricAvailable && anyBioAllowed && !credReady
                const sharedHint = !anyBioAllowed
                  ? 'Off · PIN only'
                  : credReady
                  ? 'Active alongside PIN'
                  : biometricAvailable
                  ? 'Not yet verified on this device'
                  : biometricChecked
                  ? 'No biometric sensor detected in this browser'
                  : 'Checking device sensor…'
                return (
                  <>
                    <div className="settings-row">
                      <span>Quick action</span>
                      <button type="button" onClick={() => { onClose(); onLockNow?.() }}>Lock now</button>
                    </div>
                    <div className="settings-row">
                      <span id="settings-autolock-label">Auto-lock</span>
                      <AppSelect ariaLabelledBy="settings-autolock-label" value={lockConfig.autoLockMs} onChange={handleAutoLockChange} align="end" minWidth={154}>
                        {AUTO_LOCK_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                      </AppSelect>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <span>Fingerprint lock</span>
                        <small className="settings-row-hint">
                          {fpAllowed ? sharedHint : 'Off'}
                        </small>
                      </div>
                      <div className="settings-action-group">
                        {needsEnroll && fpAllowed && (
                          <button type="button" disabled={lockBusy} onClick={handleEnrollBiometricNow}>
                            Enable now
                          </button>
                        )}
                        <button
                          type="button"
                          role="switch"
                          aria-checked={fpAllowed}
                          aria-label={fpAllowed ? 'Disable fingerprint lock' : 'Enable fingerprint lock'}
                          className={`settings-switch${fpAllowed ? ' is-on' : ''}`}
                          disabled={lockBusy}
                          onClick={() => handleToggleBiometricModality('fingerprint')}
                        >
                          <span className="settings-switch-thumb" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <span>Face lock</span>
                        <small className="settings-row-hint">
                          {faceAllowed ? sharedHint : 'Off'}
                        </small>
                      </div>
                      <div className="settings-action-group">
                        {needsEnroll && !fpAllowed && faceAllowed && (
                          <button type="button" disabled={lockBusy} onClick={handleEnrollBiometricNow}>
                            Enable now
                          </button>
                        )}
                        <button
                          type="button"
                          role="switch"
                          aria-checked={faceAllowed}
                          aria-label={faceAllowed ? 'Disable face lock' : 'Enable face lock'}
                          className={`settings-switch${faceAllowed ? ' is-on' : ''}`}
                          disabled={lockBusy}
                          onClick={() => handleToggleBiometricModality('face')}
                        >
                          <span className="settings-switch-thumb" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                    {(bioMode === 'fingerprint' || bioMode === 'face') && (
                      <p className="settings-lock-os-note" role="note">
                        Your browser/OS uses a single shared biometric prompt for both sensors. To restrict WalletVibe strictly to {bioMode === 'fingerprint' ? 'Fingerprint' : 'Face lock'} only, turn off the other sensor in your device&apos;s <strong>Settings → Security → Device unlock</strong>. Turn both off here for PIN only.
                      </p>
                    )}
                    <div className="settings-row">
                      <span>Manage PIN</span>
                      <div className="settings-action-group" role="group" aria-label="Manage PIN">
                        <button type="button" onClick={() => { resetLockFlow(); setLockSuccess(''); setLockPinLength(lockConfig.pinLength || 4); setLockMode('change') }}>Change PIN</button>
                        <button type="button" className="settings-danger" onClick={() => { resetLockFlow(); setLockSuccess(''); setLockMode('remove') }}>Remove PIN</button>
                      </div>
                    </div>
                  </>
                )
              })()}

              {!lockConfig?.enabled && lockConfig?.hashB64 && !lockMode && (
                <div className="settings-row">
                  <span>Saved PIN</span>
                  <div className="settings-action-group" role="group" aria-label="Saved PIN actions">
                    <button type="button" onClick={() => { resetLockFlow(); setLockSuccess(''); setLockPinLength(lockConfig.pinLength || 4); setLockMode('change') }}>Change PIN</button>
                    <button type="button" className="settings-danger" onClick={() => { resetLockFlow(); setLockSuccess(''); setLockMode('remove') }}>Remove PIN</button>
                  </div>
                </div>
              )}

              {lockMode && (
                <div className="settings-lock-panel">
                  <div className="settings-lock-panel-head">
                    <strong>
                      {lockMode === 'setup'
                        ? 'Create App Lock PIN'
                        : lockMode === 'change'
                        ? 'Change App Lock PIN'
                        : lockMode === 'remove'
                        ? 'Remove App Lock PIN'
                        : 'Disable lock screen'}
                    </strong>
                    <button type="button" className="settings-lock-cancel" onClick={resetLockFlow}>Cancel</button>
                  </div>

                  {(lockMode === 'setup' || lockMode === 'change') && (
                    <div className="settings-lock-length" role="group" aria-label="PIN length">
                      {[4, 6].map((len) => (
                        <button
                          key={len}
                          type="button"
                          className={lockPinLength === len ? 'is-active' : ''}
                          onClick={() => { setLockPinLength(len); setNewPin(''); setConfirmPin(''); setLockError('') }}
                        >
                          {len} digits
                        </button>
                      ))}
                    </div>
                  )}

                  {(lockMode === 'disable' || lockMode === 'remove') && (
                    <div className="settings-lock-inline-row">
                      <label className="settings-lock-field">
                        <span>Current PIN</span>
                        <input
                          type="password"
                          inputMode="numeric"
                          autoComplete="current-password"
                          maxLength={lockConfig?.pinLength || 6}
                          placeholder="Enter PIN"
                          value={currentPin}
                          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); handleConfirmLockFlow(lockMode === 'remove') } }}
                          onChange={event => setCurrentPin(event.target.value.replace(/\D/g, ''))}
                        />
                      </label>
                      <button
                        type="button"
                        className={`settings-lock-submit${lockMode === 'remove' ? ' is-danger' : ''}`}
                        disabled={lockBusy}
                        onClick={() => handleConfirmLockFlow(lockMode === 'remove')}
                      >
                        {lockBusy ? 'Checking…' : lockMode === 'remove' ? 'Remove PIN' : 'Disable'}
                      </button>
                    </div>
                  )}

                  {lockMode === 'change' && (
                    <label className="settings-lock-field">
                      <span>Current PIN</span>
                      <input
                        type="password"
                        inputMode="numeric"
                        autoComplete="current-password"
                        maxLength={lockConfig?.pinLength || 6}
                        placeholder="Enter current PIN"
                        value={currentPin}
                        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); handleConfirmLockFlow(false) } }}
                        onChange={event => setCurrentPin(event.target.value.replace(/\D/g, ''))}
                      />
                    </label>
                  )}

                  {(lockMode === 'setup' || lockMode === 'change') && (
                    <>
                      <label className="settings-lock-field">
                        <span>New {lockPinLength}-digit PIN</span>
                        <input
                          type="password"
                          inputMode="numeric"
                          autoComplete="new-password"
                          maxLength={lockPinLength}
                          placeholder={`${lockPinLength} digits`}
                          value={newPin}
                          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); handleConfirmLockFlow(false) } }}
                          onChange={event => setNewPin(event.target.value.replace(/\D/g, ''))}
                        />
                      </label>
                      <label className="settings-lock-field">
                        <span>Confirm PIN</span>
                        <input
                          type="password"
                          inputMode="numeric"
                          autoComplete="new-password"
                          maxLength={lockPinLength}
                          placeholder="Re-enter PIN"
                          value={confirmPin}
                          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); handleConfirmLockFlow(false) } }}
                          onChange={event => setConfirmPin(event.target.value.replace(/\D/g, ''))}
                        />
                      </label>
                    </>
                  )}

                  {lockMode === 'setup' && biometricAvailable && (
                    <p className="settings-row-hint" style={{ margin: '2px 0 0' }}>
                      Fingerprint / device lock is enabled automatically alongside your PIN.
                    </p>
                  )}

                  {lockError && <p className="settings-lock-msg is-error" role="alert">{lockError}</p>}

                  {(lockMode === 'setup' || lockMode === 'change') && (
                    <button
                      type="button"
                      className="settings-lock-submit"
                      disabled={lockBusy}
                      onClick={() => handleConfirmLockFlow(false)}
                    >
                      {lockBusy ? 'Securing…' : lockMode === 'setup' ? 'Enable App Lock' : 'Update PIN'}
                    </button>
                  )}

                  {(lockMode === 'disable' || lockMode === 'remove') && hasRegisteredBiometricCredential(lockConfig) && (
                    <button
                      type="button"
                      className="settings-lock-bio-btn"
                      disabled={lockBusy}
                      onClick={() => handleBiometricDisable(lockMode === 'remove')}
                    >
                      Use fingerprint / device lock instead
                    </button>
                  )}
                </div>
              )}

              {lockSuccess && !lockMode && (
                <p className="settings-lock-msg is-success" role="status">{lockSuccess}</p>
              )}
              {lockError && !lockMode && (
                <p className="settings-lock-msg is-error" role="alert">{lockError}</p>
              )}
            </section>

            <section className="settings-group" aria-labelledby="settings-storage">
              <h4 id="settings-storage">Device &amp; offline data</h4>
              <div className="settings-row">
                <span>Installation</span>
                {installedAndroidVersionCode > 0
                  ? <span className="settings-meta">Android app (build {installedAndroidVersionCode})</span>
                  : apk ? <a className="settings-install-link" href={apk}>Download Android APK</a> : isInstalled
                  ? <span className="settings-meta">Installed</span>
                  : <button type="button" onClick={showInstallHelp}>Install web app</button>}
              </div>
              {installedAndroidVersionCode > 0 && (
                <div className="settings-row">
                  <span>Android updates</span>
                  {androidCheckState.status === 'available' && androidCheckState.release ? (
                    <a
                      className="settings-install-link"
                      href={androidCheckState.release.download}
                      download
                      onClick={() => rememberAndroidDownload(androidCheckState.release.code)}
                    >
                      Update to v{androidCheckState.release.name}
                    </a>
                  ) : (
                    <button type="button" onClick={handleCheckAndroidUpdate} disabled={androidCheckState.status === 'checking'}>
                      {androidCheckState.status === 'checking' ? 'Checking…' : androidCheckState.status === 'current' ? 'Up to date' : androidCheckState.status === 'unavailable' ? 'Retry check' : 'Check for update'}
                    </button>
                  )}
                </div>
              )}
              {notifPermission !== 'unsupported' && (
                <div className="settings-row">
                  <span>Update alerts</span>
                  {notifPermission === 'granted' ? (
                    <span className="settings-meta">Enabled</span>
                  ) : notifPermission === 'denied' ? (
                    <span className="settings-meta">Blocked in settings</span>
                  ) : (
                    <button type="button" onClick={handleEnableNotifications}>Enable</button>
                  )}
                </div>
              )}
              <div className="settings-row">
                <span>Cached records</span>
                <div className="settings-action-group" role="group" aria-label="Cached records">
                  <button type="button" onClick={handleExportBackup}>Export JSON</button>
                  <button type="button" className="settings-danger" onClick={handleClearCache}>Clear cache</button>
                </div>
              </div>
            </section>

            <details className="settings-advanced">
              <summary tabIndex={0}>Advanced</summary>
              <label className="settings-advanced-field">
                <span>Gemini API keys {keyCount > 0 && <small>({keyCount} valid)</small>}</span>
                <textarea rows={2} placeholder="Separate keys with commas or new lines" value={geminiApiKey}
                  onChange={event => setGeminiApiKey(event.target.value)} />
              </label>
              {isAdmin && (
                <div className="settings-advanced-field">
                  <label htmlFor="settings-gas-url">Apps Script migration</label>
                  <div className="settings-action-group">
                    <input id="settings-gas-url" type="text" placeholder="Deployment URL"
                      value={gasUrl} onChange={event => setGasUrl(event.target.value)} />
                    <button type="button" onClick={beginMigration}>Migrate</button>
                  </div>
                </div>
              )}
            </details>
          </div>
          <div className="settings-footer">
            <button type="submit" className="btn-primary">Save settings</button>
          </div>
        </form>
      </section>

      {/* Nested Confirmations */}
      {confirmStep > 0 && (
        <div className="modal-overlay drawer-overlay" style={{ zIndex: 200 }}>
          <div className="modal-backdrop" onClick={() => setConfirmStep(0)}></div>
          <div ref={confirmationRef} tabIndex={-1} role="alertdialog" aria-modal="true" aria-label="Confirm migration" className="modal-container" style={{ maxWidth: 360, padding: 16 }}>
            {confirmStep === 1 && (
              <div>
                <h4 style={{ margin: '0 0 8px', color: 'var(--amber-600)' }}>⚠️ Warning: Overwrite Local Cache?</h4>
                <p style={{ fontSize: 11, color: 'var(--text-secondary)', margin: '0 0 14px' }}>
                  Migrating from Google Apps Script will merge remote records into your database. Make sure your GAS URL is correct.
                </p>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button className="btn-outline" onClick={() => setConfirmStep(0)} style={{ fontSize: 11, padding: '6px 12px' }}>Cancel</button>
                  <button className="btn-primary" onClick={() => setConfirmStep(2)} style={{ fontSize: 11, padding: '6px 12px' }}>Proceed</button>
                </div>
              </div>
            )}

            {confirmStep === 2 && (
              <div>
                <h4 style={{ margin: '0 0 8px', color: 'var(--red-600)' }}>🛑 Final Confirmation Required</h4>
                <p style={{ fontSize: 11, color: 'var(--text-secondary)', margin: '0 0 10px' }}>
                  Type <b>MIGRATE</b> below to proceed with the Apps Script migration.
                </p>
                <input
                  type="text"
                  placeholder="Type MIGRATE"
                  value={confirmInput}
                  onChange={(e) => setConfirmInput(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', fontSize: 12, borderRadius: 6, border: '1px solid var(--border-color)', marginBottom: 12 }}
                />
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button className="btn-outline" onClick={() => setConfirmStep(0)} style={{ fontSize: 11, padding: '6px 12px' }}>Cancel</button>
                  <button
                    className="btn-primary"
                    disabled={confirmInput !== 'MIGRATE'}
                    onClick={() => {
                      setConfirmStep(0)
                      onMigrate?.(gasUrl)
                    }}
                    style={{ fontSize: 11, padding: '6px 12px', background: 'var(--red-600)' }}
                  >
                    Confirm &amp; Start Migration
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>,
    document.body
  )
}
