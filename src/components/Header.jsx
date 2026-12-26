import { useState, useRef, useEffect, useId } from 'react'
import FloatingPanel from './FloatingPanel.jsx'
import { importTaskQueue } from '../api/importTaskQueue'

const monthName = new Intl.DateTimeFormat('en-IN', { month: 'short' })
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0 })

export default function Header({
  auth, stats, activeTab, allowNonCsvImport = true,
  onLogout, onLockApp, onRefresh, onSettings, onBankSearch,
  onManageSubscription, onAdminPanel, onOpenCsvImport, onOpenRatingModal, onMergeRecords, onAbout,
  onSelectStat,
  children,
}) {
  const [bgTask, setBgTask] = useState(null)
  useEffect(() => {
    const unsubscribe = importTaskQueue.subscribe((task) => {
      setBgTask(task ? { ...task } : null)
    })
    return () => unsubscribe()
  }, [])

  const statLabels = activeTab === 'lending'
    ? { receivable: 'To receive', payable: 'To repay', net: 'Net balance' }
    : { month: `${monthName.format(new Date())} spending`, today: 'Today', total: 'All time' }
  const sectionStats = stats?.[activeTab]
  const isAdmin = Boolean(onAdminPanel)

  const [showMenu, setShowMenu] = useState(false)
  const menuRef = useRef(null)
  const menuId = useId()
  const menuItems = [
    [isAdmin ? 'Administration' : 'Manage subscription', isAdmin ? onAdminPanel : onManageSubscription],
    [`Import ${allowNonCsvImport ? 'CSV / PDF' : 'CSV'}`, onOpenCsvImport && (() => onOpenCsvImport('expense'))],
    ['Merge records', onMergeRecords],
    ['Refresh data', onRefresh],
    ['Settings', onSettings],
    ['Lock app', onLockApp],
    ['Ratings & reviews', onOpenRatingModal],
    ['About', onAbout],
    ['Log out', onLogout],
  ].filter(([, action]) => action)

  const tools = (
    <div ref={menuRef} className="header-tools">
      <button className="tools-trigger" type="button" aria-label="Menu and tools" aria-haspopup="menu" aria-expanded={showMenu}
        aria-controls={showMenu ? menuId : undefined}
        onClick={() => setShowMenu(previous => !previous)}
        onKeyDown={event => {
          if (event.key !== 'ArrowDown' && (event.key !== 'Tab' || event.shiftKey || !showMenu)) return
          event.preventDefault()
          setShowMenu(true)
          requestAnimationFrame(() => document.getElementById(menuId)?.querySelector('[role="menuitem"]')?.focus())
        }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="12" cy="5" r="1.65" /><circle cx="12" cy="12" r="1.65" /><circle cx="12" cy="19" r="1.65" />
        </svg>
      </button>
      <FloatingPanel id={menuId} open={showMenu} anchorRef={menuRef} onDismiss={() => setShowMenu(false)} align="end"
        minWidth={232} maxHeight={400} className="tools-menu" role="menu" aria-label="Tools" onKeyDown={event => {
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const items = [...event.currentTarget.querySelectorAll('[role="menuitem"]')]
          if (!items.length) return
          const current = items.indexOf(document.activeElement)
          const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
            : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length
          items[index]?.focus()
        }}>
        {isAdmin && auth?.email && <div className="tools-menu-account"><span>Administrator</span><strong>{auth.email}</strong></div>}
        {menuItems.map(([label, action]) => (
          <button key={label} type="button" role="menuitem" className={label === 'Log out' ? 'tools-menu-logout' : undefined}
            onClick={() => { setShowMenu(false); action() }}>{label}</button>
        ))}
      </FloatingPanel>
    </div>
  )

  return (
    <>
      {bgTask && !bgTask.isComplete && (
        <div style={{ background: 'var(--primary-gradient)', color: '#fff', padding: '8px 14px', fontSize: 11, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, borderBottom: '1px solid rgba(255,255,255,0.12)', zIndex: 100 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <i className="fas fa-circle-notch fa-spin" style={{ fontSize: 12, color: '#c2dfcd', flexShrink: 0 }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Processing {bgTask.filename}: {bgTask.status}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <span style={{ background: 'rgba(255,255,255,0.14)', padding: '2px 7px', borderRadius: 6, fontSize: 10, fontVariantNumeric: 'tabular-nums' }}>
              {bgTask.percent}%
            </span>
            <button
              type="button"
              onClick={() => {
                if (bgTask.mode === 'bank') {
                  onBankSearch?.()
                } else {
                  onOpenCsvImport?.(bgTask.mode)
                }
              }}
              style={{ background: '#fff', color: '#202b27', border: 'none', padding: '4px 9px', borderRadius: 6, cursor: 'pointer', fontSize: 10.5, fontWeight: 650 }}
            >
              View
            </button>
          </div>
        </div>
      )}

      {(children || sectionStats) && (
        <header className="app-header">
          <div className="app-header-nav">
            <div className="tab-bar">{children}</div>
            {tools}
          </div>
        </header>
      )}
      <div className={`stats-collapse${sectionStats ? ' is-open' : ''}`} aria-hidden={!sectionStats}>
        <div className="stats-collapse-inner">
          {sectionStats && (
            <div className="stats-grid stats-strip" role="group" aria-label={activeTab === 'lending' ? 'Outstanding lending balances' : 'Expense summary'}>
              {Object.entries(statLabels).map(([key, label]) => {
                const valueText = rupees.format(Number(sectionStats[key]) || 0)
                const isPrimary = key === 'month' || key === 'net'
                return onSelectStat ? (
                  <button
                    type="button"
                    className={`stat-card stat-card-btn${isPrimary ? ' stat-card-primary' : ''}`}
                    key={key}
                    onClick={() => onSelectStat(key)}
                    aria-label={`${label}: ${valueText}. View details`}
                    aria-haspopup="dialog"
                  >
                    <span className="stat-label">{label}</span>
                    <span className="stat-value">{valueText}</span>
                  </button>
                ) : (
                  <div className={`stat-card${isPrimary ? ' stat-card-primary' : ''}`} key={key}>
                    <span className="stat-label">{label}</span>
                    <span className="stat-value">{valueText}</span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </>
  )
}
