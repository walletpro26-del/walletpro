import useToolDialog from './useToolDialog'
import useHorizontalSwipe from './useHorizontalSwipe'
import { useState, useEffect, useId, useMemo, useRef, useDeferredValue } from 'react'
import { createPortal } from 'react-dom'
import EntryDrawer from './EntryDrawer'
import FloatingPanel from './FloatingPanel'
import AppSelect from './AppSelect.jsx'
import StatementPasswordPrompt from './StatementPasswordPrompt.jsx'
import { assessBankImportConfirmation, detectPaymentApp, isPaymentGatewayName, isUnknownBankName, matchImportDuplicates, resolveRealBankName, summarizeBanks } from '../utils/bankStatementParsers.js'
import ImportBankConfirmBar from './ImportBankConfirmBar.jsx'
import { db, auth } from '../firebase'
import { collection, getDocs, query, where, writeBatch, doc, addDoc, Timestamp, deleteDoc } from 'firebase/firestore'
import { saveSnapshot, loadSnapshot, invalidateSnapshot } from '../api/localCache'
import { showConfirm } from './CustomDialogModal'
import { fetchBankTransactionsFromFirestore, deleteBankTransactionsBulk, saveBankTransactionsBatch, deleteBankTransaction, invalidateBankInMemoryCache, parseSafeDate } from '../api/bankTransactions'
import { syncImportHistoryFromCloud } from '../api/importBatches'
import { appendTransactionHistory } from '../utils/transactionHistory'
import {
  appendImportHistoryEntry,
  buildImportHistoryEntry,
  detectFileTypeLabel,
  formatBatchBankLabel,
  formatFileSize,
  formatGatewayBadge,
  formatImportTimestamp,
  getImportRecordNoun,
  hasRealDocIds,
  isWithinUndoWindow,
  loadImportHistory,
  removeImportHistoryEntry,
} from '../utils/importHistory'

import {
  parsePdfWithGemini, MAX_PDF_SIZE_BYTES,
  getCachedConvertedStatements, deleteCachedConvertedStatement, downloadConvertedCsv
} from '../api/pdfExtractor'
import { importTaskQueue } from '../api/importTaskQueue'
import { checkCsvRateLimit, recordCsvImportSuccess } from '../api/csvRateLimit'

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

function extractBankTokens(str) {
  if (!str) return { nums: [], words: [], tags: [] }
  const s = String(str).toLowerCase().trim()
  const nums = s.match(/\b\d{5,18}\b/g) || []
  const tags = s.match(/\b(p2m|p2p|dr|cr|upi|neft|imps|ach|atm)\b/g) || []
  const ignoreSet = new Set(['upi', 'dr', 'cr', 'p2m', 'p2p', 'neft', 'imps', 'ach', 'atm', 'transfer', 'payment', 'by', 'to', 'for', 'bank', 'ltd', 'pvt'])
  const words = s.split(/[^a-z0-9]+/g).filter((w) => w.length > 2 && !ignoreSet.has(w) && !/^\d+$/.test(w))
  return { nums, words, tags }
}

function isBankDuplicateCheck(cand, existing) {
  const cDate = toLocalYMD(cand.date || cand.dateObj)
  const cAmt = parseFloat(cand.amount || cand.debit || cand.credit || 0) || 0
  const cDebit = parseFloat(cand.debit || 0) || 0
  const cCredit = parseFloat(cand.credit || 0) || 0
  const cDesc = (cand.description || cand.narration || '').trim()

  const eDate = toLocalYMD(existing.date || existing.dateObj)
  const eDebit = parseFloat(existing.debit || 0) || 0
  const eCredit = parseFloat(existing.credit || 0) || 0
  const eAmt = parseFloat(existing.amount || eDebit || eCredit || 0) || 0
  const eDesc = (existing.description || existing.narration || '').trim()

  const amtMatch = Math.abs(cAmt - eAmt) < 0.01 ||
    (cDebit > 0 && Math.abs(cDebit - eDebit) < 0.01) ||
    (cCredit > 0 && Math.abs(cCredit - eCredit) < 0.01)

  if (!amtMatch) return false

  const cTok = extractBankTokens(cDesc)
  const eTok = extractBankTokens(eDesc)

  if (cTok.nums.length > 0 && eTok.nums.length > 0) {
    if (cTok.nums.some((num) => eTok.nums.includes(num))) return true
  }

  const dateMatch = cDate === eDate
  const wordOverlap = cTok.words.length > 0 && eTok.words.length > 0 &&
    cTok.words.some((w) => eTok.words.includes(w))
  const tagOverlap = cTok.tags.length > 0 && eTok.tags.length > 0 &&
    cTok.tags.some((t) => eTok.tags.includes(t))

  if (dateMatch) {
    if (!cDesc || !eDesc || wordOverlap || tagOverlap || cDesc.toLowerCase().includes(eDesc.toLowerCase()) || eDesc.toLowerCase().includes(cDesc.toLowerCase())) {
      return true
    }
    return true
  }

  if (wordOverlap && amtMatch) return true
  return false
}

function getNormalizedBankName(rawBank) {
  if (!rawBank) return 'Bank'
  const trimmed = rawBank.trim()
  try {
    const aliases = JSON.parse(localStorage.getItem('wv_bank_aliases') || '{}')
    if (aliases[trimmed]) return aliases[trimmed]
    const lower = trimmed.toLowerCase()
    for (const [key, val] of Object.entries(aliases)) {
      if (key.toLowerCase() === lower) return val
    }
  } catch (e) {}
  return trimmed
}

export default function BankSearchModal({ uid, isAdmin = false, allowNonCsvImport = true, onClose, onMergeComplete }) {
  const [searchTerm, setSearchTerm] = useState('')
  const deferredSearchTerm = useDeferredValue(searchTerm)
  const [allRecords, setAllRecords] = useState(null)
  const filtered = useMemo(() => {
    const records = allRecords || []
    const query = deferredSearchTerm.trim().toLowerCase()
    if (!query) return records.slice(0, 50)
    const terms = query.split(/\s+/)
    return records.filter(record => terms.every(term => (record.searchStr || '').includes(term))).slice(0, 100)
  }, [allRecords, deferredSearchTerm])
  const [bankToolsOpen, setBankToolsOpen] = useState(false)
  const toolsAnchor = useRef(null)
  const toolsId = useId()
  const [loading, setLoading] = useState(false)
  const [aiParsing, setAiParsing] = useState(false)
  const [aiProgress, setAiProgress] = useState({ status: '', percent: 0 })
  const [error, setError] = useState('')
  const [importSuccess, setImportSuccess] = useState('')
  const [lastImportedBatch, setLastImportedBatch] = useState(null)
  const [undoingBatchId, setUndoingBatchId] = useState(null)
  const [bankImportHistory, setBankImportHistory] = useState(() => {
    const activeUid = uid || auth?.currentUser?.uid || localStorage.getItem('wv_last_uid') || ''
    return loadImportHistory(activeUid).filter((h) => h.mode === 'bank')
  })
  const [csvPreviewData, setCsvPreviewData] = useState(null)
  const [cachedStatements, setCachedStatements] = useState(() => getCachedConvertedStatements())
  const [passwordPrompt, setPasswordPrompt] = useState(null) // { file, fileType, error, busy }
  const [aiFallbackPrompt, setAiFallbackPrompt] = useState(null) // { file, reason }

  // Bank Merge State
  const [showMergeModal, setShowMergeModal] = useState(false)
  const [mergeSourceBank, setMergeSourceBank] = useState('')
  const [mergeTargetBank, setMergeTargetBank] = useState('')
  const [customTargetBank, setCustomTargetBank] = useState('')
  const [autoSaveAlias, setAutoSaveAlias] = useState(true)
  const [isMerging, setIsMerging] = useState(false)

  // Duplicate Scanner State
  const [showDupScanner, setShowDupScanner] = useState(false)
  const [dupClusters, setDupClusters] = useState([])
  const [scanningDups, setScanningDups] = useState(false)
  const [deletingDups, setDeletingDups] = useState(false)
  const previewSwipeHandlers = useHorizontalSwipe({
    enabled: !loading && !deletingDups && !showMergeModal && (Boolean(csvPreviewData) || showDupScanner),
    onPrev: () => {
      if (showDupScanner) setShowDupScanner(false)
      else setCsvPreviewData(null)
    },
  })

  function scanForBankDuplicates() {
    if (!allRecords || allRecords.length < 2) {
      setError('Not enough bank transactions loaded to scan for duplicates.')
      return
    }
    setScanningDups(true)
    setError('')
    setImportSuccess('')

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
        setImportSuccess('✨ Clean! No duplicate bank transactions found in your history.')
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
      const currentUid = uid || auth?.currentUser?.uid || ''
      await deleteBankTransactionsBulk(recordsToDelete, currentUid)

      const deletedIds = new Set(recordsToDelete.map((r) => r.id))
      const updatedAll = (allRecords || []).filter((r) => !deletedIds.has(r.id))

      setAllRecords(updatedAll)
      saveSnapshot('bank', updatedAll, currentUid)

      setShowDupScanner(false)
      setDupClusters([])
      setImportSuccess(`🎉 Successfully cleaned up ${recordsToDelete.length} duplicate transaction(s) from your Bank History!`)
    } catch (err) {
      setError('Failed to delete duplicates: ' + (err?.message || err))
    } finally {
      setDeletingDups(false)
    }
  }

  // Subscribe to background importTaskQueue for real-time updates across modal closes
  useEffect(() => {
    const unsubscribe = importTaskQueue.subscribe((task) => {
      if (task && task.mode === 'bank') {
        if (task.type === 'commit') {
          setLoading(!task.isComplete)
          if (task.error) setError('CSV Import Failed: ' + task.error)
          return
        }
        setAiProgress({ status: task.status, percent: task.percent })
        setAiParsing(!task.isComplete)
        if (task.error) {
          setError('PDF AI Extraction Error: ' + task.error)
        } else if (task.items && task.isComplete) {
          try {
            processBankExtractedItems(task.items)
          } catch (err) {
            setError('Extraction error: ' + (err?.message || 'Failed to process bank transactions'))
          }
          importTaskQueue.clearActiveTask()
        }
      }
    })
    return () => unsubscribe()
  }, [])

  // Restore saved preview draft if user previously closed modal
  useEffect(() => {
    const draft = importTaskQueue.getDraftPreview('bank')
    if (draft && draft.items && draft.items.length > 0) {
      const rehydrated = {
        ...draft,
        items: draft.items.map((i) => ({
          ...i,
          date: parseSafeDate(i.date),
        })),
      }
      setCsvPreviewData(rehydrated)
    }
  }, [])

  useEffect(() => {
    let active = true
    const currentUid = uid || auth?.currentUser?.uid || ''
    const histUid = currentUid || localStorage.getItem('wv_last_uid') || ''
    if (histUid) {
      syncImportHistoryFromCloud(histUid, isAdmin).then((merged) => {
        if (active) setBankImportHistory(merged.filter((h) => h.mode === 'bank'))
      })
    }

    // Check local cache first for instant display
    const cached = loadSnapshot('bank', currentUid) || loadSnapshot('bank')
    if (cached && cached.length > 0) {
      const rehydrated = cached.map((r) => ({
        ...r,
        date: parseSafeDate(r.dateObj || r.date),
        searchStr: `${parseSafeDate(r.dateObj || r.date).toLocaleDateString('en-IN')} ${r.description || ''} ${r.bank || ''} ${r.debit || ''} ${r.credit || ''} ${r.balance || ''}`.toLowerCase(),
      }))
      setAllRecords(rehydrated)
    } else {
      setAllRecords(null)
      setLoading(true)
    }

    setError('')
    fetchBankTransactionsFromFirestore(currentUid, isAdmin)
      .then(records => { if (active) setAllRecords(records) })
      .catch(err => console.warn('[BankSearchModal] loadRecords fallback error:', err?.message))
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [isAdmin, uid])

  function downloadCsvTemplate() {
    const sampleCsv = `Date,Bank,Description,Debit,Credit,Balance
2026-07-22,HDFC Bank,UPI/Swiggy/Order123,250,0,45000.00
2026-07-21,HDFC Bank,Salary Credited,0,55000,45250.00
2026-07-20,SBI,ATM Cash Withdrawal,2000,0,10250.50`

    const blob = new Blob([sampleCsv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'bank_transactions_template.csv'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  function processBankExtractedItems(rawList, meta = null) {
    if (!Array.isArray(rawList) || rawList.length === 0) {
      setError('No valid bank transactions extracted.')
      return
    }

    const normalized = rawList.map((row, idx) => {
      let d = new Date()
      if (row.date) {
        const parsed = parseSafeDate(row.date)
        if (!isNaN(parsed.getTime())) d = parsed
      }
      return {
        id: 'import_bank_' + idx + '_' + Date.now(),
        date: d,
        gateway: String(row.gateway || row.paymentApp || detectPaymentApp(row.bank) || detectPaymentApp(row.description || '') || '').trim(),
        bank: getNormalizedBankName(resolveRealBankName(row.bank, row.description || '', 'Unknown Bank')),
        description: row.description || 'Transaction',
        debit: parseFloat(row.debit) || 0,
        credit: parseFloat(row.credit) || 0,
        balance: row.balance != null && row.balance !== '' ? (parseFloat(row.balance) || 0) : null,
      }
    })
    const items = matchImportDuplicates(normalized, allRecords || [])

    const dupCount = items.filter((i) => i.isDuplicate).length
    const previewObj = {
      filename: meta?.fileName || 'statement',
      fileSize: meta?.sourceFile?.size || meta?.fileSize || 0,
      fileType: detectFileTypeLabel(meta?.fileName || '', meta?.fileType || ''),
      items,
      dupCount,
      formatLabel: meta?.formatLabel || '',
      bankConfident: meta?.bankConfident !== undefined ? Boolean(meta.bankConfident) : !items.some((i) => isUnknownBankName(i.bank)),
      bankConfirmed: meta?.bankConfident !== undefined ? Boolean(meta.bankConfident) && !items.some((i) => isUnknownBankName(i.bank)) : !items.some((i) => isUnknownBankName(i.bank)),
      fileGateway: meta?.gateway || items.find((i) => i.gateway)?.gateway || '',
      balanceCheck: meta?.balanceCheck || null,
      local: Boolean(meta?.local),
      sourceFile: meta?.sourceFile || null,
    }
    setCsvPreviewData(previewObj)
    // Do not persist File object into localStorage draft
    const { sourceFile, ...serializable } = previewObj
    importTaskQueue.saveDraftPreview('bank', serializable)
  }

  async function runLocalStatementImport(file, password = '') {
    setError('')
    setImportSuccess('')
    setAiFallbackPrompt(null)
    setAiParsing(true)
    setAiProgress({ status: password ? 'Unlocking statement locally…' : 'Reading statement locally…', percent: 12 })

    try {
      const { parseStatementFileLocally, StatementPasswordError } = await import('../utils/statementReader.js')
      try {
        const result = await parseStatementFileLocally(file, {
          password,
          onProgress: (status, percent) => setAiProgress({ status, percent }),
        })
        setPasswordPrompt(null)
        if (result.needsAiFallback) {
          setAiFallbackPrompt({ file, reason: result.reason || 'Could not recognize this layout automatically.' })
          return
        }
        processBankExtractedItems(result.items, {
          fileName: result.fileName || file.name,
          formatLabel: result.formatLabel,
          balanceCheck: result.balanceCheck,
          local: true,
          sourceFile: file,
        })
      } catch (err) {
        if (err instanceof StatementPasswordError || err?.name === 'StatementPasswordError') {
          setPasswordPrompt({
            file,
            fileType: err.fileType || (file.name.toLowerCase().endsWith('.pdf') ? 'pdf' : 'excel'),
            error: err.code === 'WRONG_PASSWORD' ? err.message : '',
            busy: false,
          })
          return
        }
        throw err
      }
    } catch (err) {
      setPasswordPrompt(null)
      setError('Local Parsing Failed: ' + (err?.message || 'Could not read this file.'))
    } finally {
      setAiParsing(false)
      setAiProgress({ status: '', percent: 0 })
    }
  }

  async function handleCsvFileSelect(e) {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''

    setError('')
    setImportSuccess('')
    setPasswordPrompt(null)
    setAiFallbackPrompt(null)

    const lowerName = file.name.toLowerCase()
    const isPureCsv = lowerName.endsWith('.csv') || file.type === 'text/csv'
    const isLocalParsable = isPureCsv || /.(pdf|xlsx|xls|tsv|txt)$/.test(lowerName)

    if (!isPureCsv) {
      if (!allowNonCsvImport) {
        setError('⚠️ Non-CSV (PDF/Excel/Image/Audio) import feature is disabled by Admin. Only CSV file imports are currently permitted.')
        return
      }

      if (isLocalParsable) {
        await runLocalStatementImport(file)
        return
      }

      if (file.size > MAX_PDF_SIZE_BYTES) {
        const mb = (file.size / (1024 * 1024)).toFixed(1)
        setError(`File size (${mb} MB) exceeds the 10 MB AI upload limit. Please select a smaller file.`)
        return
      }

      // Image / Word / non-tabular formats go straight to AI extraction
      importTaskQueue.startPdfParsingTask({
        file,
        mode: 'bank',
        isAdmin,
      })
      return
    }

    // Enforce CSV import rate limit for non-admin users
    const limitCheck = checkCsvRateLimit(isAdmin)
    if (!limitCheck.allowed) {
      setError(limitCheck.reason)
      return
    }

    try {
      const text = await file.text()
      const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
      if (lines.length < 2) {
        throw new Error('CSV file must contain a header row and at least 1 data row.')
      }

      function parseCSVLine(line) {
        const row = []
        let current = ''
        let inQuotes = false
        for (let i = 0; i < line.length; i++) {
          const char = line[i]
          if (char === '"' || char === "'") {
            inQuotes = !inQuotes
          } else if (char === ',' && !inQuotes) {
            row.push(current.trim())
            current = ''
          } else {
            current += char
          }
        }
        row.push(current.trim())
        return row
      }

      const headers = parseCSVLine(lines[0])

      function findCol(headers, names) {
        const cleanHeaders = headers.map(h => h.toLowerCase().replace(/[^a-z0-9]/g, ''))
        for (const name of names) {
          const target = name.toLowerCase().replace(/[^a-z0-9]/g, '')
          const idx = cleanHeaders.findIndex(h => h.includes(target))
          if (idx !== -1) return idx
        }
        return -1
      }

      const dateIdx = findCol(headers, ['date', 'txndate', 'transactiondate', 'valuedate', 'postdate', 'dt'])
      const bankIdx = findCol(headers, ['bank', 'bankname', 'institution', 'account', 'branch'])
      const descIdx = findCol(headers, ['description', 'particulars', 'narration', 'details', 'remark', 'remarks', 'payee'])
      const debitIdx = findCol(headers, ['debit', 'withdrawal', 'dr', 'out', 'paidout', 'debitamount'])
      const creditIdx = findCol(headers, ['credit', 'deposit', 'cr', 'in', 'paidin', 'creditamount'])
      const amountIdx = findCol(headers, ['amount', 'amt', 'transactionamount', 'val'])
      const balIdx = findCol(headers, ['balance', 'bal', 'closingbalance', 'runningbalance', 'availbal'])

      if (dateIdx === -1 && debitIdx === -1 && creditIdx === -1 && amountIdx === -1) {
        throw new Error('CSV headers not recognized. Download template to view expected format.')
      }

      function parseCsvDate(str) {
        if (!str) return new Date()
        const clean = str.replace(/["']/g, '').trim()
        const direct = new Date(clean)
        if (!isNaN(direct.getTime())) return direct

        const parts = clean.split(/[- .:/]/)
        if (parts.length >= 3) {
          let day, month, year
          const monthNames = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 }
          const pm = parts[1].toLowerCase().substring(0, 3)

          if (parts[0].length === 4) {
            year = parseInt(parts[0], 10)
            month = monthNames[pm] !== undefined ? monthNames[pm] : (parseInt(parts[1], 10) - 1)
            day = parseInt(parts[2], 10)
          } else {
            day = parseInt(parts[0], 10)
            month = monthNames[pm] !== undefined ? monthNames[pm] : (parseInt(parts[1], 10) - 1)
            year = parseInt(parts[2], 10)
            if (year < 100) year += 2000
          }
          const dt = new Date(year, month, day)
          if (!isNaN(dt.getTime())) return dt
        }
        return new Date()
      }

      function parseNum(val) {
        if (!val) return 0
        const clean = String(val).replace(/[^0-9.-]/g, '')
        const num = parseFloat(clean)
        return isNaN(num) ? 0 : num
      }

      const items = []
      for (let i = 1; i < lines.length; i++) {
        const row = parseCSVLine(lines[i])
        if (row.length === 0 || (row.length === 1 && !row[0])) continue

        const dateObj = dateIdx !== -1 ? parseCsvDate(row[dateIdx]) : new Date()
        const bank = bankIdx !== -1 ? (row[bankIdx] || 'Bank') : 'Bank'
        const description = descIdx !== -1 ? (row[descIdx] || '') : ''
        
        let debit = 0, credit = 0
        if (debitIdx !== -1) debit = parseNum(row[debitIdx])
        if (creditIdx !== -1) credit = parseNum(row[creditIdx])
        if (debit === 0 && credit === 0 && amountIdx !== -1) {
          const amt = parseNum(row[amountIdx])
          if (amt < 0) debit = Math.abs(amt)
          else credit = amt
        }

        const balance = balIdx !== -1 ? parseNum(row[balIdx]) : 0

        items.push({
          date: dateObj,
          bank,
          description,
          debit,
          credit,
          balance: balIdx !== -1 && row[balIdx] !== '' ? balance : null,
        })
      }

      const dedupedItems = matchImportDuplicates(items, allRecords || [])
      items.splice(0, items.length, ...dedupedItems)

      if (items.length === 0) {
        throw new Error('No valid bank transactions found in this CSV file.')
      }

      const dupCount = items.filter(i => i.isDuplicate).length
      const csvBankConfident = !items.some((i) => isUnknownBankName(i.bank))
      setCsvPreviewData({ filename: file.name, fileSize: file.size || 0, fileType: detectFileTypeLabel(file.name, 'CSV'), formatLabel: 'CSV', bankConfident: csvBankConfident, bankConfirmed: csvBankConfident, fileGateway: items.find((i) => i.gateway)?.gateway || '', items, dupCount })
    } catch (err) {
      setError('CSV Parsing Failed: ' + (err?.message || 'Invalid format'))
    }
  }

  function handleApplyBankToPreview(bankName, { onlyUnknown = false } = {}) {
    const clean = String(bankName || '').trim()
    if (!clean) return
    setCsvPreviewData((prev) => {
      if (!prev) return prev
      const nextItems = prev.items.map((item) => {
        if (onlyUnknown && !isUnknownBankName(item.bank)) return item
        return { ...item, bank: clean }
      })
      const remainingUnknown = nextItems.some((i) => isUnknownBankName(i.bank))
      return { ...prev, items: nextItems, bankConfident: !remainingUnknown, bankConfirmed: !remainingUnknown }
    })
  }

  function togglePreviewItem(index) {
    if (!csvPreviewData) return
    setCsvPreviewData((prev) => {
      const next = [...prev.items]
      next[index] = { ...next[index], selected: !next[index].selected }
      return { ...prev, items: next }
    })
  }

  function toggleSelectAllPreview(selectVal) {
    if (!csvPreviewData) return
    setCsvPreviewData((prev) => ({
      ...prev,
      items: prev.items.map((item) => ({ ...item, selected: selectVal })),
    }))
  }

  async function confirmCsvImport() {
    if (!csvPreviewData) return
    const selectedItems = csvPreviewData.items.filter((i) => i.selected)
    if (selectedItems.length === 0) {
      setError('Please select at least one transaction to import.')
      return
    }

    const limitCheck = checkCsvRateLimit(isAdmin)
    if (!limitCheck.allowed) {
      setError(limitCheck.reason)
      return
    }

    setLoading(true)
    setError('')
    setImportSuccess('')

    const currentUid = uid || auth?.currentUser?.uid || ''
    if (!currentUid) {
      setError('Authentication required. Please refresh or re-login to import bank transactions.')
      setLoading(false)
      return
    }

    importTaskQueue.startBatchCommitTask({
      mode: 'bank',
      count: selectedItems.length,
      commitFn: async (updateProgress) => {
        updateProgress(50, `Saving ${selectedItems.length} bank transactions…`)
        const bankSummary = summarizeBanks(selectedItems)
        const bankName = bankSummary.primaryBank
        const bankNames = bankSummary.bankNames
        const gateway = String(selectedItems.find((i) => i.gateway)?.gateway || '').trim()
        const batchId = 'batch_bank_' + Date.now()
        const activeFileName = csvPreviewData.filename || ''
        const activeFileSize = csvPreviewData.fileSize || csvPreviewData.sourceFile?.size || 0
        const activeFileType = detectFileTypeLabel(activeFileName, csvPreviewData.fileType || '')
        const activeFormatLabel = csvPreviewData.formatLabel || ''
        const importedAt = new Date().toISOString()
        const batchMeta = { fileName: activeFileName, fileSize: activeFileSize, fileType: activeFileType, formatLabel: activeFormatLabel, bankName, bankNames, gateway, importedAt }
        const res = await saveBankTransactionsBatch(currentUid, selectedItems, bankName, batchId, batchMeta)
        const docIds = res?.docIds || []
        const savedRecords = Array.isArray(res?.records) && res.records.length > 0 ? res.records : []
        const batchEntry = buildImportHistoryEntry({
          batchId,
          mode: 'bank',
          items: selectedItems,
          docIds,
          fileName: activeFileName,
          fileSize: activeFileSize,
          fileType: activeFileType,
          formatLabel: activeFormatLabel,
          bankName,
          bankNames,
          gateway,
          source: 'cloud',
          now: importedAt,
        })
        const updatedHist = appendImportHistoryEntry(batchEntry, currentUid)
        setBankImportHistory(updatedHist.filter((h) => h.mode === 'bank'))
        setLastImportedBatch(batchEntry)

        // Record successful CSV import timestamp
        recordCsvImportSuccess()

        const combined = [...savedRecords, ...(allRecords || [])].sort((a, b) => b.date - a.date)
        setAllRecords(combined)
        saveSnapshot('bank', combined, currentUid)
        setCsvPreviewData(null)
        setImportSuccess(`Imported ${selectedItems.length} bank ${selectedItems.length === 1 ? 'transaction' : 'transactions'}${csvPreviewData.filename ? ` from ${csvPreviewData.filename}` : ''}.`)
        onMergeComplete?.(true)
        return combined
      },
    })
  }

  async function handleUndoBankBatch(batchToUndo) {
    if (!batchToUndo) return
    if (!hasRealDocIds(batchToUndo)) {
      setError('This older import entry was saved before exact batch tracking was enabled and cannot be undone automatically. Use Find duplicates or delete individual rows.')
      return
    }
    if (!isWithinUndoWindow(batchToUndo)) {
      setError('The 90-day undo window for this import has expired. Your data remains safely stored in Firebase.')
      return
    }
    const currentUid = uid || auth?.currentUser?.uid || localStorage.getItem('wv_last_uid') || ''
    if (!currentUid) {
      setError('Please sign in again before undoing an import.')
      return
    }
    setUndoingBatchId(batchToUndo.batchId)
    setError('')
    try {
      const removedIdSet = new Set(batchToUndo.docIds)
      for (const id of batchToUndo.docIds) {
        await deleteBankTransaction(id, null, currentUid)
      }
      const remaining = (allRecords || []).filter((r) => !removedIdSet.has(r.id) && !removedIdSet.has(r.parentDocId))
      setAllRecords(remaining)
      saveSnapshot('bank', remaining, currentUid)
      invalidateSnapshot('bank', currentUid)
      invalidateBankInMemoryCache(currentUid)
      const updatedHist = removeImportHistoryEntry(batchToUndo.batchId, currentUid)
      setBankImportHistory(updatedHist.filter((h) => h.mode === 'bank'))
      if (lastImportedBatch?.batchId === batchToUndo.batchId) {
        setLastImportedBatch(null)
        setImportSuccess('')
      }
      onMergeComplete?.(true)
    } catch (err) {
      setError('Failed to undo import: ' + (err?.message || 'Error'))
    } finally {
      setUndoingBatchId(null)
    }
  }

  async function handleDeleteRecord(id) {
    if (!id) return
    const confirmed = await showConfirm({
      title: 'Delete Bank Record',
      message: 'Are you sure you want to delete this bank record?',
      confirmText: 'Delete Record',
      cancelText: 'Cancel',
      variant: 'danger',
      icon: '🗑️',
    })
    if (!confirmed) return

    try {
      await deleteDoc(doc(db, 'bankTransactions', id))
      const updated = (allRecords || []).filter((r) => r.id !== id)
      setAllRecords(updated)
      saveSnapshot('bank', updated)
      setImportSuccess('✔ Bank transaction deleted.')
      setTimeout(() => setImportSuccess(''), 3000)
    } catch (err) {
      setError('Failed to delete record: ' + (err?.message || 'Error'))
    }
  }

  async function handlePerformBankMerge() {
    const src = mergeSourceBank.trim()
    const target = (customTargetBank.trim() || mergeTargetBank.trim())

    if (!src) {
      setError('Please select a source bank name to merge.')
      return
    }
    if (!target) {
      setError('Please select or type a target bank name.')
      return
    }
    if (src.toLowerCase() === target.toLowerCase()) {
      setError('Source and target bank names cannot be identical.')
      return
    }

    setIsMerging(true)
    setError('')

    const currentUid = uid || auth?.currentUser?.uid || ''
    try {
      const matching = (allRecords || []).filter((r) => r.bank.toLowerCase() === src.toLowerCase())

      if (matching.length === 0) {
        setError(`No records found with bank name "${src}".`)
        setIsMerging(false)
        return
      }

      const mergeAt = new Date().toISOString()
      const editorEmail = auth?.currentUser?.email || ''
      const histById = new Map()

      const preserveGateway = isPaymentGatewayName(src) ? src : ''
      // Perform Firestore updates for both single docs and batched array docs
      const singleMatches = matching.filter((rec) => !rec.parentDocId)
      const batchGroups = new Map()
      matching.filter((rec) => rec.parentDocId).forEach((rec) => {
        if (!batchGroups.has(rec.parentDocId)) batchGroups.set(rec.parentDocId, new Set())
        batchGroups.get(rec.parentDocId).add(rec.id)
      })

      const batchSize = 200
      for (let i = 0; i < singleMatches.length; i += batchSize) {
        const chunk = singleMatches.slice(i, i + batchSize)
        const batch = writeBatch(db)
        chunk.forEach((rec) => {
          const nextGw = rec.gateway || preserveGateway
          const hist = appendTransactionHistory('bank', rec, { bank: target }, {
            at: mergeAt,
            by: editorEmail,
            source: 'merge',
            action: 'updated',
          })
          histById.set(rec.id, hist)
          if (rec.id && !rec.id.startsWith('imported_')) {
            const docRef = doc(db, 'bankTransactions', rec.id)
            batch.update(docRef, {
              bank: target,
              ...(nextGw ? { gateway: nextGw } : {}),
              createdAt: hist.createdAt,
              updatedAt: hist.updatedAt,
              editCount: hist.editCount,
              editHistory: hist.editHistory,
            })
          }
        })
        await batch.commit()
      }

      for (const [parentId, idSet] of batchGroups.entries()) {
        const snap = await getDocs(query(collection(db, 'bankTransactions'), where('__name__', '==', parentId)))
        if (!snap || snap.empty) continue
        const docData = snap.docs[0].data()
        if (!Array.isArray(docData.items)) continue
        const updatedItems = docData.items.map((item, idx) => {
          const itemId = item.id || `${parentId}_idx_${idx}`
          if (!idSet.has(itemId) && !idSet.has(item.id)) return item
          const nextGw = item.gateway || preserveGateway
          const hist = appendTransactionHistory('bank', { ...item, id: itemId }, { bank: target }, {
            at: mergeAt,
            by: editorEmail,
            source: 'merge',
            action: 'updated',
          })
          histById.set(itemId, hist)
          return {
            ...item,
            bank: target,
            ...(nextGw ? { gateway: nextGw } : {}),
            updatedAt: hist.updatedAt,
            editCount: hist.editCount,
            editHistory: hist.editHistory,
          }
        })
        const b = writeBatch(db)
        b.update(doc(db, 'bankTransactions', parentId), {
          items: updatedItems,
          ...(docData.bank && docData.bank.toLowerCase() === src.toLowerCase() ? { bank: target } : {}),
          ...(preserveGateway ? { gateway: preserveGateway } : {}),
          updatedAt: Timestamp.now(),
        })
        await b.commit()
      }

      // Save alias mapping if enabled
      if (autoSaveAlias) {
        try {
          const aliases = JSON.parse(localStorage.getItem('wv_bank_aliases') || '{}')
          aliases[src] = target
          localStorage.setItem('wv_bank_aliases', JSON.stringify(aliases))
        } catch (e) {}
      }

      // Update local state & snapshot
      const updatedRecords = (allRecords || []).map((r) => {
        if (r.bank.toLowerCase() === src.toLowerCase()) {
          const hist = histById.get(r.id) || appendTransactionHistory('bank', r, { bank: target }, {
            at: mergeAt,
            by: editorEmail,
            source: 'merge',
            action: 'updated',
          })
          const nextGw = r.gateway || preserveGateway
          return {
            ...r,
            bank: target,
            ...(nextGw ? { gateway: nextGw } : {}),
            createdAt: hist.createdAt,
            updatedAt: hist.updatedAt,
            editCount: hist.editCount,
            editHistory: hist.editHistory,
            searchStr: `${r.date.toLocaleDateString('en-IN')} ${r.description || ''} ${target} ${nextGw || ''} ${r.debit || ''} ${r.credit || ''} ${r.balance || ''}`.toLowerCase(),
          }
        }
        return r
      })

      setAllRecords(updatedRecords)
      saveSnapshot('bank', updatedRecords, currentUid)
      invalidateSnapshot('bank', currentUid)
      onMergeComplete?.()
      setShowMergeModal(false)
      setImportSuccess(`🎉 Successfully merged ${matching.length} records from "${src}" into "${target}" across Firebase!`)
      setTimeout(() => setImportSuccess(''), 4000)
    } catch (err) {
      setError('Failed to merge bank records: ' + (err?.message || 'Error updating database'))
    } finally {
      setIsMerging(false)
    }
  }

  function formatDate(d) {
    try { return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' }) }
    catch { return '' }
  }

  const selectedPreviewItems = csvPreviewData ? csvPreviewData.items.filter((i) => i.selected) : []
  const selectedPreviewCount = selectedPreviewItems.length
  const previewBankBlocked = selectedPreviewCount > 0 && (selectedPreviewItems.some((i) => isUnknownBankName(i.bank)) || (csvPreviewData?.bankConfident === false && !csvPreviewData?.bankConfirmed))
  const allSelected = csvPreviewData && csvPreviewData.items.every((i) => i.selected)

  const latestByBank = useMemo(() => (allRecords || []).reduce((dates, record) => {
    const bank = (record.bank || 'Bank').trim()
    if (!dates[bank] || record.date > dates[bank]) dates[bank] = record.date
    return dates
  }, Object.create(null)), [allRecords])
  const bankNames = Object.keys(latestByBank)

  const dialogRef = useToolDialog(onClose)

  return createPortal(
    <div className="modal-overlay drawer-overlay" style={{ zIndex: 120 }}>
      <div className="modal-backdrop" onClick={onClose}></div>
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="bank-drawer-title" {...previewSwipeHandlers}
        className="modal-container bank-tools-drawer">
        <header className="tool-dialog-header bank-tools-header">
          <div className="bank-tools-title">
            <h3 id="bank-drawer-title">{csvPreviewData ? 'CSV import preview' : 'Bank history'}</h3>
            {!csvPreviewData && allRecords && <span>{allRecords.length.toLocaleString('en-IN')} transactions</span>}
          </div>
          {!csvPreviewData && (
            <label className="bank-tools-import">
              {aiParsing ? 'Processing…' : (isAdmin || allowNonCsvImport ? 'Import' : 'Import CSV')}
              <input type="file" aria-label="Import bank statement"
                accept={isAdmin || allowNonCsvImport ? '.pdf,.csv,.tsv,.xlsx,.xls,.txt,.ofx,.qfx,.qif,.mt940,.sta,.940,.xml,.doc,.docx,.png,.jpg,.jpeg,.webp,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/plain,application/xml,image/*' : '.csv,text/csv'}
                disabled={aiParsing} onChange={handleCsvFileSelect} />
            </label>
          )}
          <button type="button" className="modal-close" aria-label="Close bank history" onClick={onClose}>×</button>
        </header>

        {/* ── AI Progress Banner ── */}
        {aiParsing && (
          <div style={{ margin: '10px 16px 0', padding: '12px 14px', background: 'var(--accent-50)', border: '1px solid var(--accent-border)', borderRadius: 'var(--radius-md)', textAlign: 'center' }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent-700)', marginBottom: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <i className="fas fa-circle-notch fa-spin" /> {aiProgress.status || 'Extracting PDF Statement...'}
            </div>
            <div style={{ width: '90%', height: 6, background: 'var(--bg-elevated)', borderRadius: 99, margin: '6px auto 4px', overflow: 'hidden' }}>
              <div
                style={{
                  height: '100%',
                  width: `${aiProgress.percent || 15}%`,
                  background: 'var(--accent-600)',
                  borderRadius: 99,
                  transition: 'width 0.35s ease-in-out',
                }}
              />
            </div>
            <div style={{ fontSize: 9.5, fontWeight: 800, color: 'var(--accent-600)' }}>
              {aiProgress.percent || 15}% Completed
            </div>
          </div>
        )}
        {passwordPrompt && (
          <StatementPasswordPrompt
            fileName={passwordPrompt.file?.name || ''}
            fileType={passwordPrompt.fileType}
            error={passwordPrompt.error}
            busy={passwordPrompt.busy || aiParsing}
            onCancel={() => setPasswordPrompt(null)}
            onSubmit={async (pwd) => {
              const targetFile = passwordPrompt.file
              setPasswordPrompt((prev) => (prev ? { ...prev, busy: true, error: '' } : prev))
              await runLocalStatementImport(targetFile, pwd)
            }}
          />
        )}
        {aiFallbackPrompt && (
          <div className="stmt-fallback-card" role="status">
            <p>{aiFallbackPrompt.reason}</p>
            <div className="stmt-lock-actions">
              <button type="button" className="btn-outline" onClick={() => setAiFallbackPrompt(null)}>Dismiss</button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  const target = aiFallbackPrompt.file
                  setAiFallbackPrompt(null)
                  if (target.size > MAX_PDF_SIZE_BYTES) { setError(`File size (${(target.size / (1024 * 1024)).toFixed(1)} MB) exceeds the 10 MB AI upload limit.`); return }
                  importTaskQueue.startPdfParsingTask({ file: target, mode: 'bank', isAdmin })
                }}
              >
                Run AI extraction
              </button>
            </div>
          </div>
        )}
        {error && <div className="error-banner" style={{ margin: '10px 16px 0' }}>{error}</div>}
        {importSuccess && (
          <div className="import-success-card" role="status" style={{ margin: '10px 12px 0' }}>
            <div className="import-success-copy">
              <strong>{importSuccess}</strong>
              {lastImportedBatch?.dateRange && <span>{lastImportedBatch.dateRange}</span>}
            </div>
            {lastImportedBatch && hasRealDocIds(lastImportedBatch) && (
              <button
                type="button"
                className="import-undo-btn"
                disabled={undoingBatchId === lastImportedBatch.batchId}
                onClick={() => handleUndoBankBatch(lastImportedBatch)}
              >
                {undoingBatchId === lastImportedBatch.batchId ? 'Undoing…' : 'Undo'}
              </button>
            )}
          </div>
        )}
        {!csvPreviewData && bankImportHistory.length > 0 && (
          <div className="import-section-box" style={{ margin: '8px 12px 0' }}>
            <div className="import-section-toggle" style={{ cursor: 'default' }}>
              <span>Recent bank imports · 90 days ({bankImportHistory.length})</span>
            </div>
            <div className="import-history-list custom-scrollbar" style={{ maxHeight: 156 }}>
              {bankImportHistory.map((batch) => {
                const bankLabel = formatBatchBankLabel(batch)
                const label = bankLabel || batch.fileName || 'Bank import'
                const gwLabel = formatGatewayBadge(batch.gateway)
                const countText = batch.count > 0 ? `${batch.count} ${getImportRecordNoun('bank', batch.count)}` : `${batch.docIds?.length || 0} batch`
                const fileParts = [
                  batch.fileName || '',
                  batch.fileType || '',
                  batch.fileSize ? formatFileSize(batch.fileSize) : '',
                  batch.formatLabel && batch.formatLabel !== batch.fileType ? batch.formatLabel : '',
                ].filter(Boolean)
                const subParts = [
                  fileParts.length ? fileParts.join(' · ') : '',
                  `Imported ${formatImportTimestamp(batch.importedAt || batch.date, { compact: true })}`,
                  batch.docIds?.length > 1 ? `${batch.docIds.length} chunks` : '',
                  !fileParts.length ? 'Older import (file name not stored)' : '',
                ].filter(Boolean)
                return (
                  <div key={batch.batchId} className="import-history-row">
                    <div className="import-history-main">
                      <div className="import-history-top">
                        <span className="import-mode-badge is-bank">Bank</span>
                        <span className="import-history-title" title={label}>{label}</span>
                        {gwLabel && <span className="import-gateway-chip" title={`Imported via ${batch.gateway}`}>via {gwLabel}</span>}{batch.gatewayAsBankCount > 0 && <span className="import-warn-chip" title="This import stored a payment gateway in the Bank column — click Undo to remove and re-import cleanly">⚠ {batch.gatewayAsBankCount} as {formatGatewayBadge(batch.gatewayAsBankLabels?.[0] || 'gateway')}</span>}
                      </div>
                      <div className="import-history-meta">
                        <span className="import-history-stat-strong">{countText}</span>
                        {batch.dateRange && <span>{batch.dateRange}</span>}
                      </div>
                      <span className="import-history-sub">{subParts.join(' · ')}</span>
                    </div>
                    <div className="import-row-actions">
                      {batch.canUndo ? (
                        <>
                          <button
                            type="button"
                            className="import-undo-btn"
                            disabled={undoingBatchId === batch.batchId}
                            onClick={() => handleUndoBankBatch(batch)}
                          >
                            {undoingBatchId === batch.batchId ? 'Undoing…' : 'Undo'}
                          </button>
                          {batch.daysLeft > 0 && <span className="import-days-left">{batch.daysLeft}d left</span>}
                        </>
                      ) : (
                        <div className="import-row-actions-inline">
                          <span className="import-legacy-note">Legacy</span>
                          <button
                            type="button"
                            className="import-chip-btn is-danger"
                            aria-label={`Remove ${label} from history`}
                            onClick={() => {
                              const activeUid = uid || auth?.currentUser?.uid || localStorage.getItem('wv_last_uid') || ''
                              setBankImportHistory(removeImportHistoryEntry(batch.batchId, activeUid).filter((h) => h.mode === 'bank'))
                            }}
                          >
                            ×
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* ── Previously AI-Converted Statements (Local Device Cache) ── */}
        {!csvPreviewData && cachedStatements && cachedStatements.length > 0 && (
          <div style={{ margin: '10px 16px 0', background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: 12, padding: '10px 12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--accent-600)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <span>📋 Previously AI-Converted Statements</span>
                <span style={{ fontSize: 9.5, background: 'var(--accent-50)', color: 'var(--accent-700)', border: '1px solid var(--accent-200)', padding: '1px 6px', borderRadius: 10, fontWeight: 650 }}>
                  {cachedStatements.length} cached locally
                </span>
              </div>
              <div style={{ fontSize: 9.5, color: 'var(--text-muted)' }}>
                Zero AI credits &amp; zero Firebase usage
              </div>
            </div>
            <div className="custom-scrollbar" style={{ maxHeight: 130, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
              {cachedStatements.map((c) => (
                <div key={c.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 10px', background: 'var(--bg-subtle)', borderRadius: 8, border: '1px solid var(--border-color)' }}>
                  <div style={{ flex: 1, minWidth: 0, paddingRight: 8 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      📄 {c.fileName}
                    </div>
                    <div style={{ fontSize: 9.5, color: 'var(--text-muted)' }}>
                      {new Date(c.convertedDate).toLocaleDateString('en-IN')} • {c.recordCount} transactions extracted
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                    <button
                      type="button"
                      onClick={() => downloadConvertedCsv(c.items, c.fileName, c.mode || 'bank')}
                      style={{ padding: '3px 8px', borderRadius: 4, border: '1px solid var(--emerald-500)', background: 'var(--emerald-50)', color: 'var(--emerald-600)', fontSize: 10, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 3 }}
                      title="Download converted CSV file to phone"
                    >
                      <i className="fas fa-download" style={{ fontSize: 9 }} /> CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => processBankExtractedItems(c.items)}
                      style={{ padding: '3px 8px', borderRadius: 4, border: 'none', background: 'var(--accent-600)', color: '#fff', fontSize: 10, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 3 }}
                      title="Instantly re-import transactions into App without AI"
                    >
                      <i className="fas fa-bolt" style={{ fontSize: 9 }} /> Re-Import
                    </button>
                    <button
                      type="button"
                      onClick={() => setCachedStatements(deleteCachedConvertedStatement(c.id))}
                      style={{ padding: '3px 6px', borderRadius: 4, border: 'none', background: 'transparent', color: 'var(--text-muted)', fontSize: 10, cursor: 'pointer' }}
                      title="Remove from local cache"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── CSV Preview Step ── */}
        {csvPreviewData ? (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', marginTop: 8 }}>
            <div style={{ padding: '10px 16px', background: 'var(--slate-50)', borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)' }}>
                  File: <span style={{ color: 'var(--accent-600)' }}>{csvPreviewData.filename}</span>
                </div>
                <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                  {selectedPreviewCount} of {csvPreviewData.items.length} transactions selected
                  {csvPreviewData.dupCount > 0 && (
                    <span style={{ color: 'var(--amber-700)', marginLeft: 6, fontWeight: 700 }}>
                      ({csvPreviewData.dupCount} duplicates auto-unchecked)
                    </span>
                  )}
                </div>
                {(csvPreviewData.formatLabel || csvPreviewData.balanceCheck?.checked > 0 || csvPreviewData.local) && (
                  <div className="stmt-meta-row">
                    {csvPreviewData.local && (
                      <span className="stmt-meta-pill is-ok">On-device · Free</span>
                    )}
                    {csvPreviewData.formatLabel && (
                      <span className="stmt-meta-pill">{csvPreviewData.formatLabel}</span>
                    )}
                    {csvPreviewData.balanceCheck?.checked > 0 && (
                      <span className={`stmt-meta-pill ${csvPreviewData.balanceCheck.ok ? 'is-ok' : 'is-warn'}`}>
                        {csvPreviewData.balanceCheck.ok ? '✓' : '⚠'} Balance {csvPreviewData.balanceCheck.matched}/{csvPreviewData.balanceCheck.checked}
                      </span>
                    )}
                    {csvPreviewData.sourceFile && csvPreviewData.balanceCheck?.checked > 0 && !csvPreviewData.balanceCheck.ok && (
                      <button
                        type="button"
                        className="stmt-meta-link"
                        onClick={() => {
                          const target = csvPreviewData.sourceFile
                          setCsvPreviewData(null)
                          importTaskQueue.startPdfParsingTask({ file: target, mode: 'bank', isAdmin })
                        }}
                      >
                        Try AI instead
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                {csvPreviewData.dupCount > 0 && (
                  <button
                    type="button"
                    className="btn-outline"
                    style={{ padding: '4px 8px', fontSize: 10, fontWeight: 700 }}
                    onClick={() => setCsvPreviewData((prev) => prev ? { ...prev, items: prev.items.map((it) => ({ ...it, selected: !it.isDuplicate })) } : prev)}
                  >
                    New only
                  </button>
                )}
                <button
                  type="button"
                  className="btn-outline"
                  style={{ padding: '4px 10px', fontSize: 10, fontWeight: 700 }}
                  onClick={() => toggleSelectAllPreview(!allSelected)}
                >
                  {allSelected ? 'Deselect All' : 'Select All'}
                </button>
              </div>
            </div>

            <div style={{ padding: '6px 16px 0' }}>
              <ImportBankConfirmBar
                items={csvPreviewData.items}
                bankConfident={csvPreviewData.bankConfident !== false}
                bankConfirmed={Boolean(csvPreviewData.bankConfirmed)}
                fileGateway={csvPreviewData.fileGateway || ''}
                onApplyBank={handleApplyBankToPreview}
              />
            </div>

            {/* Scrollable list of parsed rows */}
            <div className="custom-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '8px 16px' }}>
              {csvPreviewData.items.map((item, idx) => (
                <div
                  key={idx}
                  onClick={() => togglePreviewItem(idx)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', margin: '4px 0',
                    borderRadius: 'var(--radius-md)', border: item.isDuplicate ? '1px dashed var(--amber-500)' : '1px solid var(--border-color)',
                    background: item.selected ? 'var(--bg-card)' : 'var(--slate-50)',
                    opacity: item.selected ? 1 : 0.55, cursor: 'pointer', transition: 'all 0.15s',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={item.selected}
                    onChange={() => {}}
                    style={{ accentColor: 'var(--accent-600)', width: 16, height: 16, cursor: 'pointer' }}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 10, fontWeight: 700, color: 'var(--text-muted)' }}>
                      <span>{formatDate(item.date)}</span>
                      <span style={{ color: 'var(--accent-500)', textTransform: 'uppercase' }}>{item.bank}</span>
                      {item.gateway && <span className="import-gateway-chip">via {formatGatewayBadge(item.gateway)}</span>}
                      {item.isDuplicate && (
                        <span
                          title={item.duplicateReason || 'Exact duplicate match already in Bank History'}
                          style={{ fontSize: 9, fontWeight: 700, color: 'var(--amber-700)', background: 'var(--amber-50)', padding: '1px 6px', borderRadius: 4, border: '1px solid var(--amber-500)' }}
                        >
                          Duplicate{item.duplicateTier === 3 ? ' · Ref' : item.duplicateTier === 2 ? ' · Bal' : ''}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {item.description || '—'}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    {item.debit > 0 && <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--red-500)' }}>-₹{item.debit.toLocaleString('en-IN')}</div>}
                    {item.credit > 0 && <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--emerald-600)' }}>+₹{item.credit.toLocaleString('en-IN')}</div>}
                    {item.balance > 0 && <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>Bal: ₹{item.balance.toLocaleString('en-IN')}</div>}
                  </div>
                </div>
              ))}
            </div>

            {/* Footer action buttons */}
            <div style={{ padding: '12px 16px', borderTop: '1px solid var(--border-color)', background: 'var(--bg-card)', display: 'flex', gap: 8, justifyContent: 'flex-end', alignItems: 'center' }}>
              <button
                type="button"
                className="btn-outline"
                onClick={() => setCsvPreviewData(null)}
                style={{ padding: '8px 14px', fontSize: 12 }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={selectedPreviewCount === 0 || loading || previewBankBlocked}
                onClick={confirmCsvImport}
                style={{ margin: 0, padding: '8px 16px', width: 'auto', fontSize: 12, minHeight: 38 }}
              >
                {loading ? (
                  <><i className="fas fa-spinner fa-spin"></i> Importing...</>
                ) : previewBankBlocked ? (
                  <>Confirm bank to import</>
                ) : (
                  <><i className="fas fa-file-import"></i> Confirm Import ({selectedPreviewCount})</>
                )}
              </button>
            </div>
          </div>
        ) : showDupScanner ? (
          /* ── Duplicate Scanner View ── */
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', marginTop: 8 }}>
            <div style={{ padding: '10px 16px', background: 'var(--amber-50, #fffbeb)', borderBottom: '1px solid var(--amber-200, #fde68a)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 800, color: '#b45309', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span>🔍 Found {dupClusters.length} Duplicate Group(s)</span>
                </div>
                <div style={{ fontSize: 10, color: '#92400e', fontWeight: 600, marginTop: 2 }}>
                  {dupClusters.reduce((sum, c) => sum + c.duplicates.filter((d) => d.selected).length, 0)} of {dupClusters.reduce((sum, c) => sum + c.duplicates.length, 0)} extra duplicate copies selected for removal
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn-outline"
                  style={{ padding: '4px 10px', fontSize: 10, fontWeight: 700 }}
                  onClick={() => toggleSelectAllDuplicates(dupClusters.some((c) => c.duplicates.some((d) => !d.selected)))}
                >
                  {dupClusters.every((c) => c.duplicates.every((d) => d.selected)) ? 'Deselect All' : 'Select All Duplicates'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowDupScanner(false)}
                  style={{ padding: '4px 8px', fontSize: 10, background: 'transparent', border: '1px solid #cbd5e1', borderRadius: 6, cursor: 'pointer' }}
                >
                  ✕ Close
                </button>
              </div>
            </div>

            {/* List of Duplicate Clusters */}
            <div className="custom-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '10px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
              {dupClusters.map((cluster, cIdx) => (
                <div key={cluster.id} style={{ background: 'var(--bg-card, #ffffff)', border: '1px solid var(--border-color, #e2e8f0)', borderRadius: 10, padding: '10px 12px', boxShadow: '0 2px 6px rgba(0,0,0,0.04)' }}>
                  <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--accent-600)', textTransform: 'uppercase', marginBottom: 6, display: 'flex', justifyContent: 'space-between' }}>
                    <span>Group #{cIdx + 1} • {cluster.original.bank}</span>
                    <span>₹{(cluster.original.debit || cluster.original.credit || cluster.original.amount || 0).toLocaleString('en-IN')}</span>
                  </div>

                  {/* Original Record (Keep) */}
                  <div style={{ padding: '8px 10px', background: '#ecfdf5', border: '1px solid #10b981', borderRadius: 6, marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <span style={{ fontSize: 9, fontWeight: 800, color: '#047857', background: '#d1fae5', padding: '1px 6px', borderRadius: 4, marginRight: 6 }}>
                        KEEP (ORIGINAL)
                      </span>
                      <span style={{ fontSize: 11, fontWeight: 700, color: '#065f46' }}>
                        {toLocalYMD(cluster.original.dateObj || cluster.original.date)} • {cluster.original.description || 'Transaction'}
                      </span>
                    </div>
                    <div style={{ fontSize: 10, fontWeight: 800, color: '#047857' }}>
                      {cluster.original.debit > 0 ? `-₹${cluster.original.debit.toLocaleString('en-IN')}` : `+₹${cluster.original.credit.toLocaleString('en-IN')}`}
                    </div>
                  </div>

                  {/* Redundant Duplicates (Selected for deletion) */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingLeft: 8, borderLeft: '2px dashed #f59e0b' }}>
                    {cluster.duplicates.map((dup, dIdx) => (
                      <div
                        key={dup.id || dIdx}
                        onClick={() => toggleDuplicateItem(cIdx, dIdx)}
                        style={{
                          display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 10px',
                          background: dup.selected ? '#fff1f2' : 'var(--slate-50, #f8fafc)',
                          border: dup.selected ? '1px solid #fda4af' : '1px solid #e2e8f0',
                          borderRadius: 6, cursor: 'pointer', transition: 'all 0.15s'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
                          <input
                            type="checkbox"
                            className="is-danger-check"
                            checked={dup.selected}
                            onChange={() => {}}
                            style={{ cursor: 'pointer' }}
                          />
                          <span style={{ fontSize: 9, fontWeight: 800, color: '#b91c1c', background: '#ffe4e6', padding: '1px 5px', borderRadius: 4, flexShrink: 0 }}>
                            DUPLICATE COPY
                          </span>
                          <span style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--text-primary, #1e293b)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {toLocalYMD(dup.dateObj || dup.date)} • {dup.description || 'Transaction'}
                          </span>
                        </div>
                        <div style={{ fontSize: 10, fontWeight: 800, color: '#b91c1c', flexShrink: 0 }}>
                          {dup.debit > 0 ? `-₹${dup.debit.toLocaleString('en-IN')}` : `+₹${dup.credit.toLocaleString('en-IN')}`}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* Footer Action */}
            <div style={{ padding: '12px 16px', borderTop: '1px solid var(--border-color)', background: 'var(--bg-card)', display: 'flex', gap: 8, justifyContent: 'flex-end', alignItems: 'center' }}>
              <button
                type="button"
                className="btn-outline"
                onClick={() => setShowDupScanner(false)}
                style={{ padding: '8px 14px', fontSize: 12 }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingDups || dupClusters.every((c) => c.duplicates.every((d) => !d.selected))}
                onClick={handleDeleteDuplicates}
                style={{
                  padding: '8px 16px', fontSize: 12, fontWeight: 800, color: '#fff',
                  background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                  border: 'none', borderRadius: 8, cursor: deletingDups ? 'wait' : 'pointer',
                  display: 'flex', alignItems: 'center', gap: 6, boxShadow: '0 2px 8px rgba(239,68,68,0.3)',
                }}
              >
                {deletingDups ? (
                  <><i className="fas fa-spinner fa-spin"></i> Deleting Selected…</>
                ) : (
                  <><i className="fas fa-trash-alt"></i> Delete Selected ({dupClusters.reduce((sum, c) => sum + c.duplicates.filter((d) => d.selected).length, 0)}) Duplicates</>
                )}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="bank-tools-search">
              <input type="search" className="entry-control" aria-label="Search bank history"
                placeholder="Search amount, date or description" value={searchTerm}
                onChange={event => setSearchTerm(event.target.value)} />
              <div ref={toolsAnchor} className="bank-tools-anchor">
                <button type="button" className="btn-outline" aria-label="Bank actions" aria-haspopup="menu"
                  aria-expanded={bankToolsOpen} aria-controls={bankToolsOpen ? toolsId : undefined}
                  onClick={() => setBankToolsOpen(previous => !previous)}
                  onKeyDown={event => {
                    if (event.key !== 'ArrowDown' && (event.key !== 'Tab' || event.shiftKey || !bankToolsOpen)) return
                    event.preventDefault()
                    setBankToolsOpen(true)
                    requestAnimationFrame(() => document.getElementById(toolsId)?.querySelector('[role="menuitem"]')?.focus())
                  }}>
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <circle cx="12" cy="5" r="1.65" /><circle cx="12" cy="12" r="1.65" /><circle cx="12" cy="19" r="1.65" />
                  </svg>
                </button>
                <FloatingPanel id={toolsId} open={bankToolsOpen} anchorRef={toolsAnchor} onDismiss={() => setBankToolsOpen(false)}
                  align="end" minWidth={194} maxHeight={180} className="tools-menu" role="menu" aria-label="Bank actions"
                  onKeyDown={event => {
                    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
                    event.preventDefault()
                    const items = [...event.currentTarget.querySelectorAll('[role="menuitem"]:not(:disabled)')]
                    const index = items.indexOf(document.activeElement)
                    items[(index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length]?.focus()
                  }}>
                  <button type="button" role="menuitem" onClick={() => { setBankToolsOpen(false); downloadCsvTemplate() }}>
                    Download CSV template
                  </button>
                  {bankNames.length > 0 && <>
                    <button type="button" role="menuitem" disabled={scanningDups}
                      onClick={() => { setBankToolsOpen(false); scanForBankDuplicates() }}>
                      {scanningDups ? 'Scanning…' : 'Find duplicates'}
                    </button>
                    <button type="button" role="menuitem" onClick={() => {
                      setBankToolsOpen(false)
                      setMergeSourceBank(bankNames[0])
                      setMergeTargetBank(bankNames[1] || bankNames[0])
                      setCustomTargetBank('')
                      setShowMergeModal(true)
                    }}>Merge bank names</button>
                  </>}
                </FloatingPanel>
              </div>
            </div>
            {bankNames.length > 0 && (
              <div className="bank-tools-latest custom-scrollbar" role="group" aria-label="Latest statement dates">
                {bankNames.map(bank => (
                  <span key={bank}><strong>{bank}</strong> · {formatDate(latestByBank[bank])}</span>
                ))}
              </div>
            )}
            <div className="bank-tools-records custom-scrollbar" aria-busy={loading}>
              {loading && (
                <div className="loader-wrap">
                  <div className="loader-spinner"></div>
                  <div className="loader-text">Loading…</div>
                </div>
              )}
              {!loading && filtered.length === 0 && !error && (
                <p className="bank-tools-empty">
                  {searchTerm.trim() ? 'No matching transactions.' : 'Import a bank statement to see transactions.'}
                </p>
              )}
              {filtered.map((record, index) => {
                const isCredit = record.credit > 0
                const amount = Number(isCredit ? record.credit : record.debit) || 0
                return (
                  <div key={record.id || index} className="bank-tools-record">
                    <span className={'bank-tools-direction ' + (isCredit ? 'is-credit' : 'is-debit')} aria-hidden="true">
                      {isCredit ? '↓' : '↑'}
                    </span>
                    <div className="bank-tools-description">
                      <strong title={record.description || undefined}>{record.description || '—'}</strong>
                      <span>
                        {[record.bank, formatDate(record.date), record.balance > 0 ? 'Bal ₹' + record.balance.toLocaleString('en-IN') : ''].filter(Boolean).join(' · ')}
                      </span>
                    </div>
                    <span className={'bank-tools-amount ' + (isCredit ? 'is-credit' : 'is-debit')}>
                      {isCredit ? '+' : '−'}₹{amount.toLocaleString('en-IN')}
                    </span>
                    {record.id && <button type="button" className="bank-tools-delete" aria-label="Delete bank record"
                      title="Delete bank record" onClick={() => handleDeleteRecord(record.id)}>
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
                        <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" />
                      </svg>
                    </button>}
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>

      <EntryDrawer open={showMergeModal} title="Merge bank names" closeLabel="Close bank merge" onClose={() => setShowMergeModal(false)}>
        <div className="export-sheet-body bank-merge-fields custom-scrollbar">
            <p>
              Move transactions from one bank name to another.
            </p>

            {/* Source Bank Select */}
            <div className="merge-field" style={{ marginBottom: 12 }}>
              <span style={{ display: 'block', fontSize: 11, fontWeight: 700, marginBottom: 4, color: 'var(--text-secondary)' }}>
                1. Select Source Bank to Rename (Existing)
              </span>
              <AppSelect
                ariaLabel="Source bank to rename"
                value={mergeSourceBank}
                onChange={setMergeSourceBank}
                minWidth={220}
                searchable={Object.keys(latestByBank).length > 8}
              >
                {Object.keys(latestByBank).map((b) => {
                  const cnt = (allRecords || []).filter((r) => r.bank.toLowerCase() === b.toLowerCase()).length
                  return (
                    <option key={b} value={b}>
                      {b} ({cnt})
                    </option>
                  )
                })}
              </AppSelect>
            </div>

            {/* Target Bank Select / Input */}
            <div className="merge-field" style={{ marginBottom: 14 }}>
              <span style={{ display: 'block', fontSize: 11, fontWeight: 700, marginBottom: 4, color: 'var(--text-secondary)' }}>
                2. Select or Type Target Bank Name (Destination)
              </span>
              <AppSelect
                ariaLabel="Target bank name"
                value={mergeTargetBank}
                onChange={setMergeTargetBank}
                minWidth={220}
                searchable={Object.keys(latestByBank).length > 8}
                style={{ marginBottom: 6 }}
              >
                {Object.keys(latestByBank).map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
                <option value="__custom__">+ Custom Bank Name...</option>
              </AppSelect>

              {(mergeTargetBank === '__custom__' || !Object.keys(latestByBank).includes(mergeTargetBank)) && (
                <input
                  type="text"
                  placeholder="Enter target bank name (e.g. J&K BANK)"
                  value={customTargetBank}
                  onChange={(e) => setCustomTargetBank(e.target.value)}
                  style={{ width: '100%', padding: '9px 12px', borderRadius: 8, border: '1px solid var(--border-color)', fontSize: 12 }}
                />
              )}
            </div>

            {/* Alias Checkbox */}
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, color: 'var(--text-secondary)', cursor: 'pointer', marginBottom: 16 }}>
              <input
                type="checkbox"
                checked={autoSaveAlias}
                onChange={(e) => setAutoSaveAlias(e.target.checked)}
              />
              Always auto-convert future PDF statement imports from "{mergeSourceBank || 'Source'}" into "{customTargetBank || mergeTargetBank || 'Target'}"
            </label>

            {/* Action Buttons */}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn-outline"
                onClick={() => setShowMergeModal(false)}
                style={{ padding: '8px 14px', fontSize: 12 }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isMerging}
                onClick={handlePerformBankMerge}
                style={{
                  padding: '8px 16px', fontSize: 12, fontWeight: 650, color: '#fff',
                  background: 'var(--accent-600)', border: 'none',
                  borderRadius: 8, cursor: isMerging ? 'wait' : 'pointer', display: 'flex', alignItems: 'center', gap: 6
                }}
              >
                {isMerging ? <><i className="fas fa-spinner fa-spin" /> Merging...</> : <><i className="fas fa-check" /> Merge &amp; Update Firebase</>}
              </button>
            </div>
        </div>
      </EntryDrawer>
    </div>,
    document.body
  )
}
