import { useDeferredValue, useMemo, useRef, useState } from 'react'
import EntryDrawer from './EntryDrawer'
import FloatingPanel from './FloatingPanel'
import DropdownToggleIcon from './DropdownToggleIcon'
import {
  SEARCH_TAB_SCOPES,
  buildScopedSearchRecords,
  createSearchIndex,
  formatSearchDate,
  getScopeHeaderTitle,
  getScopePlaceholder,
  getScopeTriggerLabel,
  isGlobalSearchSelected,
  searchIndexedEntries,
  summarizeSearchResults,
  toggleSearchScope,
} from '../utils/transactionSearch'
import { formatINR, normalizeLendingKind } from '../utils/overviewStats'

export default function TransactionSearch({
  activeTab = 'expense',
  scopes,
  onScopesChange,
  query = '',
  onQueryChange,
  expenses = [],
  lending = [],
  bank = [],
  reportItems = [],
  onSelect,
}) {
  const [open, setOpen] = useState(false)
  const [scopeMenuOpen, setScopeMenuOpen] = useState(false)
  const scopeAnchorRef = useRef(null)
  const deferredQuery = useDeferredValue(query)

  const activeScopes = Array.isArray(scopes) && scopes.length ? scopes : [activeTab]
  const globalSelected = isGlobalSearchSelected(activeScopes)
  const triggerLabel = getScopeTriggerLabel(activeScopes)
  const headerTitle = getScopeHeaderTitle(activeScopes)
  const placeholder = getScopePlaceholder(activeScopes)
  const isFilterTab = activeTab === 'bank' || activeTab === 'reports'
  const hasActiveFilter = isFilterTab && activeScopes.includes(activeTab) && Boolean(query.trim())

  const scopedItems = useMemo(
    () => buildScopedSearchRecords({ scopes: activeScopes, expenses, lending, bank, reportItems }),
    [activeScopes, expenses, lending, bank, reportItems]
  )

  const globalCount = useMemo(
    () => buildScopedSearchRecords({
      scopes: ['expense', 'lending', 'bank', 'reports'],
      expenses,
      lending,
      bank,
      reportItems,
    }).length,
    [expenses, lending, bank, reportItems]
  )

  const counts = useMemo(() => ({
    global: globalCount,
    expense: expenses.length,
    lending: lending.length,
    bank: bank.length,
    reports: reportItems.length,
  }), [globalCount, expenses.length, lending.length, bank.length, reportItems.length])

  const searchIndex = useMemo(
    () => createSearchIndex(scopedItems),
    [scopedItems]
  )

  const allMatches = useMemo(
    () => (deferredQuery.trim() ? searchIndexedEntries(searchIndex, deferredQuery, searchIndex.length) : []),
    [searchIndex, deferredQuery]
  )

  const results = useMemo(
    () => (deferredQuery.trim() ? allMatches.slice(0, 50) : searchIndex.slice(0, 6).map((entry) => entry.item)),
    [searchIndex, allMatches, deferredQuery]
  )

  const summary = useMemo(
    () => (deferredQuery.trim() && allMatches.length ? summarizeSearchResults(allMatches) : null),
    [allMatches, deferredQuery]
  )

  function handleScopeToggle(scopeId) {
    onScopesChange?.(toggleSearchScope(activeScopes, scopeId, activeTab))
  }

  function close() {
    setScopeMenuOpen(false)
    setOpen(false)
    if (!isFilterTab) {
      onQueryChange?.('')
    }
  }

  function handleKeyDown(event) {
    if (event.key === 'Enter' && isFilterTab && !scopeMenuOpen) {
      event.preventDefault()
      close()
    }
  }

  const buttonAriaLabel = hasActiveFilter
    ? `${headerTitle} (filtered by "${query.trim()}")`
    : headerTitle

  return (
    <>
      <button
        type="button"
        className={`global-search-trigger${hasActiveFilter ? ' is-filtered' : ''}`}
        aria-label={buttonAriaLabel}
        title={buttonAriaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        {hasActiveFilter && <span className="global-search-active-dot" aria-hidden="true" />}
      </button>

      <EntryDrawer
        open={open}
        title={headerTitle}
        closeLabel="Close search"
        className="global-search-drawer"
        onClose={close}
      >
        {summary && summary.sections.length > 0 && (
          <div className="global-search-summary" role="region" aria-label="Search summary">
            {summary.sections.map((section) => {
              const hasBreakdown = Boolean(section.breakdown?.length)
              return (
                <div key={section.id} className="global-search-summary-block">
                  <div className="global-search-summary-row">
                    <div className="global-search-summary-main">
                      <div className="global-search-summary-head">
                        <strong className="global-search-summary-title">{section.title}</strong>
                        <span className="global-search-summary-meta">{section.meta}</span>
                      </div>
                      {!hasBreakdown && section.details.length > 0 && (
                        <div className="global-search-metrics">
                          {section.details.map((metric) => (
                            <span key={metric} className="global-search-metric">{metric}</span>
                          ))}
                        </div>
                      )}
                    </div>
                    <span className={`global-search-status-pill is-${section.tone}`}>
                      {section.statusText}
                    </span>
                  </div>
                  {hasBreakdown && (
                    <div className="global-search-breakdown custom-scrollbar" role="list" aria-label={`Per-item breakdown for ${section.title}`}>
                      {section.breakdown.map((entry) => {
                        const metrics = Array.isArray(entry.details) ? entry.details : (entry.details ? [entry.details] : [])
                        return (
                          <button
                            key={entry.label}
                            type="button"
                            role="listitem"
                            className="global-search-breakdown-row"
                            title={`Filter to ${entry.label}`}
                            onClick={() => onQueryChange?.(entry.query)}
                          >
                            <div className="global-search-summary-main">
                              <div className="global-search-summary-head">
                                <span className="global-search-breakdown-name">{entry.label}</span>
                                <span className="global-search-summary-meta">{entry.count}</span>
                              </div>
                              {metrics.length > 0 && (
                                <div className="global-search-metrics">
                                  {metrics.map((metric) => (
                                    <span key={metric} className="global-search-metric">{metric}</span>
                                  ))}
                                </div>
                              )}
                            </div>
                            <span className="global-search-breakdown-end">
                              <span className={`global-search-status-pill is-compact is-${entry.tone}`}>
                                {entry.statusText}
                              </span>
                              <span className="global-search-breakdown-chevron" aria-hidden="true">›</span>
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        <div
          className="global-search-results custom-scrollbar"
          role="region"
          aria-label={deferredQuery.trim() ? 'Search results' : 'Recent records'}
        >
          {results.length ? results.map((item, index) => {
            const isBank = item.sheet === 'bank'
            const isLend = item.sheet === 'lending'
            const kind = isBank ? (item.bank || 'Bank') : isLend ? (item.type || 'Lending') : 'Expense'
            const recipient = item.forWhom?.replaceAll('|||', ', ')
            const detail = isBank
              ? (item.description || item.narration || item.details || '')
              : (item.details && recipient ? `${item.details} (${recipient})` : item.details || item.description || item.remarks || recipient)
            const debitVal = Number(item.debit || 0)
            const creditVal = Number(item.credit || 0)
            const isCredit = isBank && creditVal > 0 && !(debitVal > 0)
            const isDebit = isBank && debitVal > 0
            const lendKind = isLend ? normalizeLendingKind(item.type || item.label) : ''
            const isLendIn = isLend && (lendKind === 'THEY_RETURN' || lendKind === 'BORROW')
            const isLendOut = isLend && (lendKind === 'LEND' || lendKind === 'I_RETURN')
            const amount = isBank ? (isCredit ? creditVal : debitVal || Number(item.amount || 0)) : Number(item.amount || 0)
            const amountText = isBank
              ? (isCredit ? `+${formatINR(amount)}` : isDebit ? `−${formatINR(amount)}` : formatINR(amount))
              : isLend
              ? (isLendIn ? `+${formatINR(amount)}` : isLendOut ? `−${formatINR(amount)}` : formatINR(amount))
              : formatINR(amount)
            const amountClass = isBank
              ? (isCredit ? 'is-positive' : isDebit ? 'is-negative' : '')
              : isLend
              ? (isLendIn ? 'is-positive' : isLendOut ? 'is-negative' : '')
              : ''
            const titleText = isBank
              ? (item.bank || 'Bank transaction')
              : (item.category || item.person || item.label || item.type || 'Transaction')

            return (
              <button
                key={`${item.sheet}-${item.id ?? index}`}
                type="button"
                className="global-search-result"
                onClick={() => { close(); onSelect?.(item) }}
              >
                <span>
                  <strong>{titleText}</strong>
                  {detail && <span className="global-search-detail">{detail}</span>}
                </span>
                <span>
                  <strong className={amountClass}>{amountText}</strong>
                  <span className="global-search-meta">{[kind, formatSearchDate(item)].filter(Boolean).join(' · ')}</span>
                </span>
              </button>
            )
          }) : (
            <p role="status" className="combobox-empty">
              {deferredQuery.trim() ? 'No matching records.' : 'No records yet.'}
            </p>
          )}
        </div>

        <div className="global-search-field">
          <div className="search-scope-anchor" ref={scopeAnchorRef}>
            <button
              type="button"
              className={`search-scope-trigger dropdown-toggle${globalSelected ? ' is-global' : ''}`}
              aria-haspopup="listbox"
              aria-expanded={scopeMenuOpen}
              aria-label={`Search scope: ${triggerLabel}. Change categories`}
              onClick={() => setScopeMenuOpen((prev) => !prev)}
            >
              <span className="search-scope-label">{triggerLabel}</span>
              <DropdownToggleIcon open={scopeMenuOpen} />
            </button>

            <FloatingPanel
              open={scopeMenuOpen}
              anchorRef={scopeAnchorRef}
              onDismiss={() => setScopeMenuOpen(false)}
              align="start"
              minWidth={210}
              maxHeight={280}
              className="combobox-panel search-scope-panel"
            >
              <div className="combobox-options custom-scrollbar" role="listbox" aria-label="Search categories" aria-multiselectable="true">
                <label className="bank-checkbox-option search-scope-global-option">
                  <input
                    type="checkbox"
                    checked={globalSelected}
                    onChange={() => handleScopeToggle('global')}
                  />
                  <span className="bank-checkbox-name">Global search</span>
                  <span className="bank-checkbox-count">{counts.global.toLocaleString('en-IN')}</span>
                </label>
                <div className="search-scope-divider" role="separator" aria-hidden="true" />
                {SEARCH_TAB_SCOPES.map((scope) => {
                  const checked = activeScopes.includes(scope.id)
                  const isOnlySelected = checked && activeScopes.length === 1
                  return (
                    <label
                      key={scope.id}
                      className={`bank-checkbox-option${isOnlySelected ? ' is-locked' : ''}`}
                      title={isOnlySelected ? 'At least one category stays selected' : undefined}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        aria-disabled={isOnlySelected || undefined}
                        onChange={() => handleScopeToggle(scope.id)}
                      />
                      <span className="bank-checkbox-name">{scope.label}</span>
                      <span className="bank-checkbox-count">{(counts[scope.id] || 0).toLocaleString('en-IN')}</span>
                    </label>
                  )
                })}
              </div>
            </FloatingPanel>
          </div>

          <div className="global-search-input-wrap">
            <input
              type="search"
              className="entry-control global-search-input"
              aria-label={headerTitle}
              placeholder={placeholder}
              value={query}
              onChange={(event) => onQueryChange?.(event.target.value)}
              onKeyDown={handleKeyDown}
              data-dialog-focus
            />
            {query && (
              <button
                type="button"
                className="global-search-clear"
                aria-label="Clear search"
                onClick={() => onQueryChange?.('')}
              >
                ×
              </button>
            )}
          </div>
        </div>
      </EntryDrawer>
    </>
  )
}
