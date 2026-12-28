import useToolDialog from './useToolDialog'
import { useState, useEffect, useMemo, useRef, memo } from 'react'
import { createPortal } from 'react-dom'
import DropdownToggleIcon from './DropdownToggleIcon.jsx'
import FloatingPanel from './FloatingPanel.jsx'
import AppSelect from './AppSelect.jsx'
import { auth } from '../firebase'
import { loadSnapshot, saveSnapshot } from '../api/localCache'
import { fetchBankTransactionsFromFirestore, deleteBankTransaction, deleteBankTransactionsBulk, parseSafeDate } from '../api/bankTransactions'
import { formatUserFriendlyError } from '../utils/userFriendlyError'
import { downloadBankCsvTemplate } from '../utils/csvTemplate'
import { normalizeBankDescription } from '../utils/bankDescriptionNormalizer'
import { isPaymentGatewayName, detectPaymentApp } from '../utils/bankStatementParsers'
import { formatGatewayBadge } from '../utils/importHistory'
import BankLinkCard from './BankLinkCard'
import StatDetailDrawer from './StatDetailDrawer'
import StatBreakdownViz, {
  VIZ_DEFAULT_CHANGE_EVENT,
  VizModeSwitch,
  readDefaultVizMode,
} from './StatBreakdownViz'
import { buildBankStatDetail, safeAmount } from '../utils/overviewStats'
import { DRAWER_BREAKDOWN_MODES, buildDynamicStatDetail, resolveBankDisplay } from '../utils/drawerFilters'
import { createSearchIndex, filterIndexedRecords } from '../utils/transactionSearch'

const SHORT_MONTHS_IN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec']
import './record-views.css'
import { showConfirm, showAlert } from './CustomDialogModal'

function toLocalYMD(d) {
  if (!d) return ''
  if (typeof d === 'string') {
    const s = d.trim()
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
    const parsed = new Date(s)
    if (!isNaN(parsed.getTime())) {
      const y = parsed.getFullYear()
      const m = String(parsed.getMonth() + 1).padStart(2, '0')
      const day = String(parsed.getDate()).padStart(2, '0')
      return `${y}-${m}-${day}`
    }
  }
  const dt = d instanceof Date ? d : (typeof d?.toDate === 'function' ? d.toDate() : new Date(d))
  if (isNaN(dt.getTime())) return ''
  const y = dt.getFullYear()
  const m = String(dt.getMonth() + 1).padStart(2, '0')
  const day = String(dt.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function extractTxnId(obj) {
  if (!obj) return ''
  if (obj.txnId) return String(obj.txnId).trim()
  if (obj.transactionId) return String(obj.transactionId).trim()
  if (obj.refNo) return String(obj.refNo).trim()
  if (obj.referenceNo) return String(obj.referenceNo).trim()
  return ''
}

/**
 * Exact Bank Duplicate Decision Engine
 * 1. DR/CR & Amount MUST match (different amount = 100% UNIQUE!).
 * 2. Date MUST match or be within 1 day max.
 * 3. If Transaction ID / Reference Number / RRN exists on both records:
 *    - If they match -> DUPLICATE (true)
 *    - If DIFFERENT -> 100% UNIQUE / DIFFERENT (false)
 * 4. Merchant comparison.
 */
function isBankDuplicateCheck(cand, existing) {
  // Step 1: DR / CR match check
  const cDebit = parseFloat(cand.debit || 0) || 0
  const cCredit = parseFloat(cand.credit || 0) || 0
  const cAmt = parseFloat(cand.amount || cDebit || cCredit || 0) || 0
  const cIsDebit = cDebit > 0 || (cand.type && String(cand.type).toLowerCase().includes('debit'))

  const eDebit = parseFloat(existing.debit || 0) || 0
  const eCredit = parseFloat(existing.credit || 0) || 0
  const eAmt = parseFloat(existing.amount || eDebit || eCredit || 0) || 0
  const eIsDebit = eDebit > 0 || (existing.type && String(existing.type).toLowerCase().includes('debit'))

  if (cIsDebit !== eIsDebit) return false

  // Step 2: Amount MUST match (different amount = 100% UNIQUE!)
  if (Math.abs(cAmt - eAmt) >= 0.01) return false

  // Step 3: Date MUST match (or within 1 day max)
  const cDateStr = toLocalYMD(cand.date || cand.dateObj)
  const eDateStr = toLocalYMD(existing.date || existing.dateObj)
  if (!cDateStr || !eDateStr) return false

  const cDateObj = new Date(cDateStr)
  const eDateObj = new Date(eDateStr)
  if (isNaN(cDateObj.getTime()) || isNaN(eDateObj.getTime())) return false

  const diffDays = Math.abs(cDateObj - eDateObj) / (1000 * 60 * 60 * 24)
  if (diffDays > 1) return false

  // Step 4: Descriptions & Transaction ID / Reference Number / RRN Rule
  const candRawDesc = String(cand.description || cand.narration || cand.details || '').trim()
  const existRawDesc = String(existing.description || existing.narration || existing.details || '').trim()

  const normCand = normalizeBankDescription(candRawDesc, cAmt, cDateStr)
  const normExist = normalizeBankDescription(existRawDesc, eAmt, eDateStr)

  const candId = extractTxnId(cand) || cand.refNo || cand.rrn || normCand.reference
  const existId = extractTxnId(existing) || existing.refNo || existing.rrn || normExist.reference

  // 4a. If BOTH have a Transaction ID / Ref Number / RRN:
  if (candId && existId) {
    if (candId !== existId) return false // Different Txn ID/RRN -> 100% UNIQUE!
    return true // Same Txn ID/RRN -> DUPLICATE!
  }

  // 4b. If ONE has a specific Txn ID / RRN and the other does not (e.g. UPI/619536337209 vs "Transaction"):
  if ((candId && !existId) || (!candId && existId)) {
    // If descriptions differ, they are 100% UNIQUE!
    if (candRawDesc.toLowerCase() !== existRawDesc.toLowerCase()) {
      return false
    }
  }

  // Step 5: Description & Merchant comparison
  const cMerchant = (normCand.merchant || candRawDesc).toLowerCase().trim()
  const eMerchant = (normExist.merchant || existRawDesc).toLowerCase().trim()

  if (cMerchant && eMerchant) {
    if (cMerchant !== eMerchant) {
      const cWords = cMerchant.split(/\s+/).filter((w) => w.length > 2)
      const eWords = eMerchant.split(/\s+/).filter((w) => w.length > 2)
      if (cWords.length > 0 && eWords.length > 0) {
        const match = cWords.some((w) => eWords.includes(w))
        if (!match) return false // Completely different merchant names -> 100% UNIQUE!
      } else {
        return false // Different descriptions -> 100% UNIQUE!
      }
    }
  } else if (candRawDesc.toLowerCase() !== existRawDesc.toLowerCase()) {
    return false // Different raw descriptions -> 100% UNIQUE!
  }

  return true
}

/**
 * BankHistoryView — Inline bank transaction list with live search,
 * bank filter chips, deletion capabilities, and instant mobile-first performance.
 */
function BankHistoryView({ bankRecords = [], uid, isAdmin = false, allowNonCsvImport = true, subscription, appConfig, onOpenImport, onSelectTxn, searchTerm = '', onClearSearch, bottomToolbarSlot = null }) {
  const currentUid = uid || auth?.currentUser?.uid || ''

  // Instant cache state initialization (zero loading flash on tab switch)
  const [allRecords, setAllRecords] = useState(() => {
    if (Array.isArray(bankRecords) && bankRecords.length > 0) {
      return bankRecords.map((r) => ({ ...r, date: parseSafeDate(r.dateObj || r.date) }))
    }
    const cached = loadSnapshot('bank', currentUid) || loadSnapshot('bank')
    if (cached && cached.length > 0) {
      return cached.map((r) => ({
        ...r,
        date: parseSafeDate(r.dateObj || r.date),
      }))
    }
    return []
  })
  const [loading, setLoading] = useState(() => allRecords.length === 0)
  const [selectedBanks, setSelectedBanks] = useState([])
  const [bankFilterOpen, setBankFilterOpen] = useState(false)
  const bankFilterRef = useRef(null)
  const [selectedGateways, setSelectedGateways] = useState([])
  const [gatewayFilterOpen, setGatewayFilterOpen] = useState(false)
  const gatewayFilterRef = useRef(null)
  const [deletingId, setDeletingId] = useState(null)
  const [expandedRecord, setExpandedRecord] = useState(null)
  const [error, setError] = useState('')
  const [showLlmGuideModal, setShowLlmGuideModal] = useState(false)
  const [copiedPrompt, setCopiedPrompt] = useState(false)

  // Duplicate Scanner State
  const [showDupScanner, setShowDupScanner] = useState(false)
  const dupDialogRef = useToolDialog(() => setShowDupScanner(false), showDupScanner)
  const [dupClusters, setDupClusters] = useState([])
  const [dupPreviewLimit, setDupPreviewLimit] = useState(30)
  const [scanningDups, setScanningDups] = useState(false)
  const [deletingDups, setDeletingDups] = useState(false)
  const [cleanSuccessMsg, setCleanSuccessMsg] = useState('')

  function scanForBankDuplicates() {
    if (!allRecords || allRecords.length < 2) {
      setError('Not enough bank transactions loaded to scan for duplicates.')
      return
    }
    setScanningDups(true)
    setError('')
    setCleanSuccessMsg('')
    setDupPreviewLimit(30)

    setTimeout(() => {
      const clusters = []
      const processed = new Set()

      const sorted = [...allRecords].sort((a, b) => {
        const dA = parseSafeDate(a.dateObj || a.date).getTime()
        const dB = parseSafeDate(b.dateObj || b.date).getTime()
        return dA - dB
      })

      for (let i = 0; i < sorted.length; i++) {
        const seed = sorted[i]
        if (!seed.id || processed.has(seed.id)) continue

        const matches = []
        for (let j = i + 1; j < sorted.length; j++) {
          const candidate = sorted[j]
          if (!candidate.id || processed.has(candidate.id)) continue

          if (isBankDuplicateCheck(seed, candidate)) {
            matches.push({ ...candidate, selected: true })
            processed.add(candidate.id)
          }
        }

        if (matches.length > 0) {
          processed.add(seed.id)
          clusters.push({
            id: `cluster_${seed.id}`,
            original: seed,
            duplicates: matches,
          })
        }
      }

      setDupClusters(clusters)
      setShowDupScanner(true)
      setScanningDups(false)

      if (clusters.length === 0) {
        setCleanSuccessMsg('✨ Clean! No duplicate bank transactions found in your history.')
      }
    }, 120)
  }

  function toggleDuplicateItem(clusterIdx, dupIdx) {
    setDupClusters((prev) => {
      const next = [...prev]
      const targetCluster = { ...next[clusterIdx] }
      const nextDups = [...targetCluster.duplicates]
      nextDups[dupIdx] = { ...nextDups[dupIdx], selected: !nextDups[dupIdx].selected }
      targetCluster.duplicates = nextDups
      next[clusterIdx] = targetCluster
      return next
    })
  }

  function toggleSelectAllDuplicates(val) {
    setDupClusters((prev) =>
      prev.map((cluster) => ({
        ...cluster,
        duplicates: cluster.duplicates.map((d) => ({ ...d, selected: val })),
      }))
    )
  }

  async function handleDeleteDuplicates() {
    const recordsToDelete = []
    dupClusters.forEach((cluster) => {
      cluster.duplicates.forEach((d) => {
        if (d.selected) recordsToDelete.push(d)
      })
    })

    if (recordsToDelete.length === 0) {
      setError('Please select at least 1 duplicate transaction to delete.')
      return
    }

    const confirmed = await showConfirm({
      title: 'Clean Duplicate Transactions',
      message: `Are you sure you want to permanently delete ${recordsToDelete.length} selected duplicate transaction(s)?`,
      confirmText: `Delete ${recordsToDelete.length} Duplicates`,
      cancelText: 'Cancel',
      variant: 'danger',
      icon: '🗑️',
    })
    if (!confirmed) return

    setDeletingDups(true)
    setError('')
    try {
      await deleteBankTransactionsBulk(recordsToDelete, currentUid)

      const deletedIds = new Set(recordsToDelete.map((r) => r.id))
      const updatedAll = (allRecords || []).filter((r) => !deletedIds.has(r.id))

      setAllRecords(updatedAll)
      saveSnapshot('bank', updatedAll, currentUid)

      setShowDupScanner(false)
      setDupClusters([])
      setCleanSuccessMsg(`🎉 Successfully cleaned up ${recordsToDelete.length} duplicate transaction(s) from your Bank History!`)
    } catch (err) {
      setError('Failed to delete duplicates: ' + (err?.message || err))
    } finally {
      setDeletingDups(false)
    }
  }

  // Sync state if bankRecords prop updates from parent
  useEffect(() => {
    if (Array.isArray(bankRecords) && bankRecords.length > 0) {
      setAllRecords(bankRecords.map((r) => ({ ...r, date: parseSafeDate(r.dateObj || r.date) })))
      setLoading(false)
    }
  }, [bankRecords])

  // Load records from local cache first, then Firestore
  async function loadData(forceRefresh = false) {
    if (allRecords.length === 0) setLoading(true)

    setError('')
    try {
      const records = await fetchBankTransactionsFromFirestore(currentUid, isAdmin, forceRefresh)
      if (records && records.length > 0) {
        setAllRecords(records)
      } else {
        const cached = loadSnapshot('bank', currentUid) || loadSnapshot('bank')
        if (cached && cached.length > 0) {
          setAllRecords(cached.map((r) => ({ ...r, date: parseSafeDate(r.dateObj || r.date) })))
        }
      }
    } catch (err) {
      console.warn('[BankHistoryView] Load error:', err?.message)
      if (allRecords.length === 0) {
        setError('Could not sync bank transactions. Showing cached data if available.')
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    // Only load from Firestore if parent didn't pass bankRecords
    if (!bankRecords || bankRecords.length === 0) {
      loadData()
    }
  }, [currentUid, isAdmin])

  // Extract unique real bank names, payment gateways, and legacy gateway-as-bank rows
  const { uniqueBanks, bankCounts, uniqueGateways, gatewayCounts, legacyGatewayRows, legacyGatewayNames } = useMemo(() => {
    const bCounts = new Map()
    const gCounts = new Map()
    const legacy = []
    const legacyNames = new Set()
    allRecords.forEach((r) => {
      const bankLabel = resolveBankDisplay(r)
      bCounts.set(bankLabel, (bCounts.get(bankLabel) || 0) + 1)
      const gw = String(r.gateway || detectPaymentApp(r.bank) || detectPaymentApp(r.description) || '').trim() || 'Direct Bank'
      gCounts.set(gw, (gCounts.get(gw) || 0) + 1)
      if (isPaymentGatewayName(r.bank)) {
        legacy.push(r)
        legacyNames.add(detectPaymentApp(r.bank) || r.bank)
      }
    })
    return {
      uniqueBanks: Array.from(bCounts.keys()).sort(),
      bankCounts: bCounts,
      uniqueGateways: Array.from(gCounts.keys()).sort((a, b) => (gCounts.get(b) || 0) - (gCounts.get(a) || 0)),
      gatewayCounts: gCounts,
      legacyGatewayRows: legacy,
      legacyGatewayNames: Array.from(legacyNames),
    }
  }, [allRecords])

  const [visibleCount, setVisibleCount] = useState(30)

  // Pre-build search index once per dataset change so typing never re-normalizes dates/strings
  const searchIndex = useMemo(
    () => createSearchIndex(allRecords, { sortByTime: false }),
    [allRecords]
  )

  // Filter records by real bank, payment gateway & bottom search query
  const filtered = useMemo(() => {
    const hasQuery = Boolean(searchTerm.trim())
    let matched = hasQuery ? filterIndexedRecords(searchIndex, searchTerm) : allRecords
    if (selectedBanks.length > 0) {
      const bankSet = new Set(selectedBanks)
      matched = matched.filter((r) => bankSet.has(resolveBankDisplay(r)))
    }
    if (selectedGateways.length > 0) {
      const gwSet = new Set(selectedGateways)
      matched = matched.filter((r) => {
        const gw = String(r.gateway || detectPaymentApp(r.bank) || detectPaymentApp(r.description) || '').trim() || 'Direct Bank'
        return gwSet.has(gw)
      })
    }
    return matched
  }, [allRecords, searchIndex, searchTerm, selectedBanks, selectedGateways])

  // Reset pagination on filter change
  useEffect(() => {
    setVisibleCount(30)
  }, [searchTerm, selectedBanks, selectedGateways])

  const visibleRecords = useMemo(() => {
    return filtered.slice(0, visibleCount)
  }, [filtered, visibleCount])

  // Summary metrics for current filtered view
  const [statFocus, setStatFocus] = useState(null)
  const [bankVizMode, setBankVizMode] = useState(() => readDefaultVizMode('bank'))
  useEffect(() => {
    const onDefaultChange = (event) => {
      if (event?.detail?.scope === 'bank' && event.detail.mode) {
        setBankVizMode(event.detail.mode)
      }
    }
    window.addEventListener(VIZ_DEFAULT_CHANGE_EVENT, onDefaultChange)
    return () => window.removeEventListener(VIZ_DEFAULT_CHANGE_EVENT, onDefaultChange)
  }, [])
  const [bankBreakdownBy, setBankBreakdownBy] = useState('bank')
  const metrics = useMemo(() => {
    let totalDebit = 0
    let totalCredit = 0
    filtered.forEach((r) => {
      totalDebit += Math.max(0, safeAmount(r.debit))
      totalCredit += Math.max(0, safeAmount(r.credit))
    })
    return {
      totalDebit,
      totalCredit,
      net: totalCredit - totalDebit,
    }
  }, [filtered])
  const bankOverviewDetail = useMemo(() => {
    if (!filtered.length) return null
    return buildDynamicStatDetail('bank', 'net', filtered, {
      breakdownBy: bankBreakdownBy,
      period: 'allTime',
      bankFlow: 'all',
      sortBy: 'newest',
      limit: 25,
    })
  }, [filtered, bankBreakdownBy])
  const bankInitialQuery = useMemo(() => {
    if (!statFocus) return null
    if (typeof statFocus === 'object' && statFocus.kind) {
      return {
        kind: statFocus.kind,
        initialFilters: {
          banks: selectedBanks,
          gateways: selectedGateways,
          query: searchTerm.trim(),
          bankFlow: 'all',
          ...(statFocus.initialFilters || {}),
        },
      }
    }
    return {
      kind: statFocus,
      initialFilters: {
        banks: selectedBanks,
        gateways: selectedGateways,
        query: searchTerm.trim(),
        bankFlow: statFocus === 'credit' ? 'credit' : statFocus === 'debit' ? 'debit' : 'all',
      },
    }
  }, [statFocus, selectedBanks, selectedGateways, searchTerm])
  const handleBankVizAction = (action) => {
    if (!action || action.type !== 'toggleFilter') return
    const { key, value } = action
    if (key === 'monthKey') {
      setStatFocus({ kind: 'net', initialFilters: { period: 'month', monthKey: value } })
    } else if (key === 'bankFlow') {
      setStatFocus({ kind: value === 'credit' ? 'credit' : 'debit', initialFilters: { bankFlow: value } })
    } else {
      setStatFocus({ kind: 'net', initialFilters: { [key]: [value] } })
    }
  }
  void buildBankStatDetail

  async function handleDelete(r) {
    if (!r || !r.id) return
    const confirmed = await showConfirm({
      title: 'Delete Bank Entry',
      message: `Are you sure you want to delete bank transaction "${r.description || 'Entry'}"?`,
      confirmText: 'Delete Record',
      cancelText: 'Cancel',
      variant: 'danger',
      icon: '🗑️',
    })
    if (!confirmed) return

    setDeletingId(r.id)
    try {
      await deleteBankTransaction(r.id, r.parentDocId, currentUid)
      const updated = allRecords.filter((item) => item.id !== r.id)
      setAllRecords(updated)
      saveSnapshot('bank', updated, currentUid)
    } catch (err) {
      await showAlert({
        title: 'Delete Failed',
        message: formatUserFriendlyError(err, 'Could not delete transaction. Please try again.'),
        variant: 'warning',
        icon: '⚠️',
      })
    } finally {
      setDeletingId(null)
    }
  }

  function formatDate(d) {
    const dt = parseSafeDate(d)
    const day = String(dt.getDate()).padStart(2, '0')
    return `${day} ${SHORT_MONTHS_IN[dt.getMonth()]} ${dt.getFullYear()}`
  }

  function formatBalance(val) {
    const num = Number(val)
    if (!Number.isFinite(num)) return String(val)
    const isInt = Math.abs(num - Math.round(num)) < 0.001
    return num.toLocaleString('en-IN', {
      minimumFractionDigits: isInt ? 0 : 2,
      maximumFractionDigits: 2,
    })
  }

  return (
    <div className="bank-history-view" style={{ paddingBottom: 16 }}>
      {/* Automatic Bank Transaction Sync Card */}
      <BankLinkCard
        subscription={subscription}
        appConfig={appConfig}
        onSyncComplete={() => loadData(true)}
      />

      {/* Header & Controls Bar */}
      <div className="bank-controls-stack">
        {cleanSuccessMsg && (
          <div style={{ padding: '8px 12px', borderRadius: 9, background: 'var(--fin-positive-bg)', border: '1px solid var(--fin-positive-border)', color: 'var(--fin-positive)', fontSize: 11.5, fontWeight: 600 }}>
            {cleanSuccessMsg}
          </div>
        )}

        {showDupScanner && createPortal(
          <div className="export-sheet-overlay merge-sheet-overlay" onClick={() => setShowDupScanner(false)}>
            <div className="export-sheet-backdrop" />
            <div ref={dupDialogRef} tabIndex={-1} className="export-sheet merge-modal" role="dialog" aria-modal="true" aria-labelledby="dup-scanner-title" onClick={(e) => e.stopPropagation()}>
              {/* Modal Header */}
              <div className="export-sheet-header">
                <div>
                  <h4 id="dup-scanner-title">Duplicate Transactions</h4>
                  <p>
                    {dupClusters.length} duplicate group(s) found. Review before removing.
                  </p>
                </div>

                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
                  <button
                    type="button"
                    style={{
                      padding: '5px 10px',
                      borderRadius: 8,
                      fontSize: 11,
                      fontWeight: 600,
                      border: '1px solid var(--border-color)',
                      background: 'var(--bg-subtle)',
                      color: 'var(--text-secondary)',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                    onClick={() => toggleSelectAllDuplicates(dupClusters.some((c) => c.duplicates.some((d) => !d.selected)))}
                  >
                    {dupClusters.every((c) => c.duplicates.every((d) => d.selected)) ? 'Deselect all' : 'Select all'}
                  </button>

                  <button
                    type="button"
                    className="export-sheet-close"
                    aria-label="Close duplicate scanner"
                    onClick={() => setShowDupScanner(false)}
                  >
                    ×
                  </button>
                </div>
              </div>

              {/* Scrollable Preview Body */}
              <div className="export-sheet-body custom-scrollbar">
                {dupClusters.slice(0, dupPreviewLimit).map((cluster, cIdx) => (
                  <div key={cluster.id} style={{ background: 'var(--bg-subtle)', border: '1px solid var(--border-color)', borderRadius: 12, padding: 11 }}>
                    <div style={{ fontSize: 10.5, fontWeight: 650, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.35px', marginBottom: 8, display: 'flex', justifyContent: 'space-between' }}>
                      <span>Group #{cIdx + 1} · {cluster.original.bank}</span>
                      <span style={{ fontVariantNumeric: 'tabular-nums' }}>₹{(cluster.original.debit || cluster.original.credit || cluster.original.amount || 0).toLocaleString('en-IN')}</span>
                    </div>

                    {/* Original Record (Keep) */}
                    <div style={{ padding: '8px 10px', background: 'var(--fin-positive-bg)', border: '1px solid var(--fin-positive-border)', borderRadius: 9, marginBottom: 7, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
                        <span style={{ fontSize: 9.5, fontWeight: 700, color: 'var(--fin-positive)', background: 'var(--bg-card)', border: '1px solid var(--fin-positive-border)', padding: '1px 6px', borderRadius: 99, flexShrink: 0 }}>
                          Keep
                        </span>
                        <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {toLocalYMD(cluster.original.dateObj || cluster.original.date)} · {cluster.original.description || 'Transaction'}
                        </span>
                      </div>
                      <div style={{ fontSize: 11.5, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: 'var(--fin-positive)', flexShrink: 0 }}>
                        {cluster.original.debit > 0 ? `-₹${cluster.original.debit.toLocaleString('en-IN')}` : `+₹${cluster.original.credit.toLocaleString('en-IN')}`}
                      </div>
                    </div>

                    {/* Redundant Duplicates */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingLeft: 8, borderLeft: '2px solid var(--border-color)' }}>
                      {cluster.duplicates.map((dup, dIdx) => (
                        <div
                          key={dup.id || dIdx}
                          onClick={() => toggleDuplicateItem(cIdx, dIdx)}
                          style={{
                            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '7px 10px',
                            background: dup.selected ? 'var(--fin-negative-bg)' : 'var(--bg-card)',
                            border: dup.selected ? '1px solid var(--fin-negative-border)' : '1px solid var(--border-color)',
                            borderRadius: 9, cursor: 'pointer', transition: 'all 0.14s ease',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 7, flex: 1, minWidth: 0 }}>
                            <input
                              type="checkbox"
                              className="is-danger-check"
                              checked={dup.selected}
                              onChange={() => {}}
                              style={{ cursor: 'pointer', flexShrink: 0 }}
                            />
                            <span style={{ fontSize: 9.5, fontWeight: 700, color: 'var(--fin-negative)', background: 'var(--bg-card)', border: '1px solid var(--fin-negative-border)', padding: '1px 6px', borderRadius: 99, flexShrink: 0 }}>
                              Copy
                            </span>
                            <span style={{ fontSize: 11.5, fontWeight: 550, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {toLocalYMD(dup.dateObj || dup.date)} · {dup.description || 'Transaction'}
                            </span>
                          </div>
                          <div style={{ fontSize: 11.5, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: 'var(--fin-negative)', flexShrink: 0 }}>
                            {dup.debit > 0 ? `-₹${dup.debit.toLocaleString('en-IN')}` : `+₹${dup.credit.toLocaleString('en-IN')}`}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}

                {dupClusters.length > dupPreviewLimit && (
                  <button
                    type="button"
                    onClick={() => setDupPreviewLimit((prev) => prev + 40)}
                    style={{
                      padding: '8px 16px',
                      borderRadius: 9,
                      border: '1px solid var(--accent-200)',
                      background: 'var(--accent-50)',
                      color: 'var(--accent-700)',
                      fontSize: 11.5,
                      fontWeight: 600,
                      cursor: 'pointer',
                      margin: '4px auto',
                      display: 'block',
                    }}
                  >
                    Load more groups ({dupClusters.length - dupPreviewLimit} remaining)
                  </button>
                )}
              </div>

              {/* Modal Footer */}
              <div className="filter-drawer-footer">
                <button
                  type="button"
                  className="filter-drawer-clear"
                  onClick={() => setShowDupScanner(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deletingDups || dupClusters.every((c) => c.duplicates.every((d) => !d.selected))}
                  onClick={handleDeleteDuplicates}
                  style={{
                    minHeight: 40,
                    padding: '8px 14px',
                    fontSize: 12.5,
                    fontWeight: 650,
                    color: '#fff',
                    background: 'var(--fin-negative)',
                    border: 'none',
                    borderRadius: 10,
                    cursor: deletingDups ? 'wait' : 'pointer',
                    opacity: dupClusters.every((c) => c.duplicates.every((d) => !d.selected)) ? 0.45 : 1,
                  }}
                >
                  {deletingDups ? 'Deleting…' : `Delete selected (${dupClusters.reduce((sum, c) => sum + c.duplicates.filter((d) => d.selected).length, 0)})`}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

        {allRecords.length > 0 && (
          <section className="bank-summary-card" aria-label="Summary of matching bank transactions">
            <div className="bank-summary-values" role="group" aria-label="Bank totals">
              <button
                type="button"
                className="bank-summary-col bank-summary-btn"
                aria-haspopup="dialog"
                aria-label={`Money in: ₹${metrics.totalCredit.toLocaleString('en-IN', { maximumFractionDigits: 2 })}. View details`}
                onClick={() => setStatFocus('credit')}
              >
                <span className="bank-summary-label">Money in</span>
                <span className="bank-summary-amount">₹{metrics.totalCredit.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
              </button>
              <button
                type="button"
                className="bank-summary-col bank-summary-btn"
                aria-haspopup="dialog"
                aria-label={`Money out: ₹${metrics.totalDebit.toLocaleString('en-IN', { maximumFractionDigits: 2 })}. View details`}
                onClick={() => setStatFocus('debit')}
              >
                <span className="bank-summary-label">Money out</span>
                <span className="bank-summary-amount">₹{metrics.totalDebit.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
              </button>
              <button
                type="button"
                className="bank-summary-col bank-summary-result bank-summary-btn"
                aria-haspopup="dialog"
                aria-label={`Net movement: ${metrics.net > 0 ? '+' : metrics.net < 0 ? '−' : ''}₹${Math.abs(metrics.net).toLocaleString('en-IN', { maximumFractionDigits: 2 })}. View details`}
                onClick={() => setStatFocus('net')}
              >
                <span className="bank-summary-label">Net movement</span>
                <span className={`bank-summary-amount ${metrics.net > 0 ? 'is-positive' : metrics.net < 0 ? 'is-negative' : ''}`}>
                  {metrics.net > 0 ? '+' : metrics.net < 0 ? '−' : ''}₹{Math.abs(metrics.net).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                </span>
              </button>
            </div>
          </section>
        )}
        {bankOverviewDetail && bankOverviewDetail.breakdown?.length > 0 && (
          <section className="overview-card bank-viz-card" aria-label="Bank breakdown overview">
            <div className="sd-breakdown-bar">
              <AppSelect
                size="compact"
                prefix="By"
                ariaLabel="Bank breakdown criteria"
                value={bankBreakdownBy}
                onChange={setBankBreakdownBy}
                align="start"
                minWidth={142}
                options={DRAWER_BREAKDOWN_MODES.bank.map((bm) => ({ value: bm.id, label: bm.label }))}
              />
              <VizModeSwitch
                value={bankVizMode}
                onChange={setBankVizMode}
                ariaLabel="Bank chart style"
              />
            </div>
            <StatBreakdownViz
              vizMode={bankVizMode}
              items={bankOverviewDetail.breakdown}
              canClick
              onSelect={handleBankVizAction}
              totalLabel={bankOverviewDetail.heroValue}
            />
          </section>
        )}
        {statFocus && (
          <StatDetailDrawer
            key={`bank-drawer-${typeof statFocus === 'object' ? JSON.stringify(statFocus) : statFocus}-${selectedBanks.join('|')}-${selectedGateways.join('|')}`}
            mode="bank"
            kind={typeof statFocus === 'object' ? statFocus.kind : statFocus}
            records={allRecords}
            initialQuery={bankInitialQuery}
            onClose={() => setStatFocus(null)}
            onSelectRow={onSelectTxn ? (raw) => onSelectTxn(raw) : undefined}
          />
        )}

        {legacyGatewayRows.length > 0 && (
          <div className="import-banner is-warning" style={{ marginBottom: 6 }}>
            <span>
              {legacyGatewayRows.length} older {legacyGatewayRows.length === 1 ? 'row lists' : 'rows list'} a payment gateway ({legacyGatewayNames.join(', ')}) as the bank. Grouped as <strong>Unassigned Bank</strong> above — undo that import in <strong>Import → Recent imports</strong> or remap via <strong>Merge bank names</strong> (the gateway label is kept).
            </span>
          </div>
        )}

        {searchTerm.trim() && (
          <div className="active-search-banner" role="status">
            <span className="active-search-text">
              Search: <strong>“{searchTerm.trim()}”</strong> ({filtered.length.toLocaleString('en-IN')})
            </span>
            {onClearSearch && (
              <button type="button" className="active-search-clear" onClick={onClearSearch}>
                Clear
              </button>
            )}
          </div>
        )}
      </div>

      {(() => {
        const toolbar = (
          <div className={`bank-history-toolbar${bottomToolbarSlot ? ' is-docked' : ''}`} role="group" aria-label="Bank statement tools">
            {uniqueBanks.length > 0 && (
              <div className="bank-dropdown-anchor" ref={bankFilterRef}>
                <button
                  type="button"
                  className={`bank-dropdown-trigger dropdown-toggle${selectedBanks.length > 0 ? ' is-active' : ''}`}
                  aria-haspopup="listbox"
                  aria-expanded={bankFilterOpen}
                  aria-label={bankFilterOpen ? 'Close bank filter' : 'Filter by bank'}
                  title="Filter by bank"
                  onClick={() => setBankFilterOpen((prev) => !prev)}
                >
                  <span className="bank-dropdown-label">
                    {selectedBanks.length === 0
                      ? 'All banks'
                      : selectedBanks.length === 1
                      ? selectedBanks[0]
                      : `${selectedBanks.length} banks`}
                  </span>
                  <DropdownToggleIcon open={bankFilterOpen} />
                </button>

                <FloatingPanel
                  open={bankFilterOpen}
                  anchorRef={bankFilterRef}
                  onDismiss={() => setBankFilterOpen(false)}
                  align="end"
                  minWidth={228}
                  maxHeight={280}
                  className="combobox-panel bank-filter-panel"
                >
                  <div className="combobox-options custom-scrollbar" role="listbox" aria-label="Banks" aria-multiselectable="true">
                    <label className="bank-checkbox-option">
                      <input
                        type="checkbox"
                        checked={selectedBanks.length === 0}
                        onChange={() => setSelectedBanks([])}
                      />
                      <span className="bank-checkbox-name">All banks</span>
                      <span className="bank-checkbox-count">{allRecords.length.toLocaleString('en-IN')}</span>
                    </label>
                    {uniqueBanks.map((bName) => {
                      const count = bankCounts.get(bName) || 0
                      const checked = selectedBanks.includes(bName)
                      return (
                        <label key={bName} className="bank-checkbox-option">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setSelectedBanks((prev) =>
                                prev.includes(bName)
                                  ? prev.filter((item) => item !== bName)
                                  : [...prev, bName]
                              )
                            }}
                          />
                          <span className="bank-checkbox-name">{bName}</span>
                          <span className="bank-checkbox-count">{count.toLocaleString('en-IN')}</span>
                        </label>
                      )
                    })}
                  </div>
                </FloatingPanel>
              </div>
            )}

            {uniqueGateways.length > 0 && (
              <div className="bank-dropdown-anchor" ref={gatewayFilterRef}>
                <button
                  type="button"
                  className={`bank-dropdown-trigger dropdown-toggle${selectedGateways.length > 0 ? ' is-active' : ''}`}
                  aria-haspopup="listbox"
                  aria-expanded={gatewayFilterOpen}
                  aria-label={gatewayFilterOpen ? 'Close gateway filter' : 'Filter by payment gateway'}
                  title="Filter by payment gateway"
                  onClick={() => setGatewayFilterOpen((prev) => !prev)}
                >
                  <span className="bank-dropdown-label">
                    {selectedGateways.length === 0
                      ? 'All gateways'
                      : selectedGateways.length === 1
                      ? formatGatewayBadge(selectedGateways[0])
                      : `${selectedGateways.length} gateways`}
                  </span>
                  <DropdownToggleIcon open={gatewayFilterOpen} />
                </button>

                <FloatingPanel
                  open={gatewayFilterOpen}
                  anchorRef={gatewayFilterRef}
                  onDismiss={() => setGatewayFilterOpen(false)}
                  align="end"
                  minWidth={210}
                  maxHeight={260}
                  className="combobox-panel bank-filter-panel"
                >
                  <div className="combobox-options custom-scrollbar" role="listbox" aria-label="Payment gateways" aria-multiselectable="true">
                    <label className="bank-checkbox-option">
                      <input
                        type="checkbox"
                        checked={selectedGateways.length === 0}
                        onChange={() => setSelectedGateways([])}
                      />
                      <span className="bank-checkbox-name">All gateways</span>
                      <span className="bank-checkbox-count">{allRecords.length.toLocaleString('en-IN')}</span>
                    </label>
                    {uniqueGateways.map((gwName) => {
                      const count = gatewayCounts.get(gwName) || 0
                      const checked = selectedGateways.includes(gwName)
                      return (
                        <label key={gwName} className="bank-checkbox-option">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setSelectedGateways((prev) =>
                                prev.includes(gwName)
                                  ? prev.filter((item) => item !== gwName)
                                  : [...prev, gwName]
                              )
                            }}
                          />
                          <span className="bank-checkbox-name">{gwName}</span>
                          <span className="bank-checkbox-count">{count.toLocaleString('en-IN')}</span>
                        </label>
                      )
                    })}
                  </div>
                </FloatingPanel>
              </div>
            )}

            <button
              type="button"
              className="bank-dup-button"
              onClick={scanForBankDuplicates}
              disabled={scanningDups}
              title="Find duplicate transactions"
              aria-label={scanningDups ? 'Scanning for duplicates' : 'Find duplicates'}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
              <span className="bank-action-label">{scanningDups ? 'Scanning…' : 'Duplicates'}</span>
            </button>

            {onOpenImport && (
              <button
                type="button"
                className="bank-import-button"
                onClick={onOpenImport}
                title="Import bank statement"
                aria-label="Import bank statement"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></svg>
                <span className="bank-action-label">Import</span>
              </button>
            )}
          </div>
        )
        return bottomToolbarSlot ? createPortal(toolbar, bottomToolbarSlot) : toolbar
      })()}



      {/* Error Alert */}
      {error && (
        <div style={{ margin: '8px 0', padding: '8px 12px', background: 'var(--fin-negative-bg)', border: '1px solid var(--fin-negative-border)', color: 'var(--fin-negative)', borderRadius: 9, fontSize: 11.5, fontWeight: 550 }}>
          {error}
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && allRecords.length === 0 && (
        <div style={{ textAlign: 'center', padding: '36px 16px', color: 'var(--text-muted)', fontSize: 12 }}>
          <i className="fas fa-spinner fa-spin" style={{ marginRight: 6, fontSize: 16, color: 'var(--accent-600)' }} />
          Loading bank transactions...
        </div>
      )}

      {/* Empty State */}
      {!loading && allRecords.length === 0 && (
        <div style={{ textAlign: 'center', padding: '36px 16px', background: 'var(--bg-card)', borderRadius: 16, border: '1px dashed var(--border-color)', margin: '10px 0' }}>
          <div style={{ width: 48, height: 48, borderRadius: '50%', background: 'var(--accent-50)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px' }}>
            <i className="fas fa-university" style={{ fontSize: 22, color: 'var(--accent-600)' }} />
          </div>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>No Bank Statements Imported Yet</div>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 4, maxWidth: 280, margin: '6px auto 14px' }}>
            Import your PDF or CSV bank statement to search across bank history and auto-verify payment proofs.
          </div>
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <button
              onClick={onOpenImport}
              style={{
                padding: '9px 20px',
                borderRadius: 10,
                background: 'var(--accent-600)',
                color: '#fff',
                border: 'none',
                fontWeight: 650,
                fontSize: 12,
                cursor: 'pointer',
                boxShadow: '0 2px 8px rgba(40,99,72,0.22)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <i className="fas fa-file-import" style={{ fontSize: 13 }} />
              {allowNonCsvImport ? 'Import PDF / CSV Statement' : 'Import CSV Statement'}
            </button>
          </div>
        </div>
      )}

      {/* No search results */}
      {!loading && allRecords.length > 0 && filtered.length === 0 && (
        <div style={{ textAlign: 'center', padding: '24px 16px', color: 'var(--text-muted)', fontSize: 12, fontWeight: 500, background: 'var(--bg-card)', borderRadius: 12, border: '1px solid var(--border-color)' }}>
          No bank transactions match filter criteria.
          {searchTerm && <div>Searching for "<strong>{searchTerm}</strong>"</div>}
          <button
            onClick={() => { onClearSearch?.(); setSelectedBanks([]); setSelectedGateways([]) }}
            style={{ marginTop: 8, background: 'none', border: 'none', color: 'var(--accent-600)', fontSize: 11, fontWeight: 650, cursor: 'pointer', textDecoration: 'underline' }}
          >
            Clear Filters
          </button>
        </div>
      )}

      {/* Transaction List */}
      {filtered.length > 0 && (
        <>
          <ul className="txn-list" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {visibleRecords.map((r, index) => {
              const isCredit = Number(r.credit || 0) > 0 && !(Number(r.debit || 0) > 0)
              const amount = isCredit ? r.credit : r.debit
              const amtCls = isCredit ? 'positive' : 'negative'
              const amtSign = isCredit ? '+' : '-'
              const amtStr = `${amtSign}₹${Number(amount || 0).toLocaleString('en-IN')}`

              return (
                <li key={r.id} className="bank-record-row">
                  <div className="bank-record-top">
                    <button
                      type="button"
                      className={`bank-record-description${expandedRecord === r.id ? ' is-expanded' : ''}`}
                      aria-expanded={expandedRecord === r.id}
                      onClick={() => setExpandedRecord(expandedRecord === r.id ? null : r.id)}
                      title={r.description || 'No description'}
                    >
                      {r.description || 'No description'}
                    </button>
                    <span className={`txn-amount bank-record-amount ${amtCls}`}>{amtStr}</span>
                  </div>
                  <div className="bank-record-bottom">
                    <div className="bank-record-meta">
                      <span>{formatDate(r.date)}</span>
                      {r.bank && <span className="bank-meta-dot" aria-hidden="true">·</span>}
                      {r.bank && (
                        <span>
                          {r.bank}
                          {isPaymentGatewayName(r.bank) && <span className="bank-gateway-chip" title="Payment gateway stored as bank — use Bank Tools → Merge bank names to assign the real bank">Gateway</span>}
                        </span>
                      )}
                      {r.gateway && !isPaymentGatewayName(r.bank) && (
                        <span className="bank-gateway-chip" title={`Paid via ${r.gateway}`}>via {formatGatewayBadge(r.gateway)}</span>
                      )}
                      {r.balance != null && <span className="bank-meta-dot" aria-hidden="true">·</span>}
                      {r.balance != null && <span>Bal ₹{formatBalance(r.balance)}</span>}
                    </div>
                    <button
                      type="button"
                      className="bank-record-delete"
                      aria-label={`Delete bank entry ${formatDate(r.date)} ${amtStr}`}
                      disabled={deletingId === r.id}
                      title="Delete bank entry"
                      onClick={() => handleDelete(r)}
                    >
                      {deletingId === r.id ? '…' : (
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" />
                        </svg>
                      )}
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>

          {/* Load More Button */}
          {visibleCount < filtered.length && (
            <button
              type="button"
              onClick={() => setVisibleCount((prev) => prev + 50)}
              style={{
                width: '100%',
                marginTop: 12,
                padding: '10px 14px',
                borderRadius: 12,
                border: '1px solid var(--border-color)',
                background: 'var(--bg-card)',
                color: 'var(--accent-600)',
                fontSize: 11.5,
                fontWeight: 700,
                cursor: 'pointer',
                textAlign: 'center',
                boxShadow: '0 2px 6px rgba(0,0,0,0.03)',
              }}
            >
              ▼ Load More Transactions (Showing {visibleCount.toLocaleString('en-IN')} of {filtered.length.toLocaleString('en-IN')})
            </button>
          )}
        </>
      )}
    </div>
  )
}

export default memo(BankHistoryView)
