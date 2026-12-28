import { useEffect, useMemo, useState } from 'react'
import EntryDrawer from './EntryDrawer'
import useHorizontalSwipe from './useHorizontalSwipe'
import AppSelect from './AppSelect.jsx'
import StatBreakdownViz, {
  VIZ_DEFAULT_CHANGE_EVENT,
  VizModeSwitch,
  readDefaultVizMode,
} from './StatBreakdownViz'
import {
  DRAWER_PERIOD_OPTIONS,
  DRAWER_SORT_OPTIONS,
  applyDrawerBreakdownToggle,
  buildDynamicStatDetail,
  clearAllDrawerFilters,
  createInitialDrawerFilters,
} from '../utils/drawerFilters'

const PERIOD_SELECT_LABELS = {
  allTime: 'All time',
  today: 'Today',
  week: 'Last 7 days',
  last30: 'Last 30 days',
  thisMonth: 'This month',
  lastMonth: 'Last month',
  thisYear: 'This year',
  month: 'Specific month',
  custom: 'Custom range',
}

function toggleListValue(list, value) {
  const arr = Array.isArray(list) ? list : []
  return arr.includes(value) ? arr.filter((v) => v !== value) : [...arr, value]
}

function summarizeSelection(options, selected) {
  if (!selected?.length) return 'All'
  if (selected.length === 1) {
    const match = options.find((opt) => String(opt.value) === String(selected[0]))
    return match ? match.label : String(selected[0])
  }
  return `${selected.length} selected`
}

function CompactFacetButton({ id, label, options = [], selected = [], activeFacet, onOpen }) {
  if (!options.length) return null
  const isOpen = activeFacet === id
  const hasSelection = selected.length > 0
  return (
    <button
      type="button"
      className={`sd-field-btn${isOpen ? ' is-open' : ''}${hasSelection ? ' has-value' : ''}`}
      aria-expanded={isOpen}
      onClick={() => onOpen(isOpen ? '' : id)}
    >
      <span className="sd-field-btn-label">{label}</span>
      <span className="sd-field-btn-val">{summarizeSelection(options, selected)}</span>
      <svg
        className="sd-field-caret"
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
    </button>
  )
}

function CompactFacetEditor({ facet, selected = [], query, onQueryChange, onToggle, onClear, onClose }) {
  if (!facet) return null
  const trimmed = query.trim().toLowerCase()
  const visible = trimmed
    ? facet.options.filter((opt) => String(opt.label).toLowerCase().includes(trimmed))
    : facet.options

  return (
    <div className="sd-facet-editor" role="group" aria-label={`Select ${facet.label}`}>
      <div className="sd-facet-editor-head">
        <strong>{facet.label}</strong>
        <div className="sd-facet-editor-actions">
          {selected.length > 0 && (
            <button type="button" className="sd-facet-link" onClick={onClear}>Clear</button>
          )}
          <button type="button" className="sd-facet-close" aria-label={`Close ${facet.label} filter`} onClick={onClose}>×</button>
        </div>
      </div>
      {facet.options.length > 6 && (
        <input
          type="search"
          className="sd-facet-search"
          placeholder={`Find ${facet.label.toLowerCase()}…`}
          aria-label={`Search ${facet.label}`}
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
        />
      )}
      {visible.length > 0 ? (
        <div className="sd-facet-list custom-scrollbar">
          {visible.map((opt) => {
            const checked = selected.includes(opt.value)
            return (
              <label key={String(opt.value)} className={`sd-facet-option${checked ? ' is-checked' : ''}`}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onToggle(opt.value)}
                />
                <span className="sd-facet-opt-name">{opt.label}</span>
                {typeof opt.count === 'number' && <small>{opt.count}</small>}
              </label>
            )
          })}
        </div>
      ) : (
        <p className="sd-facet-empty">No matching options.</p>
      )}
    </div>
  )
}

export default function StatDetailDrawer({
  detail: staticDetail = null,
  mode = '',
  kind = '',
  records = null,
  initialQuery = null,
  isSubView = false,
  covered = false,
  zIndex,
  onClose,
  onSelectRow,
  onBreakdownAction,
}) {
  const isDynamic = Boolean(mode && Array.isArray(records))
  const open = isDynamic ? Boolean(kind || initialQuery) : Boolean(staticDetail)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [activeFacet, setActiveFacet] = useState('')
  const [facetQuery, setFacetQuery] = useState('')
  const [vizMode, setVizMode] = useState(() => readDefaultVizMode('drawer'))

  useEffect(() => {
    const onDefaultChange = (event) => {
      if (event?.detail?.scope === 'drawer' && event.detail.mode) {
        setVizMode(event.detail.mode)
      }
    }
    window.addEventListener(VIZ_DEFAULT_CHANGE_EVENT, onDefaultChange)
    return () => window.removeEventListener(VIZ_DEFAULT_CHANGE_EVENT, onDefaultChange)
  }, [])
  const [filters, setFilters] = useState(() => (
    isDynamic ? createInitialDrawerFilters(mode, { kind, ...(initialQuery || {}) }) : null
  ))

  const detail = useMemo(() => {
    if (!isDynamic) return staticDetail
    if (!open || !filters) return null
    return buildDynamicStatDetail(mode, kind, records, filters, {
      title: initialQuery?.title || '',
      allowPersonDrilldown: Boolean(onBreakdownAction && mode === 'lending' && kind !== 'person'),
    })
  }, [isDynamic, staticDetail, open, mode, kind, records, filters, initialQuery?.title, onBreakdownAction])

  const patchFilters = (patch) => {
    setFilters((prev) => (prev ? { ...prev, ...patch } : prev))
  }

  const handleOpenFacet = (nextFacet) => {
    setActiveFacet(nextFacet)
    setFacetQuery('')
  }

  const handleVizChange = (nextViz) => {
    setVizMode(nextViz)
  }

  const handleBreakdownClick = (action) => {
    if (!action) return
    if (action.type === 'toggleFilter') {
      setFilters((prev) => (prev ? applyDrawerBreakdownToggle(mode, prev, action) : prev))
      return
    }
    onBreakdownAction?.(action)
  }

  const handlePeriodChange = (nextPeriod) => {
    const facets = detail?.facets
    if (nextPeriod === 'month') {
      patchFilters({
        period: 'month',
        monthKey: filters?.monthKey || facets?.months?.[0]?.value || '',
        startDate: '',
        endDate: '',
        limit: 25,
      })
    } else if (nextPeriod === 'custom') {
      patchFilters({ period: 'custom', monthKey: '', limit: 25 })
    } else {
      patchFilters({ period: nextPeriod, monthKey: '', startDate: '', endDate: '', limit: 25 })
    }
  }

  const remaining = detail
    ? (typeof detail.remaining === 'number' ? detail.remaining : Math.max(0, (detail.totalRows || 0) - (detail.rows?.length || 0)))
    : 0
  const facets = detail?.facets || null
  const visibleChips = useMemo(() => {
    const chips = detail?.chips || []
    if (chips.length !== 1) return chips
    const titleLower = String(detail?.title || '').toLowerCase()
    const labelLower = String(chips[0]?.label || '').toLowerCase()
    if (labelLower && titleLower.includes(labelLower)) return []
    return chips
  }, [detail?.chips, detail?.title])

  const multiFacetDefs = useMemo(() => {
    if (!facets || !filters) return []
    if (mode === 'expense') {
      return [
        { id: 'categories', label: 'Category', options: facets.categories || [], selected: filters.categories },
        { id: 'recipients', label: 'Person', options: facets.recipients || [], selected: filters.recipients },
        { id: 'paymentTypes', label: 'Online/Offline', options: facets.paymentTypes || [], selected: filters.paymentTypes },
        { id: 'paymentRails', label: 'Rail', options: facets.paymentRails || [], selected: filters.paymentRails },
        { id: 'paymentModes', label: 'Mode', options: facets.paymentModes || [], selected: filters.paymentModes },
      ].filter((f) => f.options.length > 0)
    }
    if (mode === 'lending') {
      return [
        { id: 'types', label: 'Type', options: facets.types || [], selected: filters.types },
        { id: 'persons', label: 'Person', options: facets.persons || [], selected: filters.persons },
      ].filter((f) => f.options.length > 0)
    }
    if (mode === 'bank') {
      return [
        { id: 'banks', label: 'Bank', options: facets.banks || [], selected: filters.banks },
        { id: 'gateways', label: 'Gateway', options: facets.gateways || [], selected: filters.gateways },
        { id: 'channels', label: 'Channel', options: facets.channels || [], selected: filters.channels },
        { id: 'merchants', label: 'Merchant', options: facets.merchants || [], selected: filters.merchants },
      ].filter((f) => f.options.length > 0)
    }
    return []
  }, [mode, facets, filters])

  const openFacetDef = multiFacetDefs.find((f) => f.id === activeFacet) || null
  const backSwipeHandlers = useHorizontalSwipe({
    onPrev: isSubView ? onClose : null,
    enabled: Boolean(open && isSubView),
  })

  return (
    <EntryDrawer
      open={open}
      title={detail?.title || 'Details'}
      closeLabel="Close details"
      isSubView={isSubView}
      covered={covered}
      style={zIndex ? { zIndex } : undefined}
      className="stat-detail-drawer"
      onClose={onClose}
      touchHandlers={backSwipeHandlers}
    >
      {detail && isDynamic && filters && (
        <div className="sd-controls">
          <div className="sd-toolbar" role="search" aria-label="Filter drawer entries">
            <div className="sd-search-wrap">
              <input
                type="search"
                className="sd-search-input"
                placeholder="Search entries…"
                aria-label="Search entries in drawer"
                value={filters.query}
                onChange={(e) => patchFilters({ query: e.target.value, limit: 25 })}
              />
              {filters.query && (
                <button
                  type="button"
                  className="sd-search-clear"
                  aria-label="Clear search"
                  onClick={() => patchFilters({ query: '', limit: 25 })}
                >
                  ×
                </button>
              )}
            </div>
            <div className="sd-filter-btn-group">
              <button
                type="button"
                className={`sd-filter-toggle${filtersOpen ? ' is-open' : ''}${detail.activeCount > 0 ? ' has-active' : ''}`}
                aria-expanded={filtersOpen}
                onClick={() => {
                  setFiltersOpen((v) => {
                    if (v) setActiveFacet('')
                    return !v
                  })
                }}
              >
                <span>Filters</span>
                {detail.activeCount > 0 && <b className="sd-filter-count">{detail.activeCount}</b>}
              </button>
              {detail.activeCount > 0 && visibleChips.length === 0 && !filtersOpen && (
                <button
                  type="button"
                  className="sd-filter-quick-clear"
                  aria-label="Clear active filters"
                  title="Clear filters"
                  onClick={() => {
                    setActiveFacet('')
                    setFilters((prev) => (prev ? clearAllDrawerFilters(mode, prev) : prev))
                  }}
                >
                  ×
                </button>
              )}
            </div>
            <AppSelect
              size="compact"
              className="sd-sort-select"
              ariaLabel="Sort entries"
              align="end"
              minWidth={132}
              value={filters.sortBy}
              onChange={(val) => patchFilters({ sortBy: val })}
              options={DRAWER_SORT_OPTIONS.map((opt) => ({ value: opt.id, label: opt.label }))}
            />
          </div>

          {visibleChips.length > 0 && (
            <div className="sd-active-chips" role="group" aria-label="Active filters">
              {visibleChips.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  className="sd-active-chip"
                  aria-label={`Remove filter ${chip.label}`}
                  onClick={() => patchFilters({ ...chip.patch, limit: 25 })}
                >
                  <span>{chip.label}</span>
                  <span aria-hidden="true">×</span>
                </button>
              ))}
              <button
                type="button"
                className="sd-clear-all"
                onClick={() => {
                  setActiveFacet('')
                  setFilters((prev) => (prev ? clearAllDrawerFilters(mode, prev) : prev))
                }}
              >
                Clear
              </button>
            </div>
          )}

          {filtersOpen && facets && (
            <div className="sd-filter-panel">
              <div className="sd-compact-grid">
                <AppSelect
                  size="compact"
                  prefix="Period"
                  className={`sd-compact-select${filters.period === 'month' ? '' : ' is-span-2'}`}
                  ariaLabel="Period"
                  minWidth={154}
                  value={filters.period}
                  onChange={handlePeriodChange}
                  options={DRAWER_PERIOD_OPTIONS.map((opt) => ({
                    value: opt.id,
                    label: PERIOD_SELECT_LABELS[opt.id] || opt.label,
                  }))}
                />

                {filters.period === 'month' && facets.months?.length > 0 && (
                  <AppSelect
                    size="compact"
                    prefix="Month"
                    className="sd-compact-select"
                    ariaLabel="Choose month"
                    align="end"
                    minWidth={164}
                    value={filters.monthKey}
                    onChange={(val) => patchFilters({ monthKey: val, limit: 25 })}
                    options={facets.months.map((m) => ({
                      value: m.value,
                      label: `${m.label} (${m.count})`,
                    }))}
                  />
                )}

                {filters.period === 'custom' && (
                  <div className="sd-inline-pair is-span-2">
                    <label className="sd-compact-field">
                      <span className="sd-compact-label">From</span>
                      <input
                        type="date"
                        aria-label="From date"
                        value={filters.startDate}
                        onChange={(e) => patchFilters({ startDate: e.target.value, limit: 25 })}
                      />
                    </label>
                    <label className="sd-compact-field">
                      <span className="sd-compact-label">To</span>
                      <input
                        type="date"
                        aria-label="To date"
                        value={filters.endDate}
                        onChange={(e) => patchFilters({ endDate: e.target.value, limit: 25 })}
                      />
                    </label>
                  </div>
                )}

                <div className="sd-amount-inline is-span-2">
                  <span className="sd-compact-label">Amount ₹</span>
                  <input
                    type="number"
                    min="0"
                    inputMode="decimal"
                    placeholder="Min"
                    aria-label="Minimum amount"
                    value={filters.minAmount}
                    onChange={(e) => patchFilters({ minAmount: e.target.value, limit: 25 })}
                  />
                  <span className="sd-amount-sep" aria-hidden="true">–</span>
                  <input
                    type="number"
                    min="0"
                    inputMode="decimal"
                    placeholder="Max"
                    aria-label="Maximum amount"
                    value={filters.maxAmount}
                    onChange={(e) => patchFilters({ maxAmount: e.target.value, limit: 25 })}
                  />
                </div>

                {multiFacetDefs.map((facet) => (
                  <CompactFacetButton
                    key={facet.id}
                    id={facet.id}
                    label={facet.label}
                    options={facet.options}
                    selected={facet.selected}
                    activeFacet={activeFacet}
                    onOpen={handleOpenFacet}
                  />
                ))}

                {mode === 'expense' && facets.hasAttachments && (
                  <AppSelect
                    size="compact"
                    prefix="Receipt"
                    className="sd-compact-select"
                    ariaLabel="Receipt filter"
                    align="end"
                    minWidth={140}
                    value={filters.hasAttachment}
                    onChange={(val) => patchFilters({ hasAttachment: val, limit: 25 })}
                  >
                    <option value="all">All</option>
                    <option value="yes">With receipt</option>
                    <option value="no">No receipt</option>
                  </AppSelect>
                )}

                {mode === 'lending' && (
                  <>
                    <AppSelect
                      size="compact"
                      prefix="Status"
                      className="sd-compact-select"
                      ariaLabel="Balance status"
                      align="end"
                      minWidth={140}
                      value={filters.balanceStatus}
                      onChange={(val) => patchFilters({ balanceStatus: val, limit: 25 })}
                    >
                      <option value="all">All</option>
                      <option value="receivable">They owe</option>
                      <option value="payable">You owe</option>
                      <option value="settled">Settled</option>
                    </AppSelect>
                    {facets.hasContacts && (
                      <AppSelect
                        size="compact"
                        prefix="Contact"
                        className="sd-compact-select"
                        ariaLabel="Contact info filter"
                        minWidth={144}
                        value={filters.contactFilter}
                        onChange={(val) => patchFilters({ contactFilter: val, limit: 25 })}
                      >
                        <option value="all">All</option>
                        <option value="with">Has contact</option>
                        <option value="missing">Missing</option>
                      </AppSelect>
                    )}
                    {facets.hasAttachments && (
                      <AppSelect
                        size="compact"
                        prefix="Receipt"
                        className="sd-compact-select"
                        ariaLabel="Receipt filter"
                        align="end"
                        minWidth={140}
                        value={filters.hasAttachment}
                        onChange={(val) => patchFilters({ hasAttachment: val, limit: 25 })}
                      >
                        <option value="all">All</option>
                        <option value="yes">With receipt</option>
                        <option value="no">No receipt</option>
                      </AppSelect>
                    )}
                  </>
                )}

                {mode === 'bank' && (
                  <AppSelect
                    size="compact"
                    prefix="Flow"
                    className="sd-compact-select"
                    ariaLabel="Bank flow filter"
                    align="end"
                    minWidth={144}
                    value={filters.bankFlow}
                    onChange={(val) => patchFilters({ bankFlow: val, limit: 25 })}
                  >
                    <option value="all">All</option>
                    <option value="credit">Credits only</option>
                    <option value="debit">Debits only</option>
                  </AppSelect>
                )}
              </div>

              {openFacetDef && (
                <CompactFacetEditor
                  facet={openFacetDef}
                  selected={openFacetDef.selected}
                  query={facetQuery}
                  onQueryChange={setFacetQuery}
                  onToggle={(val) => patchFilters({ [openFacetDef.id]: toggleListValue(filters[openFacetDef.id], val), limit: 25 })}
                  onClear={() => patchFilters({ [openFacetDef.id]: [], limit: 25 })}
                  onClose={() => handleOpenFacet('')}
                />
              )}

              <div className="sd-panel-actions">
                <button
                  type="button"
                  className="sd-panel-reset"
                  onClick={() => {
                    setActiveFacet('')
                    setFilters((prev) => (prev ? clearAllDrawerFilters(mode, prev) : prev))
                  }}
                >
                  Reset
                </button>
                <button
                  type="button"
                  className="sd-panel-done"
                  onClick={() => {
                    setActiveFacet('')
                    setFiltersOpen(false)
                  }}
                >
                  Done · {detail.filteredCount.toLocaleString('en-IN')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {detail && (
        <div className="stat-detail-body custom-scrollbar">
          <div className="sd-summary-card">
            <div className="sd-summary-top">
              <div className="sd-summary-main">
                <span className="stat-detail-hero-label">{detail.heroLabel}</span>
                <div className="sd-summary-value-row">
                  <strong className={`stat-detail-hero-value${detail.heroTone && detail.heroTone !== 'neutral' ? ` is-${detail.heroTone}` : ''}`}>
                    {detail.heroValue}
                  </strong>
                  {detail.subtitle && <span className="stat-detail-hero-sub">{detail.subtitle}</span>}
                </div>
              </div>
              {detail.insights?.length > 0 && (
                <div className="sd-insights-inline" aria-label="Analysis highlights">
                  {detail.insights.join(' · ')}
                </div>
              )}
            </div>

            {detail.metrics?.length > 0 && (
              <dl className={`sd-metrics-strip${detail.metrics.length === 4 ? ' is-four' : ''}`}>
                {detail.metrics.map((m) => (
                  <div key={m.label} className="sd-metric-cell">
                    <dt>{m.label}</dt>
                    <dd>{m.value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>

          {(detail.breakdownModes?.length > 0 || detail.breakdown?.length > 0) && (
            <section className="stat-detail-section" aria-label={detail.breakdownTitle || 'Breakdown'}>
              <div className="sd-breakdown-bar">
                {isDynamic && detail.breakdownModes?.length > 0 ? (
                  <AppSelect
                    size="compact"
                    prefix="By"
                    ariaLabel="Analyze by criteria"
                    align="start"
                    minWidth={142}
                    value={detail.breakdownMode}
                    onChange={(val) => patchFilters({ breakdownBy: val, showAllBreakdown: false })}
                    options={detail.breakdownModes.map((bm) => ({ value: bm.id, label: bm.label }))}
                  />
                ) : (
                  detail.breakdownTitle && <h5 className="stat-detail-section-title">{detail.breakdownTitle}</h5>
                )}

                <VizModeSwitch value={vizMode} onChange={handleVizChange} />
              </div>

              {detail.breakdown?.length > 0 ? (
                <>
                  <StatBreakdownViz
                    vizMode={vizMode}
                    items={detail.breakdown}
                    canClick={Boolean(onBreakdownAction)}
                    onSelect={handleBreakdownClick}
                    totalLabel={detail.heroValue}
                  />
                  {isDynamic && detail.breakdownTotalCount > 8 && (
                    <button
                      type="button"
                      className="sd-more-btn"
                      onClick={() => patchFilters({ showAllBreakdown: !filters?.showAllBreakdown })}
                    >
                      {filters?.showAllBreakdown ? 'Show top 8' : `Show all ${detail.breakdownTotalCount} groups`}
                    </button>
                  )}
                </>
              ) : (
                <p className="stat-detail-empty">No groups for current filters.</p>
              )}
            </section>
          )}

          <section className="stat-detail-section" aria-label={detail.rowsTitle || 'Transactions'}>
            {detail.rowsTitle && (
              <div className="sd-rows-head">
                <h5 className="stat-detail-section-title">{detail.rowsTitle}</h5>
                <span className="sd-rows-count">{(detail.totalRows || 0).toLocaleString('en-IN')}</span>
              </div>
            )}
            {detail.rows?.length > 0 ? (
              <>
                <div className="sd-rows-cols" aria-hidden="true">
                  <span>Entry</span>
                  <span>Amount</span>
                </div>
                <ul className="stat-detail-rows">
                  {detail.rows.map((row) => {
                    const rowInner = (
                      <>
                        <div className="stat-detail-row-text">
                          <span className="stat-detail-row-title">{row.title}</span>
                          {row.subtitle && <span className="stat-detail-row-sub">{row.subtitle}</span>}
                        </div>
                        <span className={`stat-detail-row-amt${row.tone && row.tone !== 'neutral' ? ` is-${row.tone}` : ''}`}>
                          {row.amountText}
                        </span>
                      </>
                    )
                    return (
                      <li key={row.key}>
                        {onSelectRow ? (
                          <button
                            type="button"
                            className="stat-detail-row-btn"
                            onClick={() => onSelectRow(row.raw)}
                          >
                            {rowInner}
                          </button>
                        ) : (
                          <div className="stat-detail-row-static">{rowInner}</div>
                        )}
                      </li>
                    )
                  })}
                </ul>
                {remaining > 0 && isDynamic && (
                  <div className="sd-pagination-row">
                    <button
                      type="button"
                      className="sd-more-btn"
                      onClick={() => patchFilters({ limit: (filters?.limit || 25) + 25 })}
                    >
                      Show {Math.min(25, remaining)} more
                    </button>
                    <button
                      type="button"
                      className="sd-more-btn"
                      onClick={() => patchFilters({ limit: detail.totalRows })}
                    >
                      Show all ({detail.totalRows.toLocaleString('en-IN')})
                    </button>
                  </div>
                )}
                {remaining > 0 && !isDynamic && (
                  <p className="stat-detail-more">Showing latest {detail.rows.length} of {detail.totalRows.toLocaleString('en-IN')} entries.</p>
                )}
              </>
            ) : (
              <p className="stat-detail-empty">{detail.emptyText || 'No matching entries.'}</p>
            )}
          </section>
        </div>
      )}
    </EntryDrawer>
  )
}
