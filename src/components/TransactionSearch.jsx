import { useDeferredValue, useMemo, useRef, useState } from 'react'
import EntryDrawer from './EntryDrawer'
import FloatingPanel from './FloatingPanel'
import DropdownToggleIcon from './DropdownToggleIcon'
import {
  SEARCH_TAB_SCOPES,
  buildScopedSearchRecords,
  formatSearchDate,
  getScopeHeaderTitle,
  getScopePlaceholder,
  getScopeTriggerLabel,
  isGlobalSearchSelected,
  searchEntries,
  toggleSearchScope,
} from '../utils/transactionSearch'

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

  const results = useMemo(
    () => searchEntries(scopedItems, deferredQuery, 50),
    [scopedItems, deferredQuery]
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
            const amount = isBank ? (isCredit ? creditVal : debitVal || Number(item.amount || 0)) : Number(item.amount || 0)
            const amountPrefix = isBank ? (isCredit ? '+' : isDebit ? '-' : '') : ''
            const amountClass = isBank ? (isCredit ? 'is-positive' : isDebit ? 'is-negative' : '') : ''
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
                  <strong className={amountClass}>{amountPrefix}₹{amount.toLocaleString('en-IN')}</strong>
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
