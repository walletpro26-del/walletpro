import useToolDialog from './useToolDialog'
import useHorizontalSwipe from './useHorizontalSwipe'
import { getNextItemOnSwipe } from '../utils/tabSwipe'
import { createPortal } from 'react-dom'
import AppSelect from './AppSelect.jsx'
import './admin-panel.css'

function Field({ label, children }) {
  return <label className="admin-field"><span>{label}</span>{children}</label>
}

function SelectField({ label, children }) {
  return <div className="admin-field"><span>{label}</span>{children}</div>
}

function DrawerSection({ title, summary, tone, defaultOpen = false, children }) {
  return (
    <details className="admin-drawer" open={defaultOpen}>
      <summary>
        <span className="admin-drawer-title">{title}</span>
        <span className="admin-drawer-meta">
          {summary && <span className={`admin-drawer-summary${tone ? ` is-${tone}` : ''}`}>{summary}</span>}
          <svg className="admin-drawer-chevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </summary>
      <div className="admin-drawer-content">{children}</div>
    </details>
  )
}

function CardSection({ title, children }) {
  return <section className="admin-card-section"><h4>{title}</h4>{children}</section>
}

export default function AdminPanelView({
  auth, onClose, activeTab, onTabChange, loading, saving, toast, error, onDismissError,
  accounts, counts, filterTab, onFilterChange, search, onSearchChange, refreshing, onRefresh,
  showQuickActivate, onToggleActivate, manualUser, onManualUserChange, manualPlan, onManualPlanChange, manualSubmitting, onManualSet,
  showSyncPanel, onToggleSync, syncEmails, onSyncEmailsChange, syncing, onSyncUsers, purging, onPurge, onAccountAction,
  settings, onSettingChange, onSaveSettings, storageBytes, storageMeta, fetchingUsage, usageError, onRefreshUsage, cloudMetricInput, onCloudMetricChange, onSaveMetric, calculatingStorage, onScan, calcStats,
}) {
  const dialogRef = useToolDialog(onClose)
  const adminTabIds = ['users', 'settings', 'storage']
  const swipeHandlers = useHorizontalSwipe({
    onPrev: () => {
      const prev = getNextItemOnSwipe(adminTabIds, activeTab, 'prev')
      if (prev) onTabChange?.(prev)
    },
    onNext: () => {
      const next = getNextItemOnSwipe(adminTabIds, activeTab, 'next')
      if (next) onTabChange?.(next)
    },
  })

  const numericField = (label, key) => <Field label={label}><input type="number" min="0" value={settings[key]} onChange={event => onSettingChange(key, event.target.value)} /></Field>
  const toggle = (label, key) => <label className="admin-check"><input type="checkbox" checked={settings[key]} onChange={event => onSettingChange(key, event.target.checked)} /><span>{label}</span></label>
  const chipToggle = (label, key) => <label className={`admin-chip-check${settings[key] ? ' is-checked' : ''}`}><input type="checkbox" checked={settings[key]} onChange={event => onSettingChange(key, event.target.checked)} /><span>{label}</span></label>

  const paymentSummary = [settings.razorpayEnabled && 'Razorpay', settings.cashfreeEnabled && 'Cashfree'].filter(Boolean).join(' · ') || 'None active'
  const limitNum = Number(settings.subscriberLimit || 0)
  const limitSummary = limitNum > 0 ? `${limitNum.toLocaleString('en-IN')} max` : 'Unlimited'
  const announcementSummary = settings.announcement?.trim() ? `${settings.announcementType}` : 'Hidden'

  return createPortal(
    <div className="modal-overlay drawer-overlay admin-overlay">
      <div className="modal-backdrop" onClick={onClose} />
      <div className="admin-panel" role="dialog" aria-modal="true" aria-labelledby="admin-panel-title" tabIndex={-1} ref={dialogRef} {...swipeHandlers}>
        <header className="admin-panel-header">
          <div><h3 id="admin-panel-title">Administration</h3><p>{auth?.email}</p></div>
          <button type="button" className="admin-close" aria-label="Close administration" onClick={onClose}>×</button>
        </header>
        <nav className="admin-tabs" aria-label="Administration sections">
          {[['users', 'Accounts'], ['settings', 'Settings'], ['storage', 'Storage']].map(([id, label]) => <button type="button" key={id} aria-current={activeTab === id ? 'page' : undefined} onClick={() => onTabChange(id)}>{label}{id === 'users' && <span>{counts.totalAccounts}</span>}</button>)}
        </nav>
        <div className="admin-panel-body custom-scrollbar">
          {toast && <div className="admin-notice" role="status">{toast}</div>}
          {error && <div className="admin-notice is-error" role="alert"><span>{error}</span><button type="button" aria-label="Dismiss error" onClick={onDismissError}>×</button></div>}
          {activeTab === 'users' && <>
            <div className="admin-filters" aria-label="Filter accounts">
              {[['all', 'All', counts.totalAccounts], ['regular', 'Active', counts.regularActiveCount], ['admin', 'Admin', counts.adminActivatedCount], ['pending', 'Pending', counts.pendingSubsCount], ['inactive', 'Inactive', counts.revokedSubsCount]].map(([id, label, count]) => <button type="button" key={id} aria-pressed={filterTab === id} onClick={() => onFilterChange(id)}>{label} <span>{count}</span></button>)}
            </div>
            <div className="admin-search-row"><input aria-label="Search accounts" placeholder="Search email or user ID" type="search" value={search} onChange={event => onSearchChange(event.target.value)} /><button type="button" onClick={onRefresh} disabled={refreshing}>{refreshing ? 'Refreshing…' : 'Refresh'}</button></div>
            <div className="admin-tools">
              <button type="button" aria-expanded={showQuickActivate} onClick={onToggleActivate}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                <span>Activate</span>
              </button>
              <button type="button" aria-expanded={showSyncPanel} onClick={onToggleSync}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" /></svg>
                <span>Import users</span>
              </button>
              <button type="button" className="admin-danger" disabled={purging} onClick={onPurge}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15" /></svg>
                <span>{purging ? 'Removing…' : 'Remove duplicates'}</span>
              </button>
            </div>
            {showQuickActivate && <section className="admin-inline-panel">
              <h4>Account access</h4>
              <Field label="Email or user ID"><input value={manualUser} onChange={event => onManualUserChange(event.target.value)} /></Field>
              <div className="admin-inline-actions"><AppSelect ariaLabel="Activation plan" value={manualPlan} onChange={onManualPlanChange} minWidth={158}>
                <option value="monthly">Pro · 30 days</option><option value="yearly">Pro · 1 year</option>
                {[7, 15, 60, 90, 180].map(days => <option key={days} value={days}>Pro · {days} days</option>)}
                <option value="ultra_monthly">Ultra · 30 days</option><option value="ultra_yearly">Ultra · 1 year</option>
              </AppSelect><button type="button" disabled={manualSubmitting || !manualUser.trim()} onClick={() => onManualSet('active')}>Activate</button><button type="button" className="admin-danger" disabled={manualSubmitting || !manualUser.trim()} onClick={() => onManualSet('revoked')}>Deactivate</button></div>
            </section>}
            {showSyncPanel && <section className="admin-inline-panel"><h4>Import users</h4><Field label="Email addresses, separated by commas or new lines"><textarea rows={3} value={syncEmails} onChange={event => onSyncEmailsChange(event.target.value)} /></Field><button type="button" disabled={syncing || !syncEmails.trim()} onClick={onSyncUsers}>{syncing ? 'Importing…' : 'Import'}</button></section>}
            <div className="admin-account-list" aria-label="Accounts">
              {accounts.map(account => <article className="admin-account-row" key={account.id || account.userId || account.email}>
                <div className="admin-account-copy"><strong title={account.email || account.userId}>{account.email || account.userId}</strong><span>{account.isSuperAdmin ? 'Administrator' : (account.plan || 'No plan').replaceAll('_', ' ')}{account.expiresDate && ` · Ends ${account.expiresDate.toLocaleDateString('en-IN', {day:'numeric', month:'short', year:'numeric'})}`}</span></div>
                <span className={`admin-status is-${account.isActive ? 'active' : account.isPending ? 'pending' : 'inactive'}`}>{account.isActive ? 'Active' : account.isPending ? 'Pending' : 'Inactive'}</span>
                <AppSelect ariaLabel={`Actions for ${account.email || account.userId}`} className="admin-account-actions" value="" placeholder="Actions" resetOnSelect disabled={manualSubmitting} align="end" minWidth={172} onChange={val => onAccountAction(val, account)}>
                  <option value="monthly">{account.isActive ? 'Extend 30 days' : 'Activate 30 days'}</option>
                  <option value="yearly">{account.isActive ? 'Extend 1 year' : 'Activate 1 year'}</option>
                  <option value="custom">Custom duration…</option>
                  {!account.isSuperAdmin && <option value="nudge">WhatsApp reminder</option>}
                  {!account.isSuperAdmin && account.isActive && <option value="deactivate" data-tone="danger">Deactivate</option>}
                  {!account.isSuperAdmin && <option value="delete" data-tone="danger">Delete account…</option>}
                </AppSelect>
              </article>)}
              {!accounts.length && <p className="admin-empty">{loading ? 'Loading accounts…' : 'No accounts match this filter.'}</p>}
            </div>
          </>}
          {activeTab === 'settings' && <div className="admin-settings">
            {loading ? <p role="status" className="admin-empty">Loading settings…</p> : <>
              <DrawerSection
                title="Subscription pricing"
                summary={`Pro ₹${settings.monthlyPrice} · Ultra ₹${settings.ultraMonthlyPrice}`}
                defaultOpen
              >
                <div className="admin-price-grid">
                  {numericField('Pro monthly', 'monthlyPrice')}
                  {numericField('Pro yearly', 'yearlyPrice')}
                  {numericField('Ultra monthly', 'ultraMonthlyPrice')}
                  {numericField('Ultra yearly', 'ultraYearlyPrice')}
                </div>
                <div className="admin-chip-row">
                  {chipToggle('Enable Ultra', 'ultraEnabled')}
                  {chipToggle('Pause new bank links', 'ultraComingSoon')}
                  {chipToggle('Hide bank link prompt', 'hideUltraBanner')}
                </div>
              </DrawerSection>

              <DrawerSection title="Account limit" summary={limitSummary}>
                <div className="admin-inline-actions">
                  {numericField('Maximum regular accounts', 'subscriberLimit')}
                  <button type="button" onClick={() => onSettingChange('subscriberLimit', '0')}>Unlimited</button>
                </div>
                <p className="admin-help">0 = unlimited. Admin-granted access is excluded.</p>
              </DrawerSection>

              <DrawerSection title="Announcement" summary={announcementSummary} tone={settings.announcement?.trim() ? 'active' : undefined}>
                <div className="admin-announcement-grid">
                  <SelectField label="Type">
                    <AppSelect ariaLabel="Announcement type" value={settings.announcementType} onChange={val => onSettingChange('announcementType', val)} minWidth={132}>
                      <option value="info">Info</option>
                      <option value="warning">Warning</option>
                      <option value="success">Success</option>
                    </AppSelect>
                  </SelectField>
                  <Field label="Message">
                    <input value={settings.announcement} onChange={event => onSettingChange('announcement', event.target.value)} placeholder="Leave empty to hide" />
                  </Field>
                </div>
              </DrawerSection>

              <DrawerSection title="Payments" summary={paymentSummary} tone={(settings.razorpayEnabled || settings.cashfreeEnabled) ? 'active' : undefined}>
                <div className="admin-chip-row" style={{ marginBottom: (settings.razorpayEnabled || settings.cashfreeEnabled) ? 10 : 4 }}>
                  {chipToggle('Razorpay', 'razorpayEnabled')}
                  {chipToggle('Cashfree', 'cashfreeEnabled')}
                </div>
                {settings.razorpayEnabled && (
                  <div className="admin-grid">
                    <SelectField label="Razorpay mode"><AppSelect ariaLabel="Razorpay mode" value={settings.razorpayMode} onChange={val => onSettingChange('razorpayMode', val)} minWidth={140}><option value="test">Test</option><option value="live">Live</option></AppSelect></SelectField>
                    <Field label="Key ID"><input value={settings.razorpayKeyId} onChange={event => onSettingChange('razorpayKeyId', event.target.value)} /></Field>
                  </div>
                )}
                {settings.cashfreeEnabled && (
                  <div className="admin-grid">
                    <SelectField label="Cashfree mode"><AppSelect ariaLabel="Cashfree mode" value={settings.cashfreeMode} onChange={val => onSettingChange('cashfreeMode', val)} minWidth={140}><option value="sandbox">Sandbox</option><option value="production">Production</option></AppSelect></SelectField>
                    <Field label="App ID"><input value={settings.cashfreeAppId} onChange={event => onSettingChange('cashfreeAppId', event.target.value)} /></Field>
                  </div>
                )}
                <p className="admin-help">Checkout awaits server-side payment verification.</p>
              </DrawerSection>

              <DrawerSection title="Document imports" summary={settings.allowNonCsvImport ? 'PDF + CSV' : 'CSV only'}>
                <Field label="Gemini API keys (one per line)"><textarea rows={2} autoComplete="off" spellCheck={false} value={settings.geminiApiKeys} onChange={event => onSettingChange('geminiApiKeys', event.target.value)} /></Field>
                <Field label="Models, in preference order"><textarea rows={2} spellCheck={false} value={settings.geminiModels} onChange={event => onSettingChange('geminiModels', event.target.value)} /></Field>
                {chipToggle('Allow PDF & non-CSV imports', 'allowNonCsvImport')}
              </DrawerSection>

              <DrawerSection title="Availability" summary={settings.maintenanceMode ? 'Maintenance' : 'Online'} tone={settings.maintenanceMode ? 'warning' : 'active'}>
                {toggle('Maintenance mode (temporarily block non-admin access)', 'maintenanceMode')}
              </DrawerSection>
            </>}
          </div>}
          {activeTab === 'storage' && <div className="admin-storage">
            <CardSection title="Storage usage">
              <div className="admin-storage-head">
                <div className="admin-storage-value">{storageBytes === null ? 'Unavailable' : <>{storageBytes.toFixed(2)} <span>/ {(storageMeta?.quotaMiB || 1024).toLocaleString('en-IN')} MiB</span></>}</div>
                <div className="admin-storage-head-actions">
                  <span className={`admin-status${storageMeta?.source === 'gcp' ? ' is-active' : ''}`}>
                    {storageMeta?.source === 'gcp' ? (storageMeta.cached ? 'Last Google Cloud sample' : 'Google Cloud') : storageMeta?.source === 'manual' ? 'Manual' : storageBytes === null ? 'No sample' : 'Saved'}
                  </span>
                  <button type="button" disabled={fetchingUsage} onClick={onRefreshUsage}>
                    {fetchingUsage ? 'Refreshing…' : 'Refresh usage'}
                  </button>
                </div>
              </div>
              {storageBytes !== null && <><progress max={storageMeta?.quotaMiB || 1024} value={Math.min(storageBytes, storageMeta?.quotaMiB || 1024)} aria-label="Firestore storage usage" />
              <p className="admin-help">
                {((storageBytes / (storageMeta?.quotaMiB || 1024)) * 100).toFixed(2)}% used · {Math.max(0, (storageMeta?.quotaMiB || 1024) - storageBytes).toFixed(2)} MiB remaining
                {storageMeta?.sampledAt && (
                  <> · {storageMeta.source === 'gcp' ? 'Reported' : 'Updated'} {new Date(storageMeta.sampledAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</>
                )}
              </p></>}
              <p className="admin-help">Google Cloud samples can take up to four minutes to appear.</p>
              {usageError && <p className="admin-usage-note" role="status">{usageError}</p>}
            </CardSection>

            {storageMeta?.dailyOps?.hasData && (
              <CardSection title="Last 24h operations (GCP)">
                <div className="admin-ops-grid">
                  {[
                    ['Reads', storageMeta.dailyOps.reads, storageMeta.dailyOps.readQuota],
                    ['Writes', storageMeta.dailyOps.writes, storageMeta.dailyOps.writeQuota],
                    ['Deletes', storageMeta.dailyOps.deletes, storageMeta.dailyOps.deleteQuota],
                  ].map(([label, used, quota]) => (
                    <div className="admin-op-row" key={label}>
                      <div className="admin-op-head">
                        <span>{label}</span>
                        <strong>{Number(used).toLocaleString('en-IN')} <span>/ {Number(quota).toLocaleString('en-IN')}</span></strong>
                      </div>
                      <progress max={quota} value={Math.min(used, quota)} aria-label={`${label} in last 24 hours`} />
                    </div>
                  ))}
                </div>
                <p className="admin-help">Rolling 24-hour counts from Google Cloud Monitoring.</p>
              </CardSection>
            )}

            <CardSection title="Manual override">
              <p className="admin-help">Fallback if GCP metrics aren&apos;t connected yet (in MiB).</p>
              <div className="admin-inline-actions">
                <input type="number" min="0" step="0.01" aria-label="Storage metric in MiB" value={cloudMetricInput} onChange={event => onCloudMetricChange(event.target.value)} />
                <button type="button" onClick={onSaveMetric}>Save value</button>
              </div>
            </CardSection>

            <CardSection title="Document scan">
              <div className="admin-inline-actions">
                <p className="admin-help">Estimates document payload size; excludes indexes.</p>
                <button type="button" disabled={calculatingStorage} onClick={onScan}>{calculatingStorage ? 'Scanning…' : 'Scan documents'}</button>
              </div>
              {calcStats && <><dl className="admin-scan-results">{[['Expenses', calcStats.expensesCount], ['Lending', calcStats.lendingCount], ['Profiles', calcStats.usersCount], ['Subscriptions', calcStats.subsCount], ['Bank records', calcStats.bankCount], ['Reviews & reminders', (calcStats.reviewsCount || 0) + (calcStats.remindersCount || 0)]].map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl><p className="admin-help">{calcStats.totalDocs} documents · approximately {calcStats.calculatedMB} MiB</p></>}
            </CardSection>
          </div>}
        </div>
        {activeTab === 'settings' && !loading && (
          <footer className="admin-panel-footer">
            <button type="button" className="admin-footer-cancel" onClick={onClose}>Close</button>
            <button type="button" className="admin-primary admin-footer-save" disabled={saving} onClick={onSaveSettings}>
              {saving ? 'Saving…' : 'Save settings'}
            </button>
          </footer>
        )}
      </div>
    </div>, document.body,
  )
}
