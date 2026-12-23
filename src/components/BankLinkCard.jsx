import { useState, useEffect } from 'react'
import { createBankConsent, confirmBankConsent, revokeBankConsent, getBankSyncStatus, triggerManualBankSync } from '../api/bankLink'
import { hasUltraAccess } from '../api/subscription'
import { showConfirm } from './CustomDialogModal'

export default function BankLinkCard({ subscription, appConfig, onSyncComplete }) {
  const [status, setStatus] = useState({ linked: false, status: 'CHECKING', bankName: '', lastSyncedAt: null })
  const [loading, setLoading] = useState(true)
  const [linking, setLinking] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [unlinking, setUnlinking] = useState(false)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')

  const isUltraUser = hasUltraAccess(subscription)
  // Check if Ultra tier feature is enabled in admin settings and ready to use
  const showLink = isUltraUser && appConfig?.ultraEnabled && !appConfig?.ultraComingSoon && !appConfig?.hideUltraBanner

  async function loadStatus() {
    setLoading(true)
    try {
      const res = await getBankSyncStatus()
      setStatus(res)
    } catch (err) {
      console.warn('[BankLinkCard] Status fetch error:', err.message)
    } finally {
      setLoading(false)
    }
  }

  // Handle callback if redirected back from Setu consent page
  useEffect(() => {
    async function checkCallback() {
      const params = new URLSearchParams(window.location.search)
      const action = params.get('action')
      const consentId = params.get('consentId')

      if (action === 'bank-linked' && consentId) {
        setLinking(true)
        try {
          const res = await confirmBankConsent(consentId)
          if (res.success) {
            setToast(`🎉 Successfully linked ${res.bankName || 'your bank account'}!`)
            await loadStatus()
            onSyncComplete?.()
          }
        } catch (err) {
          setError('Bank link verification error: ' + err.message)
        } finally {
          setLinking(false)
          window.history.replaceState(window.history.state, '', window.location.pathname)
        }
      } else {
        loadStatus()
      }
    }
    checkCallback()
  }, [])

  async function handleLinkBank() {
    setError('')
    setLinking(true)
    try {
      const res = await createBankConsent()
      if (res.redirectUrl) {
        window.location.href = res.redirectUrl
      } else {
        throw new Error('Redirect URL not received from bank server')
      }
    } catch (err) {
      setError(err.message || 'Could not launch bank consent flow')
      setLinking(false)
    }
  }

  async function handleSyncNow() {
    setError('')
    setSyncing(true)
    try {
      const res = await triggerManualBankSync()
      setToast(`⚡ ${res.message || 'Transactions synced!'}`)
      await loadStatus()
      onSyncComplete?.()
    } catch (err) {
      setError(err.message || 'Sync failed')
    } finally {
      setSyncing(false)
    }
  }

  async function handleUnlinkBank() {
    const confirmed = await showConfirm({
      title: 'Disconnect Bank Sync',
      message: 'Are you sure you want to disconnect automatic bank transaction sync?',
      confirmText: 'Disconnect Sync',
      cancelText: 'Cancel',
      variant: 'warning',
      icon: '🔌',
    })
    if (!confirmed) return
    setError('')
    setUnlinking(true)
    try {
      await revokeBankConsent()
      setToast('Disconnected bank sync successfully.')
      await loadStatus()
    } catch (err) {
      setError(err.message || 'Failed to disconnect bank')
    } finally {
      setUnlinking(false)
    }
  }

  if (!status.linked && (loading || (!showLink && !error))) return null

  return (
    <div style={{
      background: status.linked
        ? 'var(--accent-50)'
        : 'var(--ultra-50)',
      border: `1px solid ${status.linked ? 'var(--accent-border)' : 'var(--ultra-border)'}`,
      borderRadius: 10,
      padding: '6px 8px',
      marginBottom: 7,
      boxShadow: 'none',
    }}>
      {/* Toast Notification */}
      {toast && (
        <div style={{ padding: '5px 9px', borderRadius: 7, background: 'var(--fin-positive)', color: '#fff', fontSize: 10.5, fontWeight: 650, marginBottom: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span>{toast}</span>
          <button onClick={() => setToast('')} style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer' }}>×</button>
        </div>
      )}

      {/* Error Message */}
      {error && (
        <div style={{ padding: '5px 9px', borderRadius: 7, background: 'var(--fin-negative-bg)', border: '1px solid var(--fin-negative-border)', color: 'var(--fin-negative)', fontSize: 10.5, fontWeight: 600, marginBottom: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span>{error}</span>
          <button onClick={() => setError('')} style={{ background: 'none', border: 'none', color: 'var(--fin-negative)', cursor: 'pointer' }}>×</button>
        </div>
      )}

      {/* Compact Banner Row */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <div style={{
            width: 32, height: 32, borderRadius: 8,
            background: status.linked ? 'var(--accent-600)' : 'var(--ultra-600)',
            color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
          }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 21h18M3 10h18M5 6l7-3 7 3M4 10v11M20 10v11M8 14v3M12 14v3M16 14v3" /></svg>
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              <span>{status.linked ? status.bankName || 'Linked Bank' : 'Auto Bank Sync'}</span>
              <span style={{ fontSize: 8.5, background: status.linked ? 'var(--accent-600)' : 'var(--ultra-600)', color: '#fff', padding: '1px 6px', borderRadius: 99, fontWeight: 700, flexShrink: 0 }}>
                {status.linked ? 'ACTIVE' : 'ULTRA'}
              </span>
            </div>
            <div style={{ fontSize: 9.5, color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {status.linked
                ? `Last Synced: ${status.lastSyncedAt ? new Date(status.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Just now'}`
                : '1-Click RBI-regulated Setu Account Aggregator'}
            </div>
          </div>
        </div>

        {/* Action Controls */}
        <div style={{ flexShrink: 0 }}>
          {status.linked ? (
            <div style={{ display: 'flex', gap: 5 }}>
              <button
                type="button"
                onClick={handleSyncNow}
                disabled={syncing}
                style={{
                  minHeight: 34, padding: '5px 10px', background: 'var(--accent-600)', color: '#fff', border: 'none', borderRadius: 7,
                  fontSize: 10.5, fontWeight: 650, cursor: syncing ? 'not-allowed' : 'pointer',
                  display: 'inline-flex', alignItems: 'center', gap: 4,
                }}
              >
                <i className={`fas ${syncing ? 'fa-spinner fa-spin' : 'fa-sync-alt'}`} />
                {syncing ? 'Syncing' : 'Sync'}
              </button>
              <button
                type="button"
                onClick={handleUnlinkBank}
                disabled={unlinking}
                style={{
                  minHeight: 34, padding: '5px 9px', background: 'var(--fin-negative-bg)', color: 'var(--fin-negative)',
                  border: '1px solid var(--fin-negative-border)', borderRadius: 7,
                  fontSize: 10.5, fontWeight: 650, cursor: unlinking ? 'not-allowed' : 'pointer',
                }}
              >
                {unlinking ? '…' : 'Unlink'}
              </button>
            </div>
          ) : showLink && (
            <button
              type="button"
              onClick={handleLinkBank}
              disabled={linking}
              style={{
                minHeight: 34,
                padding: '5px 9px',
                background: 'var(--ultra-600)',
                color: '#fff', border: 'none', borderRadius: 8, fontSize: 10.5, fontWeight: 700,
                cursor: linking ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap',
                display: 'inline-flex', alignItems: 'center', gap: 4,
                boxShadow: 'none',
              }}
            >
              {linking ? (
                <><i className="fas fa-spinner fa-spin" /> Redirecting...</>
              ) : 'Link bank'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
