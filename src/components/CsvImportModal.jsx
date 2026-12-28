import useToolDialog from './useToolDialog'
import useHorizontalSwipe from './useHorizontalSwipe'
import { getNextItemOnSwipe } from '../utils/tabSwipe'
import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { auth } from '../firebase'
import { saveExpensesBatch, getAllExpenses, deleteExpense, invalidateExpenseInMemoryCache } from '../api/expenses'
import { saveLendingBatch, getAllLending, deleteLending, invalidateLendingInMemoryCache } from '../api/lending'
import { saveBankTransactionsBatch, fetchBankTransactionsFromFirestore, deleteBankTransaction, invalidateBankInMemoryCache } from '../api/bankTransactions'
import { syncImportHistoryFromCloud } from '../api/importBatches'
import { loadSnapshot, invalidateSnapshot } from '../api/localCache'
import {
  appendImportHistoryEntry,
  buildImportHistoryEntry,
  detectFileTypeLabel,
  formatBatchBankLabel,
  formatFileSize,
  formatGatewayBadge,
  formatImportTimestamp,
  getImportModeLabel,
  getImportRecordNoun,
  hasRealDocIds,
  isWithinUndoWindow,
  loadImportHistory,
  removeImportHistoryEntry,
} from '../utils/importHistory'
import { importTaskQueue } from '../api/importTaskQueue'
import {
  MAX_PDF_SIZE_BYTES,
  getCachedConvertedStatements, deleteCachedConvertedStatement, downloadConvertedCsv
} from '../api/pdfExtractor'
import { checkCsvRateLimit, recordCsvImportSuccess, getCsvImportStats } from '../api/csvRateLimit'
import StatementPasswordPrompt from './StatementPasswordPrompt.jsx'
import { assessBankImportConfirmation, detectPaymentApp, isUnknownBankName, matchImportDuplicates, resolveRealBankName, summarizeBanks } from '../utils/bankStatementParsers.js'
import ImportBankConfirmBar from './ImportBankConfirmBar.jsx'
import { normalizePersonName } from '../api/entityNormalizer'
import { normalizeBankDescription } from '../utils/bankDescriptionNormalizer'
import { showAlert } from './CustomDialogModal'

export default function CsvImportModal({ type = 'expense', isAdmin = false, allowNonCsvImport = true, onClose, onImportComplete }) {
  const dialogRef = useToolDialog(onClose)
  const [mode, setMode] = useState(type) // 'expense' | 'lending' | 'bank'
  const [csvPreviewData, setCsvPreviewData] = useState(null)
  const importModeIds = ['expense', 'lending', 'bank']
  const swipeHandlers = useHorizontalSwipe({
    enabled: !csvPreviewData,
    onPrev: () => {
      const prev = getNextItemOnSwipe(importModeIds, mode, 'prev')
      if (prev) setMode(prev)
    },
    onNext: () => {
      const next = getNextItemOnSwipe(importModeIds, mode, 'next')
      if (next) setMode(next)
    },
  })
  const [importing, setImporting] = useState(false)
  const [aiParsing, setAiParsing] = useState(false)
  const [aiProgress, setAiProgress] = useState({ status: '', percent: 0 })
  const [error, setError] = useState('')
  const [successInfo, setSuccessInfo] = useState(null) // { message, batchId, docIds, mode, count }
  const [csvStats, setCsvStats] = useState(() => getCsvImportStats())
  const [cachedStatements, setCachedStatements] = useState(() => getCachedConvertedStatements())
  const [passwordPrompt, setPasswordPrompt] = useState(null)
  const [aiFallbackPrompt, setAiFallbackPrompt] = useState(null)
  
  // Existing user transactions for intelligent duplicate detection
  const [existingExpenses, setExistingExpenses] = useState([])
  const [existingLending, setExistingLending] = useState([])
  const [existingBank, setExistingBank] = useState([])
  
  // Import History & Undo State
  const [showHistory, setShowHistory] = useState(true)
  const [importHistory, setImportHistory] = useState([])
  const [undoingBatchId, setUndoingBatchId] = useState(null)
  const [sourceFileName, setSourceFileName] = useState('')
  const [sourceFileMeta, setSourceFileMeta] = useState({ fileSize: 0, fileType: '', formatLabel: '' })

  // Subscribe to background importTaskQueue for real-time updates across modal closes
  useEffect(() => {
    const unsubscribe = importTaskQueue.subscribe((task) => {
      if (task && (task.mode === mode || task.mode === 'expense' || task.mode === 'lending' || task.mode === 'bank')) {
        if (task.type === 'commit') {
          setImporting(!task.isComplete)
          if (task.error) setError('Import Commit Error: ' + task.error)
          return
        }
        setAiProgress({ status: task.status, percent: task.percent })
        setAiParsing(!task.isComplete)
        if (task.error) {
          setError('PDF AI Extraction Error: ' + task.error)
        } else if (task.items && task.isComplete) {
          try {
            processExtractedItems(task.items)
          } catch (err) {
            setError('Extraction error: ' + (err?.message || 'Failed to process transactions'))
          }
          importTaskQueue.clearActiveTask()
        }
      }
    })
    return () => unsubscribe()
  }, [mode, existingExpenses, existingLending, existingBank])

  // Restore saved preview draft if user previously closed modal
  useEffect(() => {
    const draft = importTaskQueue.getDraftPreview(mode)
    if (draft && draft.items && draft.items.length > 0) {
      setCsvPreviewData(draft)
    }
  }, [mode])

  // Load existing records for duplicate detection + load import history
  useEffect(() => {
    const activeUid = auth?.currentUser?.uid || localStorage.getItem('wv_last_uid') || ''
    async function loadData() {
      try {
        const cachedExp = loadSnapshot('expenses', activeUid) || loadSnapshot('expenses') || []
        const cachedLend = loadSnapshot('lending', activeUid) || loadSnapshot('lending') || []
        const cachedBank = loadSnapshot('bank', activeUid) || loadSnapshot('bank') || []
        setExistingExpenses(cachedExp)
        setExistingLending(cachedLend)
        setExistingBank(cachedBank)

        const [exps, lends, bankTxns] = await Promise.all([
          getAllExpenses(false, activeUid).catch(() => []),
          getAllLending(false, activeUid).catch(() => []),
          fetchBankTransactionsFromFirestore(activeUid).catch(() => []),
        ])
        if (exps?.length) setExistingExpenses(exps)
        if (lends?.length) setExistingLending(lends)
        if (bankTxns?.length) setExistingBank(bankTxns)
      } catch {
        // quiet fallback
      }
    }
    let active = true
    loadData()
    setImportHistory(loadImportHistory(activeUid))
    if (activeUid) {
      syncImportHistoryFromCloud(activeUid, isAdmin).then((merged) => {
        if (active) setImportHistory(merged)
      })
    }
    return () => { active = false }
  }, [])

  function downloadCsvTemplate(targetMode = mode) {
    let sampleCsv = ''
    let filename = ''

    if (targetMode === 'expense') {
      sampleCsv = `Date,Amount,Category,ForWhom,Details,PaymentMode,Remarks
2026-07-22,250,Food & Drinks,Self,Dinner with friends,Online/UPI,Swiggy order
2026-07-21,1200,Bills & Utility,Home,Electricity Bill,Bank Transfer,July bill
2026-07-20,450,Shopping,Family,Grocery Items,Cash,Local market`
      filename = 'expenses_import_template.csv'
    } else if (targetMode === 'bank') {
      sampleCsv = `Date,Bank,Description,Debit,Credit,Balance
2026-07-22,J&K BANK,UPI-Swiggy Food Order,250,0,45300
2026-07-21,SBI,Salary Deposit,0,50000,95300
2026-07-20,HDFC BANK,ATM Cash Withdrawal,2000,0,43300`
      filename = 'bank_transactions_template.csv'
    } else {
      sampleCsv = `Date,Amount,Person,Type,Remarks,Status
2026-07-22,500,Rahul Kumar,Lent,Given for cab fare,Pending
2026-07-21,1500,Anita Sharma,Borrowed,Office lunch split,Settled
2026-07-19,3000,Amit Patel,Lent,Advance payment,Pending`
      filename = 'lending_import_template.csv'
    }

    const blob = new Blob([sampleCsv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  async function runLocalBankImport(file, password = '') {
    setError('')
    setPasswordPrompt(null)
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
        if (result.needsAiFallback) {
          setAiFallbackPrompt({ file, reason: result.reason || 'Could not recognize this layout automatically.' })
          return
        }
        processExtractedItems(result.items, 'bank', file.name)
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
      setError('Local Parsing Failed: ' + (err?.message || 'Could not read this file.'))
    } finally {
      setAiParsing(false)
      setAiProgress({ status: '', percent: 0 })
    }
  }

  async function handleFileSelect(e) {
    const file = e.target.files?.[0]
    if (!file) return

    setError('')
    setSuccessInfo(null)
    setSourceFileName(file.name || '')
    setSourceFileMeta({ fileSize: file.size || 0, fileType: detectFileTypeLabel(file.name || ''), formatLabel: '' })

    const name = file.name.toLowerCase()
    const allowedExtensions = ['.pdf', '.csv', '.tsv', '.ofx', '.qfx', '.qif', '.mt940', '.sta', '.940', '.xml', '.doc', '.docx', '.xls', '.xlsx', '.txt', '.png', '.jpg', '.jpeg', '.webp', '.heic']
    const hasAllowedExt = allowedExtensions.some((ext) => name.endsWith(ext))

    if (!hasAllowedExt) {
      setError('⚠️ Unsupported file format. Please upload standard document formats only (PDF, Word, Excel, CSV, Text, or Image). Audio and non-document formats are not supported.')
      return
    }

    const isPureCsv = (name.endsWith('.csv') || file.type === 'text/csv') && !name.endsWith('.xlsx') && !name.endsWith('.xls')

    if (!isPureCsv) {
      if (!allowNonCsvImport) {
        setError('⚠️ Non-CSV (PDF/Word/Excel/Image) import feature is disabled by Admin. Only CSV file imports are currently permitted.')
        return
      }

      if (mode === 'bank' && /\.(pdf|xlsx|xls|tsv|txt|ofx|qfx|qif|mt940|sta|940|xml)$/.test(name)) {
        await runLocalBankImport(file)
        return
      }

      if (file.size > MAX_PDF_SIZE_BYTES) {
        const mb = (file.size / (1024 * 1024)).toFixed(1)
        setError(`File size (${mb} MB) exceeds the 10 MB AI upload limit. Please select a smaller file.`)
        return
      }

      // Delegate Multimodal AI extraction to background task queue
      importTaskQueue.startPdfParsingTask({
        file,
        mode,
        isAdmin,
      })
      return
    }

    // CSV File handling
    const limitCheck = checkCsvRateLimit(isAdmin)
    if (!limitCheck.allowed) {
      setError(limitCheck.reason)
      return
    }

    const reader = new FileReader()
    reader.onload = (evt) => {
      try {
        const text = evt.target.result
        parseCsvText(text)
      } catch (err) {
        setError('Failed to parse CSV file: ' + (err?.message || 'Invalid format'))
      }
    }
    reader.onerror = () => setError('Error reading CSV file.')
    reader.readAsText(file)
  }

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

function extractRefNumbers(str) {
  if (!str) return []
  return (String(str).match(/\b\d{5,18}\b/g) || [])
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

function isExpenseDuplicateCheck(cand, existing) {
  const cDate = toLocalYMD(cand.date)
  const cAmt = parseFloat(cand.amount || 0) || 0
  const cCat = (cand.category || '').toLowerCase().trim()
  const cWhom = (cand.forWhom || '').toLowerCase().trim()

  const eDate = toLocalYMD(existing.dateObj || existing.date)
  const eAmt = parseFloat(existing.amount || 0) || 0
  const eCat = (existing.category || '').toLowerCase().trim()
  const eWhom = (existing.forWhom || '').toLowerCase().trim()

  if (Math.abs(cAmt - eAmt) >= 0.01) return false
  if (cDate !== eDate) return false
  if (!cCat || !eCat || cCat === eCat || cWhom === eWhom) return true

  return true
}

function isLendingDuplicateCheck(cand, existing) {
  const cDate = toLocalYMD(cand.date)
  const cAmt = parseFloat(cand.amount || 0) || 0
  const cPerson = (cand.person || '').toLowerCase().trim()

  const eDate = toLocalYMD(existing.dateObj || existing.date)
  const eAmt = parseFloat(existing.amount || 0) || 0
  const ePerson = (existing.person || '').toLowerCase().trim()

  if (Math.abs(cAmt - eAmt) >= 0.01) return false
  if (cDate !== eDate) return false
  if (cPerson === ePerson) return true

  return false
}

  function processExtractedItems(rawList, targetMode = null, fileNameOverride = '') {
    if (!Array.isArray(rawList) || rawList.length === 0) {
      throw new Error('No valid transactions found in statement.')
    }

    const activeMode = targetMode || mode
    const effectiveFileName = fileNameOverride || sourceFileName || ''
    if (effectiveFileName) setSourceFileName(effectiveFileName)
    const items = []
    let duplicateCount = 0
    const seenKeys = new Set()

    if (activeMode === 'expense') {
      rawList.forEach((row, idx) => {
        const rawAmt = parseFloat(row.amount || 0)
        if (!rawAmt || isNaN(rawAmt)) return

        let dateStr = toLocalYMD(row.date) || new Date().toISOString().split('T')[0]
        const category = row.category || 'General'
        const forWhom = normalizePersonName(row.forWhom || 'Self')
        const details = row.details || 'Expense Item'

        const rowKey = `${dateStr}_${rawAmt}_${category.toLowerCase().trim()}_${forWhom.toLowerCase().trim()}`
        const isIntraDup = seenKeys.has(rowKey)
        seenKeys.add(rowKey)

        const isDbDup = existingExpenses.some((e) => isExpenseDuplicateCheck({ date: dateStr, amount: rawAmt, category, forWhom, details }, e))
        const isDup = isIntraDup || isDbDup
        if (isDup) duplicateCount++

        items.push({
          id: 'import_' + idx + '_' + Date.now(),
          selected: !isDup,
          isDuplicate: isDup,
          date: dateStr,
          amount: rawAmt,
          category,
          forWhom,
          details,
          paymentMode: row.paymentMode || 'Cash',
          remarks: row.remarks || '',
        })
      })
    } else if (activeMode === 'bank') {
      const bankCandidates = rawList.map((row, idx) => {
        const debit = parseFloat(row.debit || 0) || 0
        const credit = parseFloat(row.credit || 0) || 0
        const rawAmt = parseFloat(row.amount || debit || credit || 0)
        const dateStr = toLocalYMD(row.date) || new Date().toISOString().split('T')[0]
        const rawBank = row.bank || ''
        const description = row.description || row.narration || row.particulars || 'Bank Transaction'
        const gateway = String(row.gateway || row.paymentApp || detectPaymentApp(rawBank) || detectPaymentApp(description) || '').trim()
        const bank = resolveRealBankName(rawBank, description, 'Unknown Bank')
        const balance = row.balance != null && row.balance !== '' ? (parseFloat(row.balance) || 0) : null
        return {
          id: 'import_bank_' + idx + '_' + Date.now(),
          date: dateStr,
          bank,
          ...(gateway ? { gateway } : {}),
          description,
          debit,
          credit,
          amount: rawAmt,
          balance,
        }
      })
      const checkedBank = matchImportDuplicates(bankCandidates, existingBank)
      checkedBank.forEach((entry) => {
        const refNums = extractRefNumbers(entry.description)
        const isIntraDup = refNums.length > 0 && seenKeys.has(refNums.join('_'))
        if (refNums.length > 0) seenKeys.add(refNums.join('_'))
        const isDup = entry.isDuplicate || isIntraDup
        if (isDup) duplicateCount++
        items.push({
          ...entry,
          isDuplicate: isDup,
          selected: !isDup,
          balance: entry.balance != null ? entry.balance : 0,
        })
      })
    } else {
      // Lending
      rawList.forEach((row, idx) => {
        const rawAmt = parseFloat(row.amount || 0)
        if (!rawAmt || isNaN(rawAmt)) return

        let dateStr = toLocalYMD(row.date) || new Date().toISOString().split('T')[0]
        const person = normalizePersonName(row.person || 'Person')
        const type = (row.type || '').toLowerCase().includes('borrow') ? 'Borrowed' : 'Lent'
        const isSettled = Boolean(row.isSettled)

        const rowKey = `${dateStr}_${rawAmt}_${person.toLowerCase().trim()}_${type}`
        const isIntraDup = seenKeys.has(rowKey)
        seenKeys.add(rowKey)

        const cand = { date: dateStr, amount: rawAmt, person, type }
        const isDbDup = existingLending.some((l) => isLendingDuplicateCheck(cand, l))
        const isDup = isIntraDup || isDbDup
        if (isDup) duplicateCount++

        items.push({
          id: 'import_lend_' + idx + '_' + Date.now(),
          selected: !isDup,
          isDuplicate: isDup,
          date: dateStr,
          amount: rawAmt,
          person,
          type,
          remarks: row.remarks || '',
          isSettled,
        })
      })
    }

    if (items.length === 0) {
      setError('⚠️ No valid transactions extracted from document. Please verify the file content and try again.')
      setAiParsing(false)
      return
    }

    const bankCheck = activeMode === 'bank' ? assessBankImportConfirmation(items, { bankConfident: !items.some((i) => isUnknownBankName(i.bank)) }) : null
    const previewObj = { items, duplicateCount, fileName: effectiveFileName, fileSize: sourceFileMeta.fileSize, fileType: detectFileTypeLabel(effectiveFileName, sourceFileMeta.fileType), formatLabel: sourceFileMeta.formatLabel, bankConfident: bankCheck ? !bankCheck.needsConfirmation : true, bankConfirmed: bankCheck ? !bankCheck.needsConfirmation : true, fileGateway: items.find((i) => i.gateway)?.gateway || '' }
    setCsvPreviewData(previewObj)
    importTaskQueue.saveDraftPreview(activeMode, previewObj)
  }

  function parseCsvLine(line) {
    const result = []
    let current = ''
    let inQuotes = false

    for (let i = 0; i < line.length; i++) {
      const char = line[i]
      if (char === '"' || char === "'") {
        inQuotes = !inQuotes
      } else if (char === ',' && !inQuotes) {
        result.push(current.trim())
        current = ''
      } else {
        current += char
      }
    }
    result.push(current.trim())
    return result
  }

  function findCol(headers, candidates) {
    const lcHeaders = headers.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''))
    for (const cand of candidates) {
      const lcCand = cand.toLowerCase().replace(/[^a-z0-9]/g, '')
      const idx = lcHeaders.findIndex((h) => h.includes(lcCand) || lcCand.includes(h))
      if (idx !== -1) return idx
    }
    return -1
  }

  function parseCsvText(text) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0)
    if (lines.length < 2) {
      throw new Error('CSV file must contain a header row and at least 1 data row.')
    }

    const headers = parseCsvLine(lines[0])
    const rows = lines.slice(1).map(parseCsvLine)

    const dateIdx = findCol(headers, ['date', 'txn date', 'transaction date', 'time', 'day'])
    const amountIdx = findCol(headers, ['amount', 'price', 'cost', 'rupees', 'rs', 'sum', 'val', 'debit', 'credit'])

    if (amountIdx === -1 && mode !== 'bank') {
      throw new Error('Could not detect "Amount" column in CSV file.')
    }

    const items = []
    let duplicateCount = 0

    if (mode === 'expense') {
      const catIdx = findCol(headers, ['category', 'cat', 'head', 'type'])
      const whomIdx = findCol(headers, ['forwhom', 'whom', 'for whom', 'user', 'member', 'person'])
      const detailsIdx = findCol(headers, ['details', 'item', 'description', 'desc', 'particulars', 'title'])
      const modeIdx = findCol(headers, ['paymentmode', 'mode', 'payment mode', 'method', 'via'])
      const remarksIdx = findCol(headers, ['remarks', 'remark', 'note', 'comment'])

      const seenKeys = new Set()

      rows.forEach((row, idx) => {
        const rawAmt = parseFloat((row[amountIdx] || '0').replace(/[^0-9.]/g, ''))
        if (!rawAmt || isNaN(rawAmt)) return

        let dateStr = toLocalYMD(dateIdx !== -1 ? row[dateIdx] : null) || new Date().toISOString().split('T')[0]
        const category = catIdx !== -1 ? (row[catIdx] || 'General') : 'General'
        const forWhom = normalizePersonName(whomIdx !== -1 ? (row[whomIdx] || 'Self') : 'Self')
        const details = detailsIdx !== -1 ? (row[detailsIdx] || 'Expense Item') : 'Expense Item'

        const rowKey = `${dateStr}_${rawAmt}_${category.toLowerCase().trim()}_${forWhom.toLowerCase().trim()}`
        const isIntraDup = seenKeys.has(rowKey)
        seenKeys.add(rowKey)

        const isDbDup = existingExpenses.some((e) => isExpenseDuplicateCheck({ date: dateStr, amount: rawAmt, category, forWhom, details }, e))
        const isDup = isIntraDup || isDbDup
        if (isDup) duplicateCount++

        items.push({
          id: 'import_' + idx + '_' + Date.now(),
          selected: !isDup,
          isDuplicate: isDup,
          date: dateStr,
          amount: rawAmt,
          category,
          forWhom,
          details,
          paymentMode: modeIdx !== -1 ? (row[modeIdx] || 'Cash') : 'Cash',
          remarks: remarksIdx !== -1 ? (row[remarksIdx] || '') : '',
        })
      })
    } else if (mode === 'bank') {
      const bankIdx = findCol(headers, ['bank', 'bankname', 'account', 'institution'])
      const descIdx = findCol(headers, ['description', 'desc', 'particulars', 'narration', 'details', 'memo', 'title'])
      const debitIdx = findCol(headers, ['debit', 'withdrawal', 'out', 'dr', 'debitamount'])
      const creditIdx = findCol(headers, ['credit', 'deposit', 'in', 'cr', 'creditamount'])
      const balanceIdx = findCol(headers, ['balance', 'bal', 'closingbalance', 'total'])
      const amtIdx = findCol(headers, ['amount', 'price', 'sum', 'val'])

      const seenKeys = new Set()
      const bankCandidates = []

      rows.forEach((row, idx) => {
        const debit = debitIdx !== -1 ? parseFloat((row[debitIdx] || '0').replace(/[^0-9.]/g, '')) || 0 : 0
        const credit = creditIdx !== -1 ? parseFloat((row[creditIdx] || '0').replace(/[^0-9.]/g, '')) || 0 : 0
        const rawAmt = amtIdx !== -1 ? parseFloat((row[amtIdx] || '0').replace(/[^0-9.]/g, '')) || 0 : (debit || credit)
        if (!rawAmt && !debit && !credit) return

        const dateStr = toLocalYMD(dateIdx !== -1 ? row[dateIdx] : null) || new Date().toISOString().split('T')[0]
        const rawBank = bankIdx !== -1 ? (row[bankIdx] || '') : ''
        const description = descIdx !== -1 ? (row[descIdx] || 'Bank Transaction') : 'Bank Transaction'
        const gateway = String(detectPaymentApp(rawBank) || detectPaymentApp(description) || '').trim()
        const bank = resolveRealBankName(rawBank, description, 'Unknown Bank')
        const balance = balanceIdx !== -1 ? parseFloat((row[balanceIdx] || '0').replace(/[^0-9.]/g, '')) || 0 : 0
        bankCandidates.push({
          id: 'import_bank_' + idx + '_' + Date.now(),
          date: dateStr,
          bank,
          ...(gateway ? { gateway } : {}),
          description,
          debit,
          credit,
          amount: rawAmt,
          balance,
        })
      })

      const checkedBank = matchImportDuplicates(bankCandidates, existingBank)
      checkedBank.forEach((entry) => {
        const refNums = extractRefNumbers(entry.description)
        const isIntraDup = refNums.length > 0 && seenKeys.has(refNums.join('_'))
        if (refNums.length > 0) seenKeys.add(refNums.join('_'))
        const isDup = entry.isDuplicate || isIntraDup
        if (isDup) duplicateCount++
        items.push({
          ...entry,
          isDuplicate: isDup,
          selected: !isDup,
        })
      })
    } else {
      // Lending mode
      const personIdx = findCol(headers, ['person', 'name', 'party', 'contact', 'forwhom', 'borrower', 'lender'])
      const typeIdx = findCol(headers, ['type', 'transactiontype', 'action', 'giveget', 'lendborrow'])
      const remarksIdx = findCol(headers, ['remarks', 'remark', 'note', 'details', 'comment', 'description'])
      const statusIdx = findCol(headers, ['status', 'state', 'settled', 'issettled'])

      const seenKeys = new Set()

      rows.forEach((row, idx) => {
        const rawAmt = parseFloat((row[amountIdx] || '0').replace(/[^0-9.]/g, ''))
        if (!rawAmt || isNaN(rawAmt)) return

        let dateStr = toLocalYMD(dateIdx !== -1 ? row[dateIdx] : null) || new Date().toISOString().split('T')[0]
        const person = normalizePersonName(personIdx !== -1 ? (row[personIdx] || 'Person') : 'Person')
        const rawType = typeIdx !== -1 ? (row[typeIdx] || '').toLowerCase() : ''
        const type = (rawType.includes('borrow') || rawType.includes('took') || rawType.includes('get')) ? 'Borrowed' : 'Lent'
        const rawStatus = statusIdx !== -1 ? (row[statusIdx] || '').toLowerCase() : ''
        const isSettled = rawStatus.includes('settle') || rawStatus.includes('done') || rawStatus.includes('paid')

        const rowKey = `${dateStr}_${rawAmt}_${person.toLowerCase().trim()}_${type}`
        const isIntraDup = seenKeys.has(rowKey)
        seenKeys.add(rowKey)

        const cand = { date: dateStr, amount: rawAmt, person, type }
        const isDbDup = existingLending.some((l) => isLendingDuplicateCheck(cand, l))
        const isDup = isIntraDup || isDbDup
        if (isDup) duplicateCount++

        items.push({
          id: 'import_lend_' + idx + '_' + Date.now(),
          selected: !isDup,
          isDuplicate: isDup,
          date: dateStr,
          amount: rawAmt,
          person,
          type,
          remarks: remarksIdx !== -1 ? (row[remarksIdx] || '') : '',
          isSettled,
        })
      })
    }

    if (items.length === 0) {
      throw new Error('No valid records found in CSV file.')
    }

    const bankCheck = mode === 'bank' ? assessBankImportConfirmation(items, { bankConfident: !items.some((i) => isUnknownBankName(i.bank)) }) : null
    setCsvPreviewData({ items, duplicateCount, fileName: sourceFileName, fileSize: sourceFileMeta.fileSize, fileType: detectFileTypeLabel(sourceFileName, sourceFileMeta.fileType), formatLabel: 'CSV', bankConfident: bankCheck ? !bankCheck.needsConfirmation : true, bankConfirmed: bankCheck ? !bankCheck.needsConfirmation : true, fileGateway: items.find((i) => i.gateway)?.gateway || '' })
  }

  function toggleSelectAll(val) {
    if (!csvPreviewData) return
    const hasNonDuplicates = csvPreviewData.items.some((i) => !i.isDuplicate)
    setCsvPreviewData({
      ...csvPreviewData,
      items: csvPreviewData.items.map((i) => ({
        ...i,
        selected: val ? (hasNonDuplicates ? !i.isDuplicate : true) : false,
      })),
    })
  }

  function handleApplyPreviewBank(bankName, { onlyUnknown = false } = {}) {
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

  function toggleItem(id) {
    if (!csvPreviewData) return
    setCsvPreviewData({
      ...csvPreviewData,
      items: csvPreviewData.items.map((i) => (i.id === id ? { ...i, selected: !i.selected } : i)),
    })
  }

  async function handleConfirmImport() {
    if (!csvPreviewData) return
    const selectedItems = csvPreviewData.items.filter((i) => i.selected)

    if (selectedItems.length === 0) {
      setError('Please select at least 1 record to import.')
      return
    }

    const limitCheck = checkCsvRateLimit(isAdmin)
    if (!limitCheck.allowed) {
      setError(limitCheck.reason)
      return
    }

    setImporting(true)
    setError('')
    const batchId = 'batch_' + mode + '_' + Date.now()

    importTaskQueue.startBatchCommitTask({
      mode,
      count: selectedItems.length,
      commitFn: async (updateProgress) => {
        const currentUid = auth?.currentUser?.uid || ''
        if (!currentUid) {
          throw new Error('Please sign in again before importing records.')
        }
        const activeFileName = csvPreviewData.fileName || sourceFileName || ''
        const activeFileSize = csvPreviewData.fileSize || sourceFileMeta.fileSize || 0
        const activeFileType = detectFileTypeLabel(activeFileName, csvPreviewData.fileType || sourceFileMeta.fileType || '')
        const activeFormatLabel = csvPreviewData.formatLabel || sourceFileMeta.formatLabel || ''
        const bankSummary = mode === 'bank' ? summarizeBanks(selectedItems) : null
        const bankName = mode === 'bank' ? bankSummary.primaryBank : ''
        const bankNames = mode === 'bank' ? bankSummary.bankNames : []
        const gateway = mode === 'bank' ? String(selectedItems.find((i) => i.gateway)?.gateway || '').trim() : ''
        const importedAt = new Date().toISOString()
        const batchMeta = { fileName: activeFileName, fileSize: activeFileSize, fileType: activeFileType, formatLabel: activeFormatLabel, bankName, bankNames, gateway, importedAt }
        let createdDocIds = []

        if (mode === 'bank') {
          updateProgress(50, `Saving ${selectedItems.length} bank transactions…`)
          const res = await saveBankTransactionsBatch(currentUid, selectedItems, bankName, batchId, batchMeta)
          createdDocIds = res?.docIds || []
        } else if (mode === 'expense') {
          updateProgress(50, `Saving ${selectedItems.length} expenses…`)
          const res = await saveExpensesBatch(currentUid, selectedItems, batchId, batchMeta)
          createdDocIds = res?.docIds || []
        } else {
          updateProgress(50, `Saving ${selectedItems.length} lend/borrow records…`)
          const res = await saveLendingBatch(currentUid, selectedItems, batchId, batchMeta)
          createdDocIds = res?.docIds || []
        }

        recordCsvImportSuccess()
        setCsvStats(getCsvImportStats())

        const newBatchEntry = buildImportHistoryEntry({
          batchId,
          mode,
          items: selectedItems,
          docIds: createdDocIds,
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
        const updatedHistory = appendImportHistoryEntry(newBatchEntry, currentUid)
        setImportHistory(updatedHistory)

        const noun = getImportRecordNoun(mode, selectedItems.length)
        setSuccessInfo({
          ...newBatchEntry,
          message: `Imported ${selectedItems.length} ${noun}`,
        })

        setCsvPreviewData(null)
        setSourceFileName('')
        importTaskQueue.clearDraftPreview(mode)
        onImportComplete?.(true)
        return createdDocIds
      },
    })
  }

  async function handleUndoBatch(batchToUndo) {
    if (!batchToUndo) return
    if (!hasRealDocIds(batchToUndo)) {
      setError('This older import entry was saved before exact batch tracking was enabled and cannot be undone automatically. Delete individual records from the tab if needed.')
      return
    }
    if (!isWithinUndoWindow(batchToUndo)) {
      setError('The 90-day undo window for this import has expired. Your data remains safely stored in Firebase.')
      return
    }

    const activeUid = auth?.currentUser?.uid || localStorage.getItem('wv_last_uid') || ''
    if (!activeUid) {
      setError('Please sign in again before undoing an import.')
      return
    }
    setUndoingBatchId(batchToUndo.batchId)
    setError('')

    try {
      if (batchToUndo.mode === 'expense') {
        for (const id of batchToUndo.docIds) {
          await deleteExpense(id, null, activeUid)
        }
        invalidateSnapshot('expenses', activeUid)
        invalidateExpenseInMemoryCache(activeUid)
      } else if (batchToUndo.mode === 'bank') {
        for (const id of batchToUndo.docIds) {
          await deleteBankTransaction(id, null, activeUid)
        }
        invalidateSnapshot('bank', activeUid)
        invalidateBankInMemoryCache(activeUid)
      } else {
        for (const id of batchToUndo.docIds) {
          await deleteLending(id, null, activeUid)
        }
        invalidateSnapshot('lending', activeUid)
        invalidateLendingInMemoryCache(activeUid)
      }

      const filtered = removeImportHistoryEntry(batchToUndo.batchId, activeUid)
      setImportHistory(filtered)

      if (successInfo?.batchId === batchToUndo.batchId) {
        setSuccessInfo(null)
      }

      const removedLabel = batchToUndo.count > 0
        ? `${batchToUndo.count} ${getImportRecordNoun(batchToUndo.mode, batchToUndo.count)}`
        : `${batchToUndo.docIds.length} batch document${batchToUndo.docIds.length === 1 ? '' : 's'}`
      await showAlert({
        title: 'Import undone',
        message: `Removed ${removedLabel}${batchToUndo.fileName ? ` from "${batchToUndo.fileName}"` : ''}.`,
        buttonText: 'OK',
        variant: 'success',
        icon: '↩️',
      })
      onImportComplete?.(true)
    } catch (err) {
      setError('Failed to undo import: ' + (err?.message || 'Error'))
    } finally {
      setUndoingBatchId(null)
    }
  }

  const selectedItemsForGate = csvPreviewData ? csvPreviewData.items.filter((i) => i.selected) : []
  const selectedCount = selectedItemsForGate.length
  const bankConfirmBlocked = mode === 'bank' && selectedCount > 0 && (selectedItemsForGate.some((i) => isUnknownBankName(i.bank)) || (csvPreviewData?.bankConfident === false && !csvPreviewData?.bankConfirmed))
  const allSelected = csvPreviewData && csvPreviewData.items.length > 0 && csvPreviewData.items.every((i) => i.selected)

  return createPortal(
    <div className="modal-overlay drawer-overlay" style={{ zIndex: 140 }}>
      <div className="modal-backdrop" onClick={onClose} />
      <div
        ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Import entries"
        className="modal-container tool-dialog import-dialog"
        {...swipeHandlers}
      >
        <div className="import-dialog-top">
          <div className="tool-dialog-header">
            <h3>{csvPreviewData ? 'Import preview' : 'Import entries'}</h3>
            <button type="button" aria-label="Close import" onClick={onClose}>×</button>
          </div>
          {!csvPreviewData && (
            <div className="import-mode-tabs" role="tablist" aria-label="Import type">
              <button type="button" role="tab" aria-selected={mode === 'expense'} className={mode === 'expense' ? 'is-active' : ''} onClick={() => setMode('expense')}>
                Expenses
              </button>
              <button type="button" role="tab" aria-selected={mode === 'lending'} className={mode === 'lending' ? 'is-active' : ''} onClick={() => setMode('lending')}>
                Lend / borrow
              </button>
              <button type="button" role="tab" aria-selected={mode === 'bank'} className={mode === 'bank' ? 'is-active' : ''} onClick={() => setMode('bank')}>
                Bank statement
              </button>
            </div>
          )}
        </div>

        <div className="import-dialog-body custom-scrollbar">
          {error && (
            <div className="import-banner is-error" role="alert">
              {error}
            </div>
          )}

          {successInfo && (
            <div className="import-success-card" role="status">
              <div className="import-success-copy">
                <strong>{successInfo.message}</strong>
                <span>
                  {[
                    getImportModeLabel(successInfo.mode),
                    successInfo.bankName,
                    successInfo.fileName,
                    successInfo.dateRange,
                    formatImportTimestamp(successInfo.importedAt || successInfo.date),
                  ].filter(Boolean).join(' · ')}
                </span>
              </div>
              {hasRealDocIds(successInfo) && (
                <button
                  type="button"
                  className="import-undo-btn"
                  onClick={() => handleUndoBatch(successInfo)}
                  disabled={undoingBatchId === successInfo.batchId}
                >
                  {undoingBatchId === successInfo.batchId ? 'Undoing…' : 'Undo'}
                </button>
              )}
            </div>
          )}

          {!csvPreviewData ? (
            <>
              <div className="stmt-dropzone">
                {aiParsing ? (
                  <div className="stmt-parsing-box">
                    <div className="stmt-parsing-spinner" aria-hidden="true" />
                    <h4>{aiProgress.status || 'Processing statement…'}</h4>
                    <p>Extracting dates, descriptions, and amounts</p>
                    <div className="stmt-progress-track">
                      <div style={{ width: `${aiProgress.percent || 15}%` }} />
                    </div>
                    <span className="stmt-progress-pct">{aiProgress.percent || 15}%</span>
                  </div>
                ) : (
                  <>
                    <div className="stmt-dropzone-icon" aria-hidden="true">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
                        <path d="M14 2v6h6M12 18v-6M9.5 14.5 12 12l2.5 2.5" />
                      </svg>
                    </div>
                    <h4>
                      Import {mode === 'expense' ? 'expenses' : mode === 'lending' ? 'lend / borrow' : 'bank statement'}
                    </h4>
                    <p>
                      {mode === 'bank'
                        ? 'Matches online/UPI expenses & lend/borrow entries · PDF, Excel, CSV, OFX, QIF, MT940, XML'
                        : 'CSV, PDF, Excel, Text, or Image'}
                    </p>
                    <div className="stmt-dropzone-meta">
                      {mode === 'bank' && (
                        <span className="stmt-meta-pill is-ok">On-device · No file size limit</span>
                      )}
                      {isAdmin ? (
                        <span className="stmt-meta-pill">Unlimited imports</span>
                      ) : (
                        <span className={`stmt-meta-pill${csvStats.todayCount >= 3 || csvStats.monthCount >= 3 ? ' is-warn' : ''}`}>
                          {csvStats.todayCount}/3 today
                        </span>
                      )}
                    </div>
                    <div className="stmt-dropzone-actions">
                      <button type="button" className="btn-outline" onClick={() => downloadCsvTemplate()}>
                        Template
                      </button>
                      <label className="btn-primary stmt-choose-btn">
                        Choose file
                        <input type="file" accept=".pdf,.csv,.tsv,.xlsx,.xls,.txt,.ofx,.qfx,.qif,.mt940,.sta,.940,.xml,.doc,.docx,.png,.jpg,.jpeg,.webp,.heic,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/plain,application/xml,image/*" style={{ display: 'none' }} onChange={handleFileSelect} />
                      </label>
                    </div>
                  </>
                )}
              </div>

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
                    await runLocalBankImport(targetFile, pwd)
                  }}
                />
              )}
              {aiFallbackPrompt && (
                <div className="stmt-fallback-card" role="status" style={{ margin: 0 }}>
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
                        importTaskQueue.startPdfParsingTask({ file: target, mode, isAdmin })
                      }}
                    >
                      Run AI extraction
                    </button>
                  </div>
                </div>
              )}

              {cachedStatements && cachedStatements.length > 0 && (
                <div className="import-section-box">
                  <div className="import-section-toggle" style={{ cursor: 'default' }}>
                    <span>AI statement cache ({cachedStatements.length})</span>
                    <span className="import-section-toggle-meta">Zero credits</span>
                  </div>
                  <div className="import-cache-list custom-scrollbar">
                    {cachedStatements.map((c) => (
                      <div key={c.id || c.fileName} className="import-cache-row">
                        <div className="import-history-main">
                          <div className="import-history-top">
                            <span className={`import-mode-badge${c.mode === 'bank' ? ' is-bank' : c.mode === 'lending' ? ' is-lending' : ''}`}>
                              {getImportModeLabel(c.mode || mode)}
                            </span>
                            <span className="import-history-title" title={c.fileName}>{c.fileName}</span>
                          </div>
                          <div className="import-history-meta">
                            <span>{c.recordCount || c.items?.length || 0} records</span>
                            <span>·</span>
                            <span>{formatImportTimestamp(c.convertedDate)}</span>
                          </div>
                        </div>
                        <div className="import-row-actions">
                          <button
                            type="button"
                            className="import-chip-btn"
                            onClick={() => downloadConvertedCsv(c.items, c.fileName, c.mode || mode)}
                          >
                            CSV
                          </button>
                          <button
                            type="button"
                            className="import-chip-btn is-primary"
                            onClick={() => {
                              try {
                                const targetMode = c.mode || mode
                                setMode(targetMode)
                                processExtractedItems(c.items, targetMode, c.fileName || '')
                              } catch (err) {
                                setError('Failed to load statement: ' + err?.message)
                              }
                            }}
                          >
                            Re-import
                          </button>
                          <button
                            type="button"
                            className="import-chip-btn is-danger"
                            aria-label={`Remove ${c.fileName}`}
                            onClick={() => {
                              const updated = deleteCachedConvertedStatement(c)
                              setCachedStatements([...updated])
                            }}
                          >
                            ×
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {importHistory.length > 0 && (
                <div className="import-section-box">
                  <button
                    type="button"
                    className="import-section-toggle"
                    aria-expanded={showHistory}
                    onClick={() => setShowHistory((s) => !s)}
                  >
                    <span>Recent imports · 90 days ({importHistory.length})</span>
                    <span className="import-section-toggle-meta">{showHistory ? 'Hide' : 'Show'}</span>
                  </button>

                  {showHistory && (
                    <div className="import-history-list custom-scrollbar">
                      {importHistory.map((batch) => {
                        const bankLabel = batch.mode === 'bank' ? formatBatchBankLabel(batch) : ''
                        const label = bankLabel || batch.fileName || `${getImportModeLabel(batch.mode)} import`
                        const gwLabel = formatGatewayBadge(batch.gateway)
                        const countText = batch.count > 0
                          ? `${batch.count} ${getImportRecordNoun(batch.mode, batch.count)}`
                          : `${batch.docIds?.length || 0} batch`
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
                                <span className={`import-mode-badge${batch.mode === 'bank' ? ' is-bank' : batch.mode === 'lending' ? ' is-lending' : ''}`}>
                                  {getImportModeLabel(batch.mode)}
                                </span>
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
                                    onClick={() => handleUndoBatch(batch)}
                                    disabled={undoingBatchId === batch.batchId}
                                  >
                                    {undoingBatchId === batch.batchId ? 'Undoing…' : 'Undo'}
                                  </button>
                                  {batch.daysLeft > 0 && <span className="import-days-left">{batch.daysLeft}d left</span>}
                                </>
                              ) : (
                                <div className="import-row-actions-inline">
                                  <span className="import-legacy-note" title="Imported before exact batch undo tracking — remove entries manually in the tab if needed">Legacy</span>
                                  <button
                                    type="button"
                                    className="import-chip-btn is-danger"
                                    aria-label={`Remove ${label} from history`}
                                    title="Remove legacy entry from history"
                                    onClick={() => {
                                      const activeUid = auth?.currentUser?.uid || localStorage.getItem('wv_last_uid') || ''
                                      setImportHistory(removeImportHistoryEntry(batch.batchId, activeUid))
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
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="import-banner is-info">
                <span>
                  {csvPreviewData.fileName ? `Preview: ${csvPreviewData.fileName}` : 'Preview ready'}
                  {' · '}{csvPreviewData.items.length} rows
                </span>
                <button
                  type="button"
                  className="import-chip-btn"
                  onClick={() => {
                    importTaskQueue.clearDraftPreview(mode)
                    setCsvPreviewData(null)
                    setSourceFileName('')
                  }}
                >
                  Change file
                </button>
              </div>

              {mode === 'bank' && (
                <ImportBankConfirmBar
                  items={csvPreviewData.items}
                  bankConfident={Boolean(csvPreviewData.bankConfident)}
                  bankConfirmed={Boolean(csvPreviewData.bankConfirmed)}
                  fileGateway={csvPreviewData.fileGateway || ''}
                  onApplyBank={handleApplyPreviewBank}
                />
              )}

              {csvPreviewData.duplicateCount > 0 && (
                <div className="import-banner is-warning">
                  {csvPreviewData.duplicateCount} duplicate {csvPreviewData.duplicateCount === 1 ? 'record' : 'records'} auto-unchecked.
                </div>
              )}

              <div className="import-preview-head">
                <label className="import-preview-select">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={(e) => toggleSelectAll(e.target.checked)}
                  />
                  Select all ({selectedCount} / {csvPreviewData.items.length})
                </label>
                <button
                  type="button"
                  className="import-link-danger"
                  onClick={() => {
                    importTaskQueue.clearDraftPreview(mode)
                    setCsvPreviewData(null)
                    setSourceFileName('')
                  }}
                >
                  Discard preview
                </button>
              </div>

              <div className="import-preview-list custom-scrollbar">
                {csvPreviewData.items.map((item, idx) => (
                  <div
                    key={item.id}
                    onClick={() => toggleItem(item.id)}
                    className={`import-preview-card${item.isDuplicate ? ' is-dup' : item.selected ? ' is-selected' : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={item.selected}
                      onChange={() => {}}
                      aria-label={`Select row ${idx + 1}`}
                    />
                    <div className="import-preview-main">
                      <div className="import-preview-top">
                        <span className="import-preview-title">
                          <span className="import-preview-idx">#{idx + 1}</span>
                          <span>{mode === 'expense' ? item.category : mode === 'bank' ? (item.bank || 'Unknown Bank') : item.person}</span>
                          {mode === 'bank' && item.gateway && <span className="import-gateway-chip">via {formatGatewayBadge(item.gateway)}</span>}
                          {item.isDuplicate && <span className="import-preview-dup">Duplicate</span>}
                        </span>
                        <span className="import-preview-amt">₹{Number(item.amount || item.debit || item.credit || 0).toLocaleString('en-IN')}</span>
                      </div>
                      <div className="import-preview-meta">
                        <span>{item.date}</span>
                        {mode === 'expense' && <span>{item.forWhom}</span>}
                        {mode === 'lending' && <span>{item.type}</span>}
                        {mode === 'bank' && (
                          <>
                            {item.description && <span>{item.description}</span>}
                            {item.debit > 0 && <span style={{ color: 'var(--fin-negative)' }}>Dr ₹{Number(item.debit).toLocaleString('en-IN')}</span>}
                            {item.credit > 0 && <span style={{ color: 'var(--fin-positive)' }}>Cr ₹{Number(item.credit).toLocaleString('en-IN')}</span>}
                            {item.balance > 0 && <span>Bal ₹{Number(item.balance).toLocaleString('en-IN')}</span>}
                          </>
                        )}
                        {item.remarks && <span>{item.remarks}</span>}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {csvPreviewData && (
          <div className="import-dialog-footer">
            <button
              type="button"
              className="import-confirm-btn"
              onClick={handleConfirmImport}
              disabled={importing || selectedCount === 0 || bankConfirmBlocked}
            >
              {importing
                ? 'Importing records…'
                : bankConfirmBlocked
                ? 'Confirm bank to import'
                : `Import ${selectedCount} ${getImportRecordNoun(mode, selectedCount)}`}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}
