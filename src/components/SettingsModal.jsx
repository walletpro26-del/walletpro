import useToolDialog from './useToolDialog'
import { loadSnapshot, clearUserCache } from '../api/localCache'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { isAdminEmail } from '../api/subscription'
import { extractValidGeminiKeys } from '../api/pdfExtractor'
import { checkIsPwaInstalled, checkIsStandaloneMode, useAndroidApkUrl } from './InstallBanner'
import { findAndroidUpdate, installedAndroidVersionCode, rememberAndroidDownload } from '../utils/androidRelease'
import { requestNotificationPermission } from '../utils/notification'
import { formatUserFriendlyError } from '../utils/userFriendlyError'
import { showConfirm, showAlert } from './CustomDialogModal'

export default function SettingsModal({ auth, subscription, onClose, onSave, onMigrate }) {
  const dialogRef = useToolDialog(onClose)
  const [theme, setTheme] = useState(localStorage.getItem('wv_theme') || localStorage.getItem('wp_theme') || 'light')
  const [currency, setCurrency] = useState(localStorage.getItem('wv_currency') || localStorage.getItem('wp_currency') || '₹')
  const [startScreen, setStartScreen] = useState(localStorage.getItem('wv_startScreen') || localStorage.getItem('wp_startScreen') || 'expense')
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

  function handleSave() {
    localStorage.setItem('wv_theme', theme)
    localStorage.setItem('wv_currency', currency)
    if (startScreen !== (localStorage.getItem('wv_startScreen') || localStorage.getItem('wp_startScreen') || 'expense')) {
      localStorage.removeItem('wv_last_active_tab')
    }
    localStorage.setItem('wv_startScreen', startScreen)
    localStorage.setItem('wv_gas_url', gasUrl)
    if (geminiApiKey.trim()) {
      localStorage.setItem('wv_custom_gemini_api_keys', geminiApiKey.trim())
      localStorage.setItem('wv_custom_gemini_api_key', geminiApiKey.trim())
    } else {
      localStorage.removeItem('wv_custom_gemini_api_keys')
      localStorage.removeItem('wv_custom_gemini_api_key')
    }
    document.documentElement.setAttribute('data-theme', theme)
    onSave?.({ theme, currency, startScreen, gasUrl, geminiApiKey })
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
              <label className="settings-row">
                <span>Theme</span>
                <select value={theme} onChange={event => setTheme(event.target.value)}>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                  <option value="midnight">Midnight</option>
                  <option value="forest">Forest</option>
                </select>
              </label>
              <label className="settings-row">
                <span>Currency</span>
                <select value={currency} onChange={event => setCurrency(event.target.value)}>
                  <option value="₹">Rupee (₹)</option>
                  <option value="$">Dollar ($)</option>
                  <option value="€">Euro (€)</option>
                  <option value="£">Pound (£)</option>
                  <option value="¥">Yen (¥)</option>
                </select>
              </label>
              <label className="settings-row">
                <span>Start screen</span>
                <select value={startScreen} onChange={event => setStartScreen(event.target.value)}>
                  <option value="expense">Expenses</option>
                  <option value="lending">Lend / Borrow</option>
                  <option value="bank">Bank History</option>
                  <option value="reports">Reports</option>
                </select>
              </label>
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
