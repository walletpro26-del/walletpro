import { useState, useRef, useEffect, useMemo } from 'react'
import FloatingPanel from './FloatingPanel.jsx'
import WalletVibeLogo from './WalletVibeLogo'
import { isAdminEmail } from '../api/subscription'
import { importTaskQueue } from '../api/importTaskQueue'

export default function Header({
  auth, stats, activeTab, searchIndex, subscription, allowNonCsvImport = true,
  onLogout, onRefresh, onSettings, onBankSearch,
  onSearchSelect, onManageSubscription, onAdminPanel, onOpenCsvImport, onOpenRatingModal, onMergeRecords,
}) {
  const [searchOpen, setSearchOpen] = useState(false)
  const searchToggleRef = useRef(null)
  const [searchTerm, setSearchTerm] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [showDropdown, setShowDropdown] = useState(false)
  const [bgTask, setBgTask] = useState(null)
  const searchRef = useRef(null)

  useEffect(() => {
    const unsubscribe = importTaskQueue.subscribe((task) => {
      setBgTask(task ? { ...task } : null)
    })
    return () => unsubscribe()
  }, [])

  const statLabels = activeTab === 'lending'
    ? { receivable: 'Receivable', payable: 'Payable', net: 'Net' }
    : { today: 'Today', month: 'Month', total: 'Total' }
  const sectionStats = stats?.[activeTab]
  const isAdmin = subscription?.isAdmin || isAdminEmail(auth?.email)

  function closeSearch() {
    setSearchOpen(false)
    setSearchTerm('')
    setSearchResults([])
    setShowDropdown(false)
    searchToggleRef.current?.focus()
  }

  // Pre-index items once when searchIndex changes (eliminates thousands of Date & string operations per keystroke)
  const preparedSearchIndex = useMemo(() => {
    if (!searchIndex || !searchIndex.length) return []
    return searchIndex.map((t) => {
      const d = t.dateObj || (t.date ? new Date(t.date) : null)
      const time = d && !isNaN(d.getTime()) ? d.getTime() : 0
      const dStr = d && !isNaN(d.getTime()) ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : ''
      const str = `${t.category || ''} ${t.details || ''} ${t.person || ''} ${t.forWhom || ''} ${t.remarks || ''} ${t.description || ''} ${t.bank || ''} ${t.amount || ''} ${dStr}`.toLowerCase()
      const primaryFields = [t.category, t.person, t.forWhom, t.bank].filter(Boolean).map((f) => String(f).toLowerCase())
      const amtStr = String(t.amount || '')
      return { item: t, str, primaryFields, amtStr, time }
    })
  }, [searchIndex])

  function handleSearch(term) {
    setSearchTerm(term)
    if (!term.trim() || !preparedSearchIndex.length) {
      setSearchResults([])
      setShowDropdown(false)
      return
    }

    const lc = term.toLowerCase().trim()
    const terms = lc.split(/\s+/).filter(Boolean)
    const scoredResults = []

    for (let i = 0; i < preparedSearchIndex.length; i++) {
      const entry = preparedSearchIndex[i]
      const { str, amtStr, primaryFields, time, item } = entry

      let match = true
      let score = 0

      for (let j = 0; j < terms.length; j++) {
        const kw = terms[j]
        if (!str.includes(kw)) {
          match = false
          break
        }
        if (str.includes(` ${kw} `) || str.startsWith(`${kw} `) || str.endsWith(` ${kw}`) || str === kw) {
          score += 2
        } else {
          score += 1
        }
      }

      if (!match) continue

      if (str.includes(lc)) score += 5
      if (terms.includes(amtStr)) score += 3

      for (let p = 0; p < primaryFields.length; p++) {
        const pf = primaryFields[p]
        if (pf === lc) score += 10
        else if (pf.includes(lc)) score += 4
      }

      scoredResults.push({ item, score, time })
    }

    scoredResults.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      return b.time - a.time
    })

    const results = scoredResults.slice(0, 50).map((r) => r.item)

    setSearchResults(results)
    setShowDropdown(results.length > 0)
  }

  function formatSearchItemDate(item) {
    const d = item.dateObj || (item.date ? new Date(item.date) : null)
    if (!d || isNaN(d.getTime())) return ''
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
  }

  function handleResultClick(item) {
    closeSearch()
    onSearchSelect?.(item)
  }

  const [showMenu, setShowMenu] = useState(false)
  const menuRef = useRef(null)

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

      <header className="app-header">
      <div className="header-bg"></div>
      <div className="header-top">
        <div className="header-brand">
          <h1 className="brand-glow">
            <WalletVibeLogo size={26} />
            <span className="brand-name">Wallet<span>Vibe</span></span>
          </h1>
        </div>

        {/* ── Compact Header Actions Bar (Subscription Badge + Quick Menu Dropdown) ── */}
        <div className="header-actions">
          <button
            ref={searchToggleRef}
            className="header-btn"
            type="button"
            aria-label="Search transactions"
            aria-expanded={searchOpen}
            aria-controls={searchOpen ? 'global-transaction-search' : undefined}
            onClick={() => searchOpen ? closeSearch() : setSearchOpen(true)}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
          </button>
          <button
            type="button"
            className="header-access-button"
            onClick={isAdmin ? onAdminPanel : onManageSubscription}
            aria-label={isAdmin ? 'Open administration' : 'Manage subscription'}
          >
            {isAdmin ? 'Admin' : subscription?.active ? 'Pro' : 'Upgrade'}
          </button>

          {/* Quick Tools Dropdown Menu Button */}
          <div ref={menuRef} style={{ position: 'relative' }}>
            <button
              className="header-btn"
              type="button"
              aria-label="Menu and tools"
              aria-haspopup="menu"
              aria-expanded={showMenu}
              onClick={() => setShowMenu(previous => !previous)}
              title="Menu & Tools"
            >
              <span aria-hidden="true" style={{fontSize:20,lineHeight:1}}>{showMenu ? '×' : '⋮'}</span>
            </button>

            <FloatingPanel open={showMenu} anchorRef={menuRef} onDismiss={() => setShowMenu(false)} align="end" minWidth={232} maxHeight={400} className="tools-menu" role="menu" aria-label="Tools" onKeyDown={event => {
              if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
              event.preventDefault()
              const items = [...event.currentTarget.querySelectorAll('[role="menuitem"]')]
              const current = items.indexOf(document.activeElement)
              const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length
              items[index]?.focus()
            }}>
              {auth?.email && <div className="tools-menu-account"><span>Account</span><strong>{auth.email}</strong></div>}
              {[
                [`Import ${allowNonCsvImport ? 'CSV / PDF' : 'CSV'}`, () => onOpenCsvImport?.('expense')],
                ['Merge records', onMergeRecords], ['Refresh data', onRefresh],
                ['Settings', onSettings], ['Ratings & reviews', onOpenRatingModal], ['Log out', onLogout],
              ].filter(([, action]) => action).map(([label, action]) => <button key={label} type="button" role="menuitem" className={label === 'Log out' ? 'tools-menu-logout' : ''} onClick={() => { setShowMenu(false); action?.() }}>{label}</button>)}
            </FloatingPanel>
          </div>
        </div>
      </div>

      {searchOpen && <div
        id="global-transaction-search"
        className="header-search"
        ref={searchRef}
        onKeyDown={event => {
          if (event.key !== 'Escape' || event.defaultPrevented) return
          event.preventDefault()
          closeSearch()
        }}
      >
        <span className="search-icon" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
        </span>
        <input
          type="search"
          autoFocus
          placeholder="Search all transactions"
          aria-label="Search transactions"
          value={searchTerm}
          onChange={(e) => handleSearch(e.target.value)}
          onFocus={() => searchResults.length > 0 && setShowDropdown(true)}
        />
        {searchTerm && (
          <button
            type="button"
            className="header-search-clear"
            aria-label="Clear search"
            onClick={() => { setSearchTerm(''); setSearchResults([]); setShowDropdown(false) }}
          >
            ×
          </button>
        )}
        {showDropdown && (
          <FloatingPanel open={showDropdown} anchorRef={searchRef} onDismiss={() => setShowDropdown(false)} className="search-results-panel custom-scrollbar" maxHeight={320}>
            {searchResults.map((item, i) => {
              const amtVal = item.amount || item.debit || item.credit || 0
              const isCreditBank = item.sheet === 'bank' && Number(item.credit || 0) > 0 && !(Number(item.debit || 0) > 0)
              const formattedDateStr = formatSearchItemDate(item)

              return (
                <button type="button"
                  key={i}
                  className="search-dropdown-item"
                  onClick={() => handleResultClick(item)}
                  style={{ padding: '8px 12px', borderBottom: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, cursor: 'pointer' }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 2 }}>
                      {/* Module Badge */}
                      <span style={{
                        fontSize: 9, fontWeight: 650, padding: '1px 6px', borderRadius: 5, textTransform: 'uppercase', flexShrink: 0,
                        background: item.sheet === 'bank' ? 'var(--bg-elevated)' : item.sheet === 'lending' ? 'var(--ultra-50)' : 'var(--accent-50)',
                        color: item.sheet === 'bank' ? 'var(--text-secondary)' : item.sheet === 'lending' ? 'var(--ultra-700)' : 'var(--accent-700)',
                        border: `1px solid ${item.sheet === 'bank' ? 'var(--border-color)' : item.sheet === 'lending' ? 'var(--ultra-200)' : 'var(--accent-200)'}`,
                      }}>
                        {item.sheet === 'bank' ? (item.bank || 'Bank') : item.sheet === 'lending' ? (item.type || 'Lend') : 'Expense'}
                      </span>

                      {/* Category or Title */}
                      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.category || item.person || item.bank || item.label || item.type || 'Transaction'}
                      </span>

                      {/* Date Badge */}
                      {formattedDateStr && (
                        <span style={{ fontSize: 10, fontWeight: 550, color: 'var(--text-muted)', marginLeft: 'auto', flexShrink: 0 }}>
                          {formattedDateStr}
                        </span>
                      )}
                    </div>

                    {/* Subline Details */}
                    {(() => {
                      const whomFormatted = item.forWhom ? (item.forWhom.includes('|||') ? item.forWhom.split('|||').join(', ') : item.forWhom) : ''
                      return (
                        <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.details || item.description || item.remarks || whomFormatted || ''}
                          {whomFormatted && item.details ? ` (${whomFormatted})` : ''}
                        </div>
                      )
                    })()}
                  </div>

                  {/* Amount */}
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <span style={{ fontWeight: 700, fontSize: 12.5, fontVariantNumeric: 'tabular-nums', color: isCreditBank || (item.sheet === 'lending' && item.type === 'They Return') ? 'var(--fin-positive)' : 'var(--text-primary)' }}>
                      ₹{Number(amtVal).toLocaleString('en-IN')}
                    </span>
                  </div>
                </button>
              )
            })}
          </FloatingPanel>
        )}
      </div>}

      {sectionStats && <dl className="stats-grid">
        {Object.entries(statLabels).map(([key, label]) => (
          <div className="stat-card" key={key}>
            <dt className="stat-label">{label}</dt>
            <dd className="stat-value">₹{(Number(sectionStats[key]) || 0).toLocaleString('en-IN')}</dd>
          </div>
        ))}
      </dl>}
    </header>
    </>
  )
}
