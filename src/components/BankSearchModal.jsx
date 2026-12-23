import useToolDialog from './useToolDialog'
import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { db, auth } from '../firebase'
import { collection, getDocs, query, where, writeBatch, doc, addDoc, Timestamp, deleteDoc } from 'firebase/firestore'
import { saveSnapshot, loadSnapshot } from '../api/localCache'
import { showConfirm } from './CustomDialogModal'
import { fetchBankTransactionsFromFirestore, deleteBankTransactionsBulk, parseSafeDate } from '../api/bankTransactions'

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
  const [allRecords, setAllRecords] = useState(null)
  const [filtered, setFiltered] = useState([])
  const [loading, setLoading] = useState(false)
  const [aiParsing, setAiParsing] = useState(false)
  const [aiProgress, setAiProgress] = useState({ status: '', percent: 0 })
  const [error, setError] = useState('')
  const [importSuccess, setImportSuccess] = useState('')
  const [csvPreviewData, setCsvPreviewData] = useState(null)
  const [cachedStatements, setCachedStatements] = useState(() => getCachedConvertedStatements())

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
      setFiltered((prev) => prev.filter((r) => !deletedIds.has(r.id)))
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

  async function loadRecords() {
    if (allRecords) return allRecords
    
    const currentUid = uid || auth?.currentUser?.uid || ''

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
      setLoading(true)
    }

    setError('')
    try {
      const records = await fetchBankTransactionsFromFirestore(currentUid, isAdmin)
      setAllRecords(records)
      setLoading(false)
      return records
    } catch (err) {
      console.warn('[BankSearchModal] loadRecords fallback error:', err?.message)
      const cached2 = loadSnapshot('bank', currentUid) || loadSnapshot('bank')
      const rehydrated = (cached2 || []).map((r) => ({
        ...r,
        date: parseSafeDate(r.dateObj || r.date),
        searchStr: `${parseSafeDate(r.dateObj || r.date).toLocaleDateString('en-IN')} ${r.description || ''} ${r.bank || ''} ${r.debit || ''} ${r.credit || ''} ${r.balance || ''}`.toLowerCase(),
      }))
      setAllRecords(rehydrated)
      setLoading(false)
      return rehydrated
    }
  }

  useEffect(() => {
    let active = true
    async function doSearch() {
      const records = await loadRecords()
      if (!active) return
      
      if (!searchTerm.trim()) {
        setFiltered(records.slice(0, 50))
        return
      }
      const terms = searchTerm.toLowerCase().split(/\s+/)
      const results = records.filter((r) => terms.every((t) => r.searchStr.includes(t)))
      setFiltered(results.slice(0, 100))
    }
    doSearch()
    return () => { active = false }
  }, [searchTerm, uid])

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

  function processBankExtractedItems(rawList) {
    if (!Array.isArray(rawList) || rawList.length === 0) {
      setError('No valid bank transactions extracted.')
      return
    }

    const items = rawList.map((row, idx) => {
      let d = new Date()
      if (row.date) {
        const parsed = new Date(row.date)
        if (!isNaN(parsed.getTime())) d = parsed
      }
      return {
        id: 'import_bank_' + idx + '_' + Date.now(),
        date: d,
        bank: getNormalizedBankName(row.bank),
        description: row.description || 'Transaction',
        debit: parseFloat(row.debit) || 0,
        credit: parseFloat(row.credit) || 0,
        balance: parseFloat(row.balance) || 0,
        selected: true,
      }
    })

    const previewObj = { items }
    setCsvPreviewData(previewObj)
    importTaskQueue.saveDraftPreview('bank', previewObj)
  }

  async function handleCsvFileSelect(e) {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''

    setError('')
    setImportSuccess('')

    const isPureCsv = file.name.toLowerCase().endsWith('.csv') || file.type === 'text/csv'

    if (!isPureCsv) {
      if (!allowNonCsvImport) {
        setError('⚠️ Non-CSV (PDF/Excel/Image/Audio) import feature is disabled by Admin. Only CSV file imports are currently permitted.')
        return
      }

      if (file.size > MAX_PDF_SIZE_BYTES) {
        const mb = (file.size / (1024 * 1024)).toFixed(1)
        setError(`⚠ File size (${mb} MB) exceeds the 10 MB limit. Please select a smaller file.`)
        return
      }

      // Delegate to background importTaskQueue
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

        const isDuplicate = (allRecords || []).some((existing) => {
          const sameDate = Math.abs(new Date(existing.date) - dateObj) < 86400000
          const sameAmt = existing.debit === debit && existing.credit === credit
          const sameDesc = (existing.description || '').toLowerCase().trim() === description.toLowerCase().trim()
          return sameDate && sameAmt && (sameDesc || (debit > 0 || credit > 0))
        })

        items.push({
          date: dateObj,
          bank,
          description,
          debit,
          credit,
          balance,
          selected: !isDuplicate,
          isDuplicate,
        })
      }

      if (items.length === 0) {
        throw new Error('No valid bank transactions found in this CSV file.')
      }

      const dupCount = items.filter(i => i.isDuplicate).length
      setCsvPreviewData({ filename: file.name, items, dupCount })
    } catch (err) {
      setError('CSV Parsing Failed: ' + (err?.message || 'Invalid format'))
    }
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
        const newRecords = []
        const firestoreItems = []

        selectedItems.forEach((item, i) => {
          firestoreItems.push({
            userId: currentUid,
            bank: item.bank || 'Bank',
            date: Timestamp.fromDate(item.date),
            description: item.description || '',
            debit: item.debit || 0,
            credit: item.credit || 0,
            balance: item.balance || 0,
          })

          newRecords.push({
            id: `imported_${Date.now()}_${i}`,
            bank: item.bank || 'Bank',
            date: item.date,
            description: item.description || '',
            debit: item.debit || 0,
            credit: item.credit || 0,
            balance: item.balance || 0,
            searchStr: `${item.date.toLocaleDateString('en-IN')} ${item.description || ''} ${item.bank || ''} ${item.debit || ''} ${item.credit || ''} ${item.balance || ''}`.toLowerCase(),
          })
        })

        // Write to Firestore in smaller chunks of 200 with fallback for reliability
        const batchSize = 200
        const totalChunks = Math.ceil(firestoreItems.length / batchSize)
        for (let i = 0; i < firestoreItems.length; i += batchSize) {
          const chunkNum = Math.floor(i / batchSize) + 1
          const chunk = firestoreItems.slice(i, i + batchSize)
          const pct = Math.round((chunkNum / totalChunks) * 100)
          updateProgress(pct, `Saving bank transactions (Batch ${chunkNum} of ${totalChunks})...`)

          try {
            const batch = writeBatch(db)
            chunk.forEach((docData) => {
              const docRef = doc(collection(db, 'bankTransactions'))
              batch.set(docRef, docData)
            })
            await batch.commit()
          } catch (batchErr) {
            // Fallback to individual addDoc calls if batch commit encounters limits
            for (const docData of chunk) {
              try {
                await addDoc(collection(db, 'bankTransactions'), docData)
              } catch (singleErr) {
                // quiet log
              }
            }
          }
        }

        // Record successful CSV import timestamp
        recordCsvImportSuccess()

        const combined = [...newRecords, ...(allRecords || [])].sort((a, b) => b.date - a.date)
        setAllRecords(combined)
        saveSnapshot('bank', combined, currentUid)
        setFiltered(combined.slice(0, 50))
        setCsvPreviewData(null)
        setImportSuccess(`✔ Successfully imported ${selectedItems.length} bank transactions!`)
        return combined
      },
    })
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
      setFiltered((prev) => prev.filter((r) => r.id !== id))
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

      // Perform Firestore batch updates
      const batchSize = 200
      for (let i = 0; i < matching.length; i += batchSize) {
        const chunk = matching.slice(i, i + batchSize)
        const batch = writeBatch(db)
        chunk.forEach((rec) => {
          if (rec.id && !rec.id.startsWith('imported_')) {
            const docRef = doc(db, 'bankTransactions', rec.id)
            batch.update(docRef, { bank: target })
          }
        })
        await batch.commit()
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
          return {
            ...r,
            bank: target,
            searchStr: `${r.date.toLocaleDateString('en-IN')} ${r.description || ''} ${target} ${r.debit || ''} ${r.credit || ''} ${r.balance || ''}`.toLowerCase(),
          }
        }
        return r
      })

      setAllRecords(updatedRecords)
      saveSnapshot('bank', updatedRecords, currentUid)
      invalidateSnapshot('bank', currentUid)
      onMergeComplete?.()
      setFiltered(updatedRecords.slice(0, 50))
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

  const selectedPreviewCount = csvPreviewData ? csvPreviewData.items.filter((i) => i.selected).length : 0
  const allSelected = csvPreviewData && csvPreviewData.items.every((i) => i.selected)

  const latestByBank = (allRecords || []).reduce((acc, r) => {
    const b = (r.bank || 'Bank').trim()
    if (!acc[b] || r.date > acc[b]) {
      acc[b] = r.date
    }
    return acc
  }, {})

  const dialogRef = useToolDialog(onClose)

  return createPortal(
    <div className="modal-overlay drawer-overlay" style={{ zIndex: 120 }}>
      <div className="modal-backdrop" onClick={onClose}></div>
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Import bank statements" className="modal-container" style={{ maxWidth: 560, maxHeight: '90vh', display: 'flex', flexDirection: 'column', padding: 0, overflow: 'hidden', borderRadius: 18 }}>

        {/* ── Header ── */}
        <div style={{
          background: 'var(--primary-gradient)',
          padding: '14px 16px 12px',
          position: 'relative',
          overflow: 'hidden',
          flexShrink: 0,
        }}>
          {/* Decorative orbs */}
          <div style={{ position: 'absolute', top: -20, right: -20, width: 80, height: 80, borderRadius: '50%', background: 'rgba(255,255,255,0.06)' }} />
          <div style={{ position: 'absolute', bottom: -30, left: -10, width: 100, height: 100, borderRadius: '50%', background: 'rgba(255,255,255,0.04)' }} />

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', position: 'relative' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ width: 36, height: 36, borderRadius: 10, background: 'rgba(255,255,255,0.15)', backdropFilter: 'blur(10px)', border: '1px solid rgba(255,255,255,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <i className="fas fa-university" style={{ fontSize: 14, color: '#fff' }}></i>
              </div>
              <div>
                <div style={{ fontSize: 15, fontWeight: 800, color: '#fff', lineHeight: 1.2 }}>
                  {csvPreviewData ? 'CSV Import Preview' : 'Bank History'}
                </div>
                {!csvPreviewData && allRecords && (
                  <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.65)', fontWeight: 600, marginTop: 1 }}>
                    {allRecords.length.toLocaleString('en-IN')} transactions
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              {!csvPreviewData && (
                <>
                  <button
                    type="button"
                    onClick={downloadCsvTemplate}
                    title="Download Standard CSV Template"
                    style={{
                      height: 32, padding: '0 12px', fontSize: 11, fontWeight: 800,
                      background: 'linear-gradient(135deg, #10b981, #059669)', color: '#fff',
                      border: 'none', borderRadius: 8,
                      cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6,
                      boxShadow: '0 2px 8px rgba(16,185,129,0.4)',
                    }}
                  >
                    <i className="fas fa-file-csv" style={{ fontSize: 12 }} /> Download CSV Template
                  </button>
                  <label
                    title={isAdmin || allowNonCsvImport ? 'Import CSV or PDF bank statement' : 'Import CSV bank statement'}
                    style={{
                      height: 32, padding: '0 12px', fontSize: 11, fontWeight: 800,
                      background: aiParsing ? 'rgba(255,255,255,0.15)' : '#ffffff',
                      color: aiParsing ? '#fff' : '#202b27',
                      border: 'none', borderRadius: 8,
                      cursor: aiParsing ? 'wait' : 'pointer',
                      display: 'inline-flex', alignItems: 'center', gap: 5,
                      boxShadow: '0 2px 8px rgba(0,0,0,0.2)',
                    }}
                  >
                    <i className={`fas ${aiParsing ? 'fa-brain fa-spin' : 'fa-file-upload'}`} style={{ fontSize: 11 }} />
                    {aiParsing ? 'Processing…' : (isAdmin || allowNonCsvImport ? 'Import' : 'Import CSV')}
                    <input
                      type="file"
                      accept={isAdmin || allowNonCsvImport ? '.pdf,.csv,.doc,.docx,.xls,.xlsx,.txt,.png,.jpg,.jpeg,.webp,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/plain,image/*' : '.csv,text/csv'}
                      disabled={aiParsing}
                      style={{ display: 'none' }}
                      onChange={handleCsvFileSelect}
                    />
                  </label>
                </>
              )}
              <button
                onClick={onClose}
                style={{ width: 30, height: 30, borderRadius: 8, background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.18)', color: '#fff', cursor: 'pointer', fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <i className="fas fa-times"></i>
              </button>
            </div>
          </div>
        </div>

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
        {error && <div className="error-banner" style={{ margin: '10px 16px 0' }}>{error}</div>}
        {importSuccess && (
          <div style={{ margin: '10px 16px 0', padding: '10px 14px', background: 'var(--emerald-50)', border: '1px solid var(--emerald-500)', color: 'var(--emerald-600)', borderRadius: 'var(--radius-md)', fontSize: 12, fontWeight: 600 }}>
            {importSuccess}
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
              </div>
              <button
                type="button"
                className="btn-outline"
                style={{ padding: '4px 10px', fontSize: 10, fontWeight: 700 }}
                onClick={() => toggleSelectAllPreview(!allSelected)}
              >
                {allSelected ? 'Deselect All' : 'Select All'}
              </button>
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
                      {item.isDuplicate && (
                        <span style={{ fontSize: 9, fontWeight: 700, color: 'var(--amber-700)', background: 'var(--amber-50)', padding: '1px 6px', borderRadius: 4, border: '1px solid var(--amber-500)' }}>
                          ⚠️ Duplicate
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
                disabled={selectedPreviewCount === 0 || loading}
                onClick={confirmCsvImport}
                style={{ margin: 0, padding: '8px 16px', width: 'auto', fontSize: 12, minHeight: 38 }}
              >
                {loading ? (
                  <><i className="fas fa-spinner fa-spin"></i> Importing...</>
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
                            checked={dup.selected}
                            onChange={() => {}}
                            style={{ accentColor: '#ef4444', width: 15, height: 15, cursor: 'pointer' }}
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
          /* ── Main Search View ── */
          <>
            {/* ── Bank Summary Pills Card ── */}
            {Object.keys(latestByBank).length > 0 && (
              <div style={{ margin: '10px 14px 0', padding: '10px 12px', background: 'var(--bg-subtle)', border: '1px solid var(--border-color)', borderRadius: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <div style={{ fontSize: 10, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.8, display: 'flex', alignItems: 'center', gap: 5 }}>
                    <i className="fas fa-calendar-check" style={{ color: 'var(--accent-500)', fontSize: 10 }} />
                    Latest Synced
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-muted)' }}>
                      {allRecords.length.toLocaleString('en-IN')} records
                    </span>
                    <button
                      type="button"
                      onClick={scanForBankDuplicates}
                      disabled={scanningDups}
                      style={{
                        height: 22, padding: '0 8px', fontSize: 10, fontWeight: 700,
                        background: scanningDups ? 'rgba(239,68,68,0.1)' : 'linear-gradient(135deg, rgba(239,68,68,0.12), rgba(245,158,11,0.12))',
                        color: '#dc2626', border: '1px solid rgba(239,68,68,0.25)',
                        borderRadius: 6, cursor: scanningDups ? 'wait' : 'pointer', display: 'flex', alignItems: 'center', gap: 4,
                      }}
                      title="Scan and clean duplicate bank transactions"
                    >
                      <i className={`fas ${scanningDups ? 'fa-spinner fa-spin' : 'fa-copy'}`} style={{ fontSize: 9 }} />
                      {scanningDups ? 'Scanning…' : 'Clean Duplicates'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const banks = Object.keys(latestByBank)
                        setMergeSourceBank(banks[0] || '')
                        setMergeTargetBank(banks[1] || banks[0] || '')
                        setCustomTargetBank('')
                        setShowMergeModal(true)
                      }}
                      style={{
                        height: 22, padding: '0 8px', fontSize: 10, fontWeight: 700,
                        background: 'var(--accent-50)',
                        color: 'var(--accent-700)', border: '1px solid var(--accent-200)',
                        borderRadius: 6, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4,
                      }}
                      title="Merge similar bank names into one"
                    >
                      <i className="fas fa-code-merge" style={{ fontSize: 9 }} /> Merge Banks
                    </button>
                  </div>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {Object.entries(latestByBank).map(([bName, dt]) => (
                    <div
                      key={bName}
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: 5,
                        padding: '3px 8px', borderRadius: 20,
                        background: 'var(--bg-card)', border: '1px solid var(--border-color)',
                        boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
                      }}
                    >
                      <span style={{ fontSize: 9, fontWeight: 800, color: 'var(--accent-600)', textTransform: 'uppercase', letterSpacing: 0.3 }}>{bName}</span>
                      <span style={{ width: 3, height: 3, borderRadius: '50%', background: 'var(--border-color)', display: 'inline-block' }} />
                      <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-primary)' }}>{formatDate(dt)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* ── Search Bar ── */}
            <div style={{ padding: '10px 14px 6px' }}>
              <div style={{ position: 'relative' }}>
                <i className="fas fa-search" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', fontSize: 12, pointerEvents: 'none' }}></i>
                <input
                  type="text"
                  placeholder="Search by amount, date, description…"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  style={{
                    width: '100%', padding: '9px 36px 9px 34px',
                    border: '1.5px solid var(--border-color)', borderRadius: 10,
                    fontSize: 12, fontWeight: 500, fontFamily: 'var(--font-body)',
                    color: 'var(--text-primary)', background: 'var(--bg-subtle)', outline: 'none',
                    boxSizing: 'border-box', transition: 'border-color 0.2s',
                  }}
                  onFocus={(e) => e.target.style.borderColor = 'var(--accent-400)'}
                  onBlur={(e) => e.target.style.borderColor = 'var(--border-color)'}
                />
                {searchTerm && (
                  <button
                    onClick={() => setSearchTerm('')}
                    style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', cursor: 'pointer', color: 'var(--text-muted)', fontSize: 11, padding: 0 }}
                  >✕</button>
                )}
              </div>
            </div>

            {/* ── Transaction List ── */}
            <div className="custom-scrollbar" style={{ flex: 1, overflow: 'auto', padding: '0 14px 14px' }}>
              {loading && (
                <div className="loader-wrap">
                  <div className="loader-spinner"></div>
                  <div className="loader-text">Loading…</div>
                </div>
              )}
              {!loading && filtered.length === 0 && !error && (
                <div style={{ textAlign: 'center', padding: '40px 16px', color: 'var(--text-muted)' }}>
                  <div style={{ width: 56, height: 56, borderRadius: '50%', background: 'var(--bg-card)', boxShadow: 'var(--shadow-sm)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px', color: 'var(--accent-200)' }}>
                    <i className="fas fa-search-dollar" style={{ fontSize: 22 }}></i>
                  </div>
                  <p style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 4px' }}>No transactions yet</p>
                  <p style={{ fontSize: 11, fontWeight: 500, margin: 0 }}>Import a CSV bank statement to get started.</p>
                </div>
              )}
              {filtered.map((r, i) => {
                const isCredit = r.credit > 0
                return (
                  <div
                    key={r.id || i}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10,
                      padding: '9px 10px', marginBottom: 5,
                      background: 'var(--bg-card)',
                      border: '1px solid var(--border-color)',
                      borderRadius: 10,
                      transition: 'box-shadow 0.15s',
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.boxShadow = 'var(--shadow-sm)'}
                    onMouseLeave={(e) => e.currentTarget.style.boxShadow = 'none'}
                  >
                    {/* Icon */}
                    <div style={{
                      width: 34, height: 34, borderRadius: 9, flexShrink: 0,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      background: isCredit ? 'rgba(16,185,129,0.1)' : 'rgba(239,68,68,0.08)',
                      color: isCredit ? '#10b981' : '#ef4444',
                    }}>
                      <i className={`fas ${isCredit ? 'fa-arrow-down' : 'fa-arrow-up'}`} style={{ fontSize: 13 }}></i>
                    </div>

                    {/* Date + Description */}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 2 }}>
                        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 170 }}>
                          {r.description || '—'}
                        </span>
                        {r.bank && (
                          <span style={{ fontSize: 9, fontWeight: 700, padding: '1px 5px', borderRadius: 10, background: 'var(--accent-50)', color: 'var(--accent-700)', border: '1px solid var(--accent-200)', flexShrink: 0, textTransform: 'uppercase', letterSpacing: 0.3 }}>
                            {r.bank}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 10, fontWeight: 500, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                        <i className="fas fa-calendar" style={{ fontSize: 8 }} />
                        {formatDate(r.date)}
                        {r.balance > 0 && (
                          <span style={{ marginLeft: 4, color: 'var(--text-muted)' }}>· Bal: ₹{r.balance.toLocaleString('en-IN')}</span>
                        )}
                      </div>
                    </div>

                    {/* Amount */}
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 800, color: isCredit ? '#10b981' : '#ef4444' }}>
                        {isCredit ? '+' : '-'}₹{(isCredit ? r.credit : r.debit).toLocaleString('en-IN')}
                      </div>
                    </div>

                    {/* Delete button */}
                    {r.id && (
                      <button
                        type="button"
                        onClick={() => handleDeleteRecord(r.id)}
                        style={{
                          width: 28, height: 28, background: 'none', border: 'none',
                          color: 'var(--slate-300)', cursor: 'pointer', flexShrink: 0,
                          borderRadius: 7, display: 'flex', alignItems: 'center', justifyContent: 'center',
                          fontSize: 12, transition: 'all 0.15s',
                        }}
                        title="Delete bank record"
                        onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(239,68,68,0.08)'; e.currentTarget.style.color = '#ef4444' }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; e.currentTarget.style.color = 'var(--slate-300)' }}
                      >
                        <i className="fas fa-trash-alt" />
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>

      {/* Bank Name Merge Dialog Overlay */}
      {showMergeModal && (
        <div
          style={{
            position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.75)',
            backdropFilter: 'blur(6px)', zIndex: 130, display: 'flex',
            alignItems: 'center', justifyContent: 'center', padding: 16
          }}
          onClick={() => setShowMergeModal(false)}
        >
          <div
            style={{
              width: '100%', maxWidth: 440, background: 'var(--bg-card, #ffffff)',
              borderRadius: 16, border: '1px solid var(--border-color)', boxShadow: '0 20px 40px rgba(0,0,0,0.3)',
              padding: 20, zIndex: 131
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h4 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: 'var(--text-primary)' }}>
                ✏️ Merge &amp; Rename Bank Names
              </h4>
              <button
                type="button"
                style={{ background: 'none', border: 'none', fontSize: 16, cursor: 'pointer', color: 'var(--text-muted)' }}
                onClick={() => setShowMergeModal(false)}
              >
                ✕
              </button>
            </div>

            <p style={{ margin: '0 0 14px', fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
              Merge bank records formatted under different names (e.g. <b>J&amp;K</b> and <b>J&amp;K BANK</b>) into a single unified bank name across Firebase.
            </p>

            {/* Source Bank Select */}
            <div style={{ marginBottom: 12 }}>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 700, marginBottom: 4, color: 'var(--text-secondary)' }}>
                1. Select Source Bank to Rename (Existing)
              </label>
              <select
                value={mergeSourceBank}
                onChange={(e) => setMergeSourceBank(e.target.value)}
                style={{ width: '100%', padding: '9px 12px', borderRadius: 8, border: '1px solid var(--border-color)', fontSize: 12, background: 'var(--bg-subtle)' }}
              >
                {Object.keys(latestByBank).map((b) => {
                  const cnt = (allRecords || []).filter((r) => r.bank.toLowerCase() === b.toLowerCase()).length
                  return (
                    <option key={b} value={b}>
                      {b} ({cnt} records)
                    </option>
                  )
                })}
              </select>
            </div>

            {/* Target Bank Select / Input */}
            <div style={{ marginBottom: 14 }}>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 700, marginBottom: 4, color: 'var(--text-secondary)' }}>
                2. Select or Type Target Bank Name (Destination)
              </label>
              <select
                value={mergeTargetBank}
                onChange={(e) => setMergeTargetBank(e.target.value)}
                style={{ width: '100%', padding: '9px 12px', borderRadius: 8, border: '1px solid var(--border-color)', fontSize: 12, background: 'var(--bg-subtle)', marginBottom: 6 }}
              >
                {Object.keys(latestByBank).map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
                <option value="__custom__">+ Custom Bank Name...</option>
              </select>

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
        </div>
      )}
    </div>,
    document.body
  )
}
