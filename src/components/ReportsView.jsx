import DropdownToggleIcon from './DropdownToggleIcon.jsx'
import FloatingPanel from './FloatingPanel.jsx'
import AppSelect from './AppSelect.jsx'
import WalletVibeLogo from './WalletVibeLogo.jsx'
import { lazy, Suspense, useState, useEffect, useMemo, useRef, memo } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { db, auth } from '../firebase'
import { normalizeLendingType } from '../api/lending'
import { loadSnapshot, saveSnapshot } from '../api/localCache'
import { parseSafeDate, fetchBankTransactionsFromFirestore } from '../api/bankTransactions'
import { openWhatsApp, openEmail, getPersonContactMap, openWhatsAppPerson, openEmailPerson } from '../utils/commUtils'
import { normalizePersonName } from '../api/entityNormalizer'
import { formatContactSummary, personContactKey, splitExpenseRecipients } from '../utils/personContacts'
import './record-views.css'
import { showAlert } from './CustomDialogModal'
import useToolDialog from './useToolDialog'
import StatDetailDrawer from './StatDetailDrawer'
import StatBreakdownViz, {
  VIZ_DEFAULT_CHANGE_EVENT,
  VizModeSwitch,
  readDefaultVizMode,
} from './StatBreakdownViz'
import {
  buildExpenseStatDetail,
  buildLendingStatDetail,
  buildBankStatDetail,
  formatINR,
  safeAmount,
} from '../utils/overviewStats'
import { DRAWER_BREAKDOWN_MODES, buildDynamicStatDetail } from '../utils/drawerFilters'
import { createSearchIndex, filterIndexedRecords } from '../utils/transactionSearch'

const reportModules = { expense: 'Expenses', lending: 'Lending', bank: 'Bank' }
const ShareFormatModal = lazy(() => import('./ShareFormatModal'))
const expenseRecipients = value => [...new Set(splitExpenseRecipients(value).map(normalizePersonName))]
const expenseRecipientGroup = value => expenseRecipients(value).sort((a, b) => a.localeCompare(b)).join(', ')

function ReportsView({ allExpenses = [], allLending = [], bankRecords: parentBankRecords = [], onSelectTxn, uid, isAdmin = false, searchTerm = '', onClearSearch, bottomToolbarSlot = null, onReportSearchItemsChange }) {
  const [reportType, setReportType] = useState('expense') // 'expense' | 'lending' | 'bank'
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [isAllTime, setIsAllTime] = useState(true)
  const [activeRange, setActiveRange] = useState('allTime')
  const [bankRecords, setBankRecords] = useState(() => {
    if (Array.isArray(parentBankRecords) && parentBankRecords.length > 0) {
      return parentBankRecords.map((r) => ({
        ...r,
        dateObj: parseSafeDate(r.dateObj || r.date),
        date: parseSafeDate(r.dateObj || r.date),
      }))
    }
    return []
  })
  const [exportScope, setExportScope] = useState('range')
  const [expenseBreakdownTab, setExpenseBreakdownTab] = useState('category') // 'category' | 'person'
  const [bankVisibleCount, setBankVisibleCount] = useState(40)
  const [reportStatStack, setReportStatStack] = useState([])
  const [reportVizMode, setReportVizMode] = useState(() => readDefaultVizMode('reports'))
  useEffect(() => {
    const onDefaultChange = (event) => {
      if (event?.detail?.scope === 'reports' && event.detail.mode) {
        setReportVizMode(event.detail.mode)
      }
    }
    window.addEventListener(VIZ_DEFAULT_CHANGE_EVENT, onDefaultChange)
    return () => window.removeEventListener(VIZ_DEFAULT_CHANGE_EVENT, onDefaultChange)
  }, [])
  const [bankReportBreakdownBy, setBankReportBreakdownBy] = useState('bank')
  const [isPrinting, setIsPrinting] = useState(false)

  useEffect(() => {
    const handleBeforePrint = () => flushSync(() => setIsPrinting(true))
    const handleAfterPrint = () => setIsPrinting(false)
    window.addEventListener('beforeprint', handleBeforePrint)
    window.addEventListener('afterprint', handleAfterPrint)
    return () => {
      window.removeEventListener('beforeprint', handleBeforePrint)
      window.removeEventListener('afterprint', handleAfterPrint)
    }
  }, [])

  useEffect(() => {
    setBankVisibleCount(40)
  }, [reportType, startDate, endDate, isAllTime, searchTerm])

  const [pdfSettings, setPdfSettings] = useState({
    showStats: true,
    showBreakdown: true,
    showLedger: true,
    category: true,
    forWhom: true,
    paymentMode: true,
    remarks: true,
    amount: true,
  })

  const [pdfColumns, setPdfColumns] = useState({
    date: true,
    catPerson: true,
    whomType: true,
    paymentBank: true,
    contact: true,
    remarks: true,
    amount: true,
  })

  useEffect(() => {
    if (Array.isArray(parentBankRecords) && parentBankRecords.length > 0) {
      setBankRecords(parentBankRecords.map((r) => ({
        ...r,
        dateObj: parseSafeDate(r.dateObj || r.date),
        date: parseSafeDate(r.dateObj || r.date),
      })))
      return
    }

    const currentUid = uid || auth?.currentUser?.uid || ''
    const cached = loadSnapshot('bank', currentUid) || loadSnapshot('bank')
    if (cached && cached.length > 0) {
      setBankRecords(cached.map((r) => ({
        ...r,
        dateObj: parseSafeDate(r.dateObj || r.date),
        date: parseSafeDate(r.dateObj || r.date),
      })))
    }

    async function loadBankFromFirestore() {
      try {
        const records = await fetchBankTransactionsFromFirestore(currentUid, isAdmin)
        if (records && records.length > 0) {
          setBankRecords(records)
        }
      } catch (err) {
        console.warn('[ReportsView] loadBankFromFirestore warning:', err?.message)
      }
    }

    loadBankFromFirestore()
  }, [parentBankRecords, uid, isAdmin])

  function toYYYYMMDD(date) {
    const y = date.getFullYear()
    const m = String(date.getMonth() + 1).padStart(2, '0')
    const d = String(date.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }

  function applyQuickRange(rangeKey) {
    setActiveRange(rangeKey)
    const now = new Date()
    if (rangeKey === 'allTime') {
      setIsAllTime(true)
      setStartDate('')
      setEndDate('')
      return
    }
    setIsAllTime(false)
    if (rangeKey === 'today') {
      const s = toYYYYMMDD(now)
      setStartDate(s)
      setEndDate(s)
    } else if (rangeKey === 'yesterday') {
      const yest = new Date(now)
      yest.setDate(yest.getDate() - 1)
      const s = toYYYYMMDD(yest)
      setStartDate(s)
      setEndDate(s)
    } else if (rangeKey === 'thisMonth') {
      const start = new Date(now.getFullYear(), now.getMonth(), 1)
      const end = new Date(now.getFullYear(), now.getMonth() + 1, 0)
      setStartDate(toYYYYMMDD(start))
      setEndDate(toYYYYMMDD(end))
    } else if (rangeKey === 'lastMonth') {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1)
      const end = new Date(now.getFullYear(), now.getMonth(), 0)
      setStartDate(toYYYYMMDD(start))
      setEndDate(toYYYYMMDD(end))
    } else if (rangeKey === 'thisYear') {
      const start = new Date(now.getFullYear(), 0, 1)
      const end = new Date(now.getFullYear(), 11, 31)
      setStartDate(toYYYYMMDD(start))
      setEndDate(toYYYYMMDD(end))
    } else if (rangeKey === 'custom') {
      if (!startDate || !endDate) {
        const start = new Date(now.getFullYear(), now.getMonth(), 1)
        setStartDate(toYYYYMMDD(start))
        setEndDate(toYYYYMMDD(now))
      }
    }
  }

  const [expandedGroups, setExpandedGroups] = useState({})
  const [downloading, setDownloading] = useState(false)
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const filtersDialogRef = useToolDialog(() => setFiltersOpen(false), filtersOpen)
  const exportDialogRef = useToolDialog(() => setExportMenuOpen(false), exportMenuOpen)
  const [shareModal, setShareModal] = useState({ open: false, channel: 'whatsapp', contact: '', person: '', personData: null })

  // Build contact map from ALL lending transactions (most recent phone/email per person)
  const personContactMap = useMemo(() => getPersonContactMap(allLending), [allLending])

  function formatCsvRecipients(value) {
    const names = expenseRecipients(value)
    return names.length ? names.join(', ') : 'Self'
  }

  function exportToExcelCSV(scope = 'full') {
    let csvContent = '\uFEFF' // UTF-8 BOM for Microsoft Excel compatibility
    let fileName = ''

    function escapeCSV(val) {
      if (val === null || val === undefined) return '""'
      if (typeof val === 'number' && Number.isFinite(val)) return String(val)
      let str = String(val)
      if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`
      return `"${str.replace(/"/g, '""')}"`
    }

    function sumField(list, getter) {
      return (list || []).reduce((acc, item) => acc + (Number(getter(item)) || 0), 0)
    }

    const generated = toYYYYMMDD(new Date())

    if (scope === 'full') {
      fileName = `WalletVibe_Full_Database_${generated}.csv`
      
      csvContent += 'WalletVibe Personal Finance — Full Database Export\n'
      csvContent += `Generated Date,${generated}\n`
      csvContent += `Summary,${allExpenses.length} Expenses | ${allLending.length} Lending | ${bankRecords.length} Bank\n\n`

      // 1. EXPENSES SECTION
      csvContent += 'SECTION 1: ALL EXPENSES\n'
      csvContent += 'ID,Date,For Whom,Category,Details,Amount (INR),Payment Mode,Remarks,Attachment\n'
      ;(allExpenses || []).forEach(e => {
        const dStr = e.dateObj ? toYYYYMMDD(e.dateObj) : (e.date ? String(e.date).slice(0, 10) : '')
        csvContent += [
          escapeCSV(e.id),
          escapeCSV(dStr),
          escapeCSV(formatCsvRecipients(e.forWhom)),
          escapeCSV(e.category || 'Uncategorized'),
          escapeCSV(e.details || ''),
          escapeCSV(Number(e.amount) || 0),
          escapeCSV(e.paymentMode || 'Cash'),
          escapeCSV(e.remarks || ''),
          escapeCSV(e.hasAttachment ? 'Yes' : 'No')
        ].join(',') + '\n'
      })
      csvContent += `,,,,TOTAL (${allExpenses.length} records),${sumField(allExpenses, e => e.amount)},,,\n`

      // 2. LENDING & BORROWING SECTION
      csvContent += '\nSECTION 2: LENDING & BORROWING\n'
      csvContent += 'ID,Date,Type/Label,Person,Contact,Amount (INR),Remarks,Attachment\n'
      ;(allLending || []).forEach(l => {
        const dStr = l.dateObj ? toYYYYMMDD(l.dateObj) : (l.date ? String(l.date).slice(0, 10) : '')
        const contact = [l.mobileNo || l.phone, l.email].filter(Boolean).join(' | ')
        csvContent += [
          escapeCSV(l.id),
          escapeCSV(dStr),
          escapeCSV(l.label || l.type || ''),
          escapeCSV(l.person || ''),
          escapeCSV(contact),
          escapeCSV(Number(l.amount) || 0),
          escapeCSV(l.remarks || ''),
          escapeCSV(l.hasAttachment ? 'Yes' : 'No')
        ].join(',') + '\n'
      })
      csvContent += `,,,,TOTAL (${allLending.length} records),${sumField(allLending, l => l.amount)},,\n`

      // 3. BANK TRANSACTIONS SECTION
      csvContent += '\nSECTION 3: BANK TRANSACTIONS\n'
      csvContent += 'ID,Date,Bank,Description,Debit (INR),Credit (INR),Balance (INR)\n'
      ;(bankRecords || []).forEach(b => {
        const dStr = b.dateObj ? toYYYYMMDD(b.dateObj) : (b.date ? String(b.date).slice(0, 10) : '')
        csvContent += [
          escapeCSV(b.id),
          escapeCSV(dStr),
          escapeCSV(b.bank || ''),
          escapeCSV(b.description || ''),
          escapeCSV(Number(b.debit) || 0),
          escapeCSV(Number(b.credit) || 0),
          escapeCSV(b.balance !== undefined && b.balance !== '' ? Number(b.balance) || 0 : '')
        ].join(',') + '\n'
      })
      csvContent += `,,,TOTAL (${bankRecords.length} records),${sumField(bankRecords, b => b.debit)},${sumField(bankRecords, b => b.credit)},\n`

    } else if (scope === 'expense') {
      fileName = `WalletVibe_Expenses_Full_${generated}.csv`
      csvContent += 'WalletVibe Personal Finance — All Expenses Export\n'
      csvContent += `Generated Date,${generated}\n\n`
      csvContent += 'Date,For Whom,Category,Details,Amount (INR),Payment Mode,Remarks\n'
      ;(allExpenses || []).forEach(e => {
        const dStr = e.dateObj ? toYYYYMMDD(e.dateObj) : (e.date ? String(e.date).slice(0, 10) : '')
        csvContent += [
          escapeCSV(dStr),
          escapeCSV(formatCsvRecipients(e.forWhom)),
          escapeCSV(e.category || 'Uncategorized'),
          escapeCSV(e.details || ''),
          escapeCSV(Number(e.amount) || 0),
          escapeCSV(e.paymentMode || 'Cash'),
          escapeCSV(e.remarks || '')
        ].join(',') + '\n'
      })
      csvContent += `,,,TOTAL (${allExpenses.length} records),${sumField(allExpenses, e => e.amount)},,\n`
    } else if (scope === 'lending') {
      fileName = `WalletVibe_Lending_Full_${generated}.csv`
      csvContent += 'WalletVibe Personal Finance — All Lending & Borrowing Export\n'
      csvContent += `Generated Date,${generated}\n\n`
      csvContent += 'Date,Type,Person,Contact,Amount (INR),Remarks\n'
      ;(allLending || []).forEach(l => {
        const dStr = l.dateObj ? toYYYYMMDD(l.dateObj) : (l.date ? String(l.date).slice(0, 10) : '')
        const contact = [l.mobileNo || l.phone, l.email].filter(Boolean).join(' | ')
        csvContent += [
          escapeCSV(dStr),
          escapeCSV(l.label || l.type || ''),
          escapeCSV(l.person || ''),
          escapeCSV(contact),
          escapeCSV(Number(l.amount) || 0),
          escapeCSV(l.remarks || '')
        ].join(',') + '\n'
      })
      csvContent += `,,,TOTAL (${allLending.length} records),${sumField(allLending, l => l.amount)},\n`
    } else if (scope === 'bank') {
      fileName = `WalletVibe_BankTransactions_Full_${generated}.csv`
      csvContent += 'WalletVibe Personal Finance — All Bank Transactions Export\n'
      csvContent += `Generated Date,${generated}\n\n`
      csvContent += 'Date,Bank,Description,Debit (INR),Credit (INR),Balance (INR)\n'
      ;(bankRecords || []).forEach(b => {
        const dStr = b.dateObj ? toYYYYMMDD(b.dateObj) : (b.date ? String(b.date).slice(0, 10) : '')
        csvContent += [
          escapeCSV(dStr),
          escapeCSV(b.bank || ''),
          escapeCSV(b.description || ''),
          escapeCSV(Number(b.debit) || 0),
          escapeCSV(Number(b.credit) || 0),
          escapeCSV(b.balance !== undefined && b.balance !== '' ? Number(b.balance) || 0 : '')
        ].join(',') + '\n'
      })
      csvContent += `,,TOTAL (${bankRecords.length} records),${sumField(bankRecords, b => b.debit)},${sumField(bankRecords, b => b.credit)},\n`
    } else {
      // Current Range Export
      const rangeLabel = activeRange === 'allTime' ? 'AllTime' : (startDate && endDate ? `${startDate}_to_${endDate}` : activeRange)
      fileName = `WalletVibe_${reportType === 'expense' ? 'Expenses' : reportType === 'lending' ? 'Lending' : 'BankHistory'}_${rangeLabel}.csv`

      if (reportType === 'expense') {
        csvContent += `WalletVibe Personal Finance — Expenses Export (${rangeLabel})\n`
        csvContent += `Generated Date,${generated}\n\n`
        csvContent += 'Date,For Whom,Category,Details,Amount (INR),Payment Mode,Remarks\n'
        ;(filteredExpenses || []).forEach(e => {
          const dStr = e.dateObj ? toYYYYMMDD(e.dateObj) : (e.date ? String(e.date).slice(0, 10) : '')
          csvContent += [
            escapeCSV(dStr),
            escapeCSV(formatCsvRecipients(e.forWhom)),
            escapeCSV(e.category || 'Uncategorized'),
            escapeCSV(e.details || ''),
            escapeCSV(Number(e.amount) || 0),
            escapeCSV(e.paymentMode || 'Cash'),
            escapeCSV(e.remarks || '')
          ].join(',') + '\n'
        })
        csvContent += `,,,TOTAL (${filteredExpenses.length} records),${sumField(filteredExpenses, e => e.amount)},,\n`
      } else if (reportType === 'lending') {
        csvContent += `WalletVibe Personal Finance — Lending Export (${rangeLabel})\n`
        csvContent += `Generated Date,${generated}\n\n`
        csvContent += 'Date,Type,Person,Contact,Amount (INR),Remarks\n'
        ;(filteredLending || []).forEach(l => {
          const dStr = l.dateObj ? toYYYYMMDD(l.dateObj) : (l.date ? String(l.date).slice(0, 10) : '')
          const contact = [l.mobileNo || l.phone, l.email].filter(Boolean).join(' | ')
          csvContent += [
            escapeCSV(dStr),
            escapeCSV(l.label || l.type || ''),
            escapeCSV(l.person || ''),
            escapeCSV(contact),
            escapeCSV(Number(l.amount) || 0),
            escapeCSV(l.remarks || '')
          ].join(',') + '\n'
        })
        csvContent += `,,,TOTAL (${filteredLending.length} records),${sumField(filteredLending, l => l.amount)},\n`
      } else {
        csvContent += `WalletVibe Personal Finance — Bank Transactions Export (${rangeLabel})\n`
        csvContent += `Generated Date,${generated}\n\n`
        csvContent += 'Date,Bank,Description,Debit (INR),Credit (INR),Balance (INR)\n'
        ;(filteredBankTxns || []).forEach(b => {
          const dStr = b.dateObj ? toYYYYMMDD(b.dateObj) : (b.date ? String(b.date).slice(0, 10) : '')
          csvContent += [
            escapeCSV(dStr),
            escapeCSV(b.bank || ''),
            escapeCSV(b.description || ''),
            escapeCSV(Number(b.debit) || 0),
            escapeCSV(Number(b.credit) || 0),
            escapeCSV(b.balance !== undefined && b.balance !== '' ? Number(b.balance) || 0 : '')
          ].join(',') + '\n'
        })
        csvContent += `,,TOTAL (${filteredBankTxns.length} records),${sumField(filteredBankTxns, b => b.debit)},${sumField(filteredBankTxns, b => b.credit)},\n`
      }
    }

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  const handleDownloadPDF = async (targetModule = 'range') => {
    setDownloading(true)
    try {
      const [
        { jsPDF },
        { default: autoTable },
        {
          PDF_THEME,
          applyWatermarkAndFooters,
          drawPdfHeader,
          drawPdfKpiRow,
          formatPdfAmount,
          formatPdfDate,
          formatRecipients,
        },
      ] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
        import('../utils/pdfBranding'),
      ])
      const doc = new jsPDF()

      const activeModule = (targetModule === 'expense' || targetModule === 'lending' || targetModule === 'bank') ? targetModule : reportType
      const isFullDoc = targetModule === 'full'
      const reportTitle = isFullDoc
        ? 'Full Database Financial Report'
        : activeModule === 'expense'
        ? 'Expenses Statement'
        : activeModule === 'lending'
        ? 'Lend / Borrow Ledger'
        : 'Bank Transactions Statement'
      const generatedDate = formatPdfDate(new Date())

      doc.setProperties({
        title: `WalletVibe — ${reportTitle}`,
        subject: reportTitle,
        author: 'WalletVibe Personal Finance',
      })

      let currentY = drawPdfHeader(doc, {
        title: 'WalletVibe',
        subtitle: reportTitle,
        metaLines: [
          `Generated: ${generatedDate}`,
          isFullDoc ? 'All Modules' : reportModules[activeModule],
          'Confidential',
        ],
      })

      const tableMargin = { top: 20, left: 14, right: 14, bottom: 22 }
      const baseBodyStyles = {
        fontSize: 7.4,
        cellPadding: 2.2,
        textColor: PDF_THEME.ink,
        lineColor: PDF_THEME.border,
        lineWidth: 0.12,
        overflow: 'linebreak',
      }
      const addSectionHeading = (label, color = PDF_THEME.charcoal) => {
        if (currentY > 246) {
          doc.addPage()
          currentY = 21
        }
        doc.setFillColor(...color)
        doc.roundedRect(14, currentY, 2.2, 5.2, 0.8, 0.8, 'F')
        doc.setFont('helvetica', 'bold')
        doc.setFontSize(10.5)
        doc.setTextColor(...PDF_THEME.charcoal)
        doc.text(label, 19, currentY + 4.2)
        currentY += 8
      }

      if (isFullDoc) {
        const totalExp = (allExpenses || []).reduce((acc, item) => acc + (Number(item.amount) || 0), 0)
        const totalDebit = (bankRecords || []).reduce((acc, item) => acc + Math.max(0, safeAmount(item.debit)), 0)
        const totalCredit = (bankRecords || []).reduce((acc, item) => acc + Math.max(0, safeAmount(item.credit)), 0)
        let fullRecv = 0
        let fullPay = 0
        ;(allLending || []).forEach((item) => {
          const norm = normalizeLendingType(item.type)
          const amt = Number(item.amount) || 0
          if (norm === 'LEND') fullRecv += amt
          else if (norm === 'BORROW') fullPay += amt
          else if (norm === 'THEY_RETURN' || norm === 'FORGIVE') fullRecv -= amt
          else if (norm === 'I_RETURN') fullPay -= amt
        })

        currentY = drawPdfKpiRow(doc, currentY, [
          {
            label: 'Total Expenses',
            value: formatPdfAmount(totalExp),
            sub: `${allExpenses.length} recorded entries`,
            color: PDF_THEME.negative,
            accent: PDF_THEME.negative,
          },
          {
            label: 'Lending Receivable / Payable',
            value: `${formatPdfAmount(fullRecv)} / ${formatPdfAmount(fullPay)}`,
            sub: `${allLending.length} ledger entries`,
            color: PDF_THEME.accentDark,
            accent: PDF_THEME.accent,
            fontSize: 9.2,
          },
          {
            label: 'Bank Debits / Credits',
            value: `${formatPdfAmount(totalDebit)} / ${formatPdfAmount(totalCredit)}`,
            sub: `${bankRecords.length} bank transactions`,
            color: PDF_THEME.charcoal,
            accent: PDF_THEME.accentMid,
            fontSize: 9.2,
          },
        ], { height: 22 })

        // Section 1: Expenses
        addSectionHeading(`1. All Expenses Statement (${allExpenses.length})`, PDF_THEME.charcoal)
        const expRows = [...(allExpenses || [])]
          .sort((a, b) => new Date(b.dateObj || b.date || 0) - new Date(a.dateObj || a.date || 0))
          .map((item) => ({
            date: formatPdfDate(item.dateObj || item.date, { compact: true }),
            catPerson: item.category || 'Uncategorized',
            whomType: formatRecipients(item.forWhom),
            paymentBank: item.paymentMode || 'Cash',
            remarks: [item.details, item.remarks].filter(Boolean).join(' — ') || '—',
            amount: formatPdfAmount(item.amount, { sign: '-' }),
          }))

        autoTable(doc, {
          startY: currentY,
          columns: [
            { header: 'Date', dataKey: 'date' },
            { header: 'Category', dataKey: 'catPerson' },
            { header: 'For Whom', dataKey: 'whomType' },
            { header: 'Payment', dataKey: 'paymentBank' },
            { header: 'Details / Remarks', dataKey: 'remarks' },
            { header: 'Amount', dataKey: 'amount' },
          ],
          body: expRows,
          theme: 'striped',
          headStyles: { fillColor: PDF_THEME.charcoal, textColor: PDF_THEME.white, fontSize: 7.5, fontStyle: 'bold', cellPadding: 2.5 },
          bodyStyles: baseBodyStyles,
          alternateRowStyles: { fillColor: PDF_THEME.subtleBg },
          columnStyles: {
            date: { cellWidth: 19 },
            amount: { halign: 'right', fontStyle: 'bold', textColor: PDF_THEME.negative, cellWidth: 25 },
          },
          margin: tableMargin,
          tableWidth: 182,
        })
        currentY = (doc.lastAutoTable?.finalY || currentY) + 10

        // Section 2: Lending & Borrowing
        addSectionHeading(`2. Lend & Borrow Ledger (${allLending.length})`, PDF_THEME.accent)
        const lendColors = []
        const lendRows = [...(allLending || [])]
          .sort((a, b) => new Date(b.dateObj || b.date || 0) - new Date(a.dateObj || a.date || 0))
          .map((item) => {
            const norm = normalizeLendingType(item.type)
            let typeLabel = item.type || 'Entry'
            let sign = ''
            let color = PDF_THEME.ink
            if (norm === 'LEND') { typeLabel = 'Loan Given'; sign = '-'; color = PDF_THEME.negative }
            else if (norm === 'BORROW') { typeLabel = 'Borrowed'; sign = '+'; color = PDF_THEME.positive }
            else if (norm === 'THEY_RETURN') { typeLabel = 'Received Return'; sign = '+'; color = PDF_THEME.positive }
            else if (norm === 'I_RETURN') { typeLabel = 'Paid Return'; sign = '-'; color = PDF_THEME.negative }
            else if (norm === 'FORGIVE') { typeLabel = 'Forgiven'; sign = ''; color = PDF_THEME.amber }
            lendColors.push(color)
            return {
              date: formatPdfDate(item.dateObj || item.date, { compact: true }),
              catPerson: item.person || '—',
              whomType: typeLabel,
              remarks: item.remarks || '—',
              amount: formatPdfAmount(item.amount, { sign }),
            }
          })

        autoTable(doc, {
          startY: currentY,
          columns: [
            { header: 'Date', dataKey: 'date' },
            { header: 'Person', dataKey: 'catPerson' },
            { header: 'Type', dataKey: 'whomType' },
            { header: 'Remarks', dataKey: 'remarks' },
            { header: 'Amount', dataKey: 'amount' },
          ],
          body: lendRows,
          theme: 'striped',
          headStyles: { fillColor: PDF_THEME.accent, textColor: PDF_THEME.white, fontSize: 7.5, fontStyle: 'bold', cellPadding: 2.5 },
          bodyStyles: baseBodyStyles,
          alternateRowStyles: { fillColor: PDF_THEME.subtleBg },
          columnStyles: {
            date: { cellWidth: 19 },
            amount: { halign: 'right', fontStyle: 'bold', cellWidth: 25 },
          },
          margin: tableMargin,
          tableWidth: 182,
          didParseCell(data) {
            if (data.column.dataKey === 'amount' && data.section === 'body') {
              data.cell.styles.textColor = lendColors[data.row.index] || PDF_THEME.ink
            }
          },
        })
        currentY = (doc.lastAutoTable?.finalY || currentY) + 10

        // Section 3: Bank Transactions
        addSectionHeading(`3. Bank Transactions History (${bankRecords.length})`, PDF_THEME.accentMid)
        const bankColors = []
        const bankPdfRows = [...(bankRecords || [])]
          .sort((a, b) => new Date(b.dateObj || b.date || 0) - new Date(a.dateObj || a.date || 0))
          .map((item, idx) => {
            const isDebit = safeAmount(item.debit) > 0
            const amtVal = isDebit ? safeAmount(item.debit) : safeAmount(item.credit)
            bankColors.push(isDebit ? PDF_THEME.negative : PDF_THEME.positive)
            return {
              sNo: idx + 1,
              date: formatPdfDate(item.dateObj || item.date, { compact: true }),
              catPerson: item.bank || 'Bank',
              whomType: item.description || '—',
              paymentBank: isDebit ? 'Debit' : 'Credit',
              amount: formatPdfAmount(amtVal, { sign: isDebit ? '-' : '+' }),
              balance: item.balance !== undefined && item.balance !== '' ? formatPdfAmount(item.balance) : '—',
            }
          })

        autoTable(doc, {
          startY: currentY,
          columns: [
            { header: '#', dataKey: 'sNo' },
            { header: 'Date', dataKey: 'date' },
            { header: 'Bank', dataKey: 'catPerson' },
            { header: 'Description', dataKey: 'whomType' },
            { header: 'Type', dataKey: 'paymentBank' },
            { header: 'Amount', dataKey: 'amount' },
            { header: 'Balance', dataKey: 'balance' },
          ],
          body: bankPdfRows,
          theme: 'striped',
          headStyles: { fillColor: PDF_THEME.accentMid, textColor: PDF_THEME.white, fontSize: 7.5, fontStyle: 'bold', cellPadding: 2.5 },
          bodyStyles: baseBodyStyles,
          alternateRowStyles: { fillColor: PDF_THEME.subtleBg },
          columnStyles: {
            sNo: { cellWidth: 9, halign: 'center', textColor: PDF_THEME.inkMuted },
            date: { cellWidth: 18 },
            paymentBank: { cellWidth: 14 },
            amount: { halign: 'right', fontStyle: 'bold', cellWidth: 23 },
            balance: { halign: 'right', cellWidth: 23 },
          },
          margin: tableMargin,
          tableWidth: 182,
          didParseCell(data) {
            if (data.column.dataKey === 'amount' && data.section === 'body') {
              data.cell.styles.textColor = bankColors[data.row.index] || PDF_THEME.ink
            }
          },
        })
      } else {
        const useFiltered = targetModule === 'range'
        const rawItems = targetModule === 'expense'
          ? allExpenses
          : targetModule === 'lending'
          ? allLending
          : targetModule === 'bank'
          ? bankRecords
          : activeModule === 'expense'
          ? expenseReport.items
          : activeModule === 'lending'
          ? lendingReport.items
          : filteredBankTxns
        const sortedItems = [...(rawItems || [])]
          .sort((a, b) => new Date(b.dateObj || b.date || 0) - new Date(a.dateObj || a.date || 0))

        // Report Parameters Card with clean text wrapping
        const periodLabel = `Period: ${isAllTime || !useFiltered ? 'All Time' : `${formatDate(startDate)} to ${formatDate(endDate)}`}`
        let filterLabel = ''
        if (activeModule === 'expense') {
          const catStr = useFiltered && selectedCats.length ? selectedCats.join(', ') : 'All'
          const whomStr = useFiltered && selectedWhom.length ? selectedWhom.join(', ') : 'All'
          filterLabel = `Categories: ${catStr}  |  For Whom: ${whomStr}`
        } else if (activeModule === 'lending') {
          const typeStr = useFiltered && selectedTypes.length ? selectedTypes.join(', ') : 'All'
          const personStr = useFiltered && selectedPersons.length ? selectedPersons.join(', ') : 'All'
          filterLabel = `Types: ${typeStr}  |  Persons: ${personStr}`
        } else {
          const bankStr = useFiltered && selectedBanks.length ? selectedBanks.join(', ') : 'All Banks'
          const bTypeStr = useFiltered && selectedBankTypes.length ? selectedBankTypes.join(', ') : 'Debit & Credit'
          filterLabel = `Accounts: ${bankStr}  |  Type: ${bTypeStr}  |  ${sortedItems.length} transactions`
        }

        doc.setFont('helvetica', 'normal')
        doc.setFontSize(8.2)
        const wrappedFilter = doc.splitTextToSize(filterLabel, 172)
        const boxHeight = 14 + wrappedFilter.length * 4.2
        doc.setFillColor(...PDF_THEME.subtleBg)
        doc.setDrawColor(...PDF_THEME.border)
        doc.setLineWidth(0.3)
        doc.roundedRect(14, currentY, 182, boxHeight, 2.5, 2.5, 'FD')

        doc.setFont('helvetica', 'bold')
        doc.setFontSize(7.2)
        doc.setTextColor(...PDF_THEME.accentDark)
        doc.text('REPORT PARAMETERS', 19, currentY + 5.5)

        doc.setFont('helvetica', 'normal')
        doc.setFontSize(8.2)
        doc.setTextColor(...PDF_THEME.ink)
        doc.text(periodLabel, 19, currentY + 10.5)
        doc.setTextColor(...PDF_THEME.inkSecondary)
        doc.text(wrappedFilter, 19, currentY + 15)
        currentY += boxHeight + 6

        // Summary KPI Cards (honors pdfSettings.showStats)
        if (pdfSettings.showStats) {
          if (activeModule === 'expense') {
            const totalSpent = sortedItems.reduce((acc, item) => acc + (Number(item.amount) || 0), 0)
            const avgSpend = sortedItems.length ? totalSpent / sortedItems.length : 0
            currentY = drawPdfKpiRow(doc, currentY, [
              { label: 'Total Spent', value: formatPdfAmount(totalSpent), color: PDF_THEME.negative, bg: PDF_THEME.negativeBg, border: [231, 194, 194], accent: PDF_THEME.negative },
              { label: 'Transactions', value: sortedItems.length.toLocaleString('en-IN'), color: PDF_THEME.charcoal, accent: PDF_THEME.accent },
              { label: 'Average Entry', value: formatPdfAmount(avgSpend), color: PDF_THEME.charcoal, accent: PDF_THEME.accentMid },
            ])
          } else if (activeModule === 'lending') {
            let recv = 0
            let pay = 0
            sortedItems.forEach((item) => {
              const norm = normalizeLendingType(item.type)
              const amt = Number(item.amount) || 0
              if (norm === 'LEND') recv += amt
              else if (norm === 'BORROW') pay += amt
              else if (norm === 'THEY_RETURN' || norm === 'FORGIVE') recv -= amt
              else if (norm === 'I_RETURN') pay -= amt
            })
            currentY = drawPdfKpiRow(doc, currentY, [
              { label: 'Net Receivable', value: formatPdfAmount(recv), color: PDF_THEME.positive, bg: PDF_THEME.positiveBg, border: PDF_THEME.accentBorder, accent: PDF_THEME.positive },
              { label: 'Net Payable', value: formatPdfAmount(pay), color: PDF_THEME.negative, bg: PDF_THEME.negativeBg, border: [231, 194, 194], accent: PDF_THEME.negative },
              { label: 'Entries', value: sortedItems.length.toLocaleString('en-IN'), color: PDF_THEME.charcoal, accent: PDF_THEME.accent },
            ])
          } else {
            const debit = sortedItems.reduce((acc, item) => acc + Math.max(0, safeAmount(item.debit)), 0)
            const credit = sortedItems.reduce((acc, item) => acc + Math.max(0, safeAmount(item.credit)), 0)
            currentY = drawPdfKpiRow(doc, currentY, [
              { label: 'Total Debits', value: formatPdfAmount(debit), color: PDF_THEME.negative, bg: PDF_THEME.negativeBg, border: [231, 194, 194], accent: PDF_THEME.negative },
              { label: 'Total Credits', value: formatPdfAmount(credit), color: PDF_THEME.positive, bg: PDF_THEME.positiveBg, border: PDF_THEME.accentBorder, accent: PDF_THEME.positive },
              { label: 'Net Flow', value: formatPdfAmount(credit - debit, { sign: 'auto' }), color: credit - debit >= 0 ? PDF_THEME.positive : PDF_THEME.negative, accent: PDF_THEME.accent },
            ])
          }
        }

        // Breakdown Section (honors pdfSettings.showBreakdown)
        if (pdfSettings.showBreakdown && sortedItems.length > 0) {
          addSectionHeading('Summary Breakdown', PDF_THEME.accent)
          if (activeModule === 'expense') {
            const catMap = {}
            const whomMap = {}
            sortedItems.forEach((item) => {
              const amt = Number(item.amount) || 0
              const cat = item.category || 'Uncategorized'
              const whom = formatRecipients(item.forWhom)
              catMap[cat] = (catMap[cat] || 0) + amt
              whomMap[whom] = (whomMap[whom] || 0) + amt
            })
            const catRows = Object.entries(catMap).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, formatPdfAmount(v)])
            const whomRows = Object.entries(whomMap).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, formatPdfAmount(v)])
            const breakStartY = currentY
            autoTable(doc, {
              startY: breakStartY,
              head: [['By Category', 'Total']],
              body: catRows,
              theme: 'striped',
              headStyles: { fillColor: PDF_THEME.accent, textColor: PDF_THEME.white, fontSize: 7.4, cellPadding: 2 },
              bodyStyles: { fontSize: 7.2, cellPadding: 1.8, textColor: PDF_THEME.ink },
              alternateRowStyles: { fillColor: PDF_THEME.subtleBg },
              columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } },
              margin: { top: 20, left: 14, right: 108, bottom: 22 },
              tableWidth: 88,
            })
            const leftEnd = doc.lastAutoTable?.finalY || breakStartY
            autoTable(doc, {
              startY: breakStartY,
              head: [['By For Whom', 'Total']],
              body: whomRows,
              theme: 'striped',
              headStyles: { fillColor: PDF_THEME.accentMid, textColor: PDF_THEME.white, fontSize: 7.4, cellPadding: 2 },
              bodyStyles: { fontSize: 7.2, cellPadding: 1.8, textColor: PDF_THEME.ink },
              alternateRowStyles: { fillColor: PDF_THEME.subtleBg },
              columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } },
              margin: { top: 20, left: 108, right: 14, bottom: 22 },
              tableWidth: 88,
            })
            currentY = Math.max(leftEnd, doc.lastAutoTable?.finalY || breakStartY) + 8
          } else if (activeModule === 'lending') {
            const pMap = {}
            sortedItems.forEach((item) => {
              const p = normalizePersonName(item.person || 'Person')
              const amt = Number(item.amount) || 0
              const norm = normalizeLendingType(item.type)
              if (norm === 'LEND' || norm === 'I_RETURN') pMap[p] = (pMap[p] || 0) + amt
              else if (norm === 'BORROW' || norm === 'THEY_RETURN' || norm === 'FORGIVE') pMap[p] = (pMap[p] || 0) - amt
            })
            const pColors = []
            const pRows = Object.entries(pMap)
              .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
              .map(([name, net]) => {
                pColors.push(net >= 0 ? PDF_THEME.positive : PDF_THEME.negative)
                return [name, net >= 0 ? 'Receivable' : 'Payable', formatPdfAmount(Math.abs(net), { sign: net >= 0 ? '+' : '-' })]
              })
            autoTable(doc, {
              startY: currentY,
              head: [['Person', 'Status', 'Net Balance']],
              body: pRows,
              theme: 'striped',
              headStyles: { fillColor: PDF_THEME.accent, textColor: PDF_THEME.white, fontSize: 7.5, cellPadding: 2.2 },
              bodyStyles: { fontSize: 7.3, cellPadding: 2, textColor: PDF_THEME.ink },
              alternateRowStyles: { fillColor: PDF_THEME.subtleBg },
              columnStyles: { 2: { halign: 'right', fontStyle: 'bold' } },
              margin: tableMargin,
              tableWidth: 182,
              didParseCell(data) {
                if (data.column.index === 2 && data.section === 'body') {
                  data.cell.styles.textColor = pColors[data.row.index] || PDF_THEME.ink
                }
              },
            })
            currentY = (doc.lastAutoTable?.finalY || currentY) + 8
          } else {
            const bMap = {}
            sortedItems.forEach((item) => {
              const bank = item.bank || 'Bank'
              if (!bMap[bank]) bMap[bank] = { debit: 0, credit: 0, count: 0 }
              bMap[bank].debit += Math.max(0, safeAmount(item.debit))
              bMap[bank].credit += Math.max(0, safeAmount(item.credit))
              bMap[bank].count += 1
            })
            const bRows = Object.entries(bMap)
              .sort((a, b) => b[1].debit + b[1].credit - (a[1].debit + a[1].credit))
              .map(([bank, stats]) => [
                bank,
                String(stats.count),
                formatPdfAmount(stats.debit),
                formatPdfAmount(stats.credit),
              ])
            autoTable(doc, {
              startY: currentY,
              head: [['Bank Account', 'Entries', 'Total Debits', 'Total Credits']],
              body: bRows,
              theme: 'striped',
              headStyles: { fillColor: PDF_THEME.accentMid, textColor: PDF_THEME.white, fontSize: 7.5, cellPadding: 2.2 },
              bodyStyles: { fontSize: 7.3, cellPadding: 2, textColor: PDF_THEME.ink },
              alternateRowStyles: { fillColor: PDF_THEME.subtleBg },
              columnStyles: {
                1: { halign: 'center' },
                2: { halign: 'right', textColor: PDF_THEME.negative, fontStyle: 'bold' },
                3: { halign: 'right', textColor: PDF_THEME.positive, fontStyle: 'bold' },
              },
              margin: tableMargin,
              tableWidth: 182,
            })
            currentY = (doc.lastAutoTable?.finalY || currentY) + 8
          }
        }

        // Detailed Transaction Ledger (honors pdfSettings.showLedger & pdfColumns)
        if (pdfSettings.showLedger) {
          addSectionHeading(`Detailed ${reportTitle} (${sortedItems.length})`, PDF_THEME.charcoal)

          const columns = [{ header: '#', dataKey: 'sNo' }]
          if (pdfColumns.date) columns.push({ header: 'Date', dataKey: 'date' })
          if (pdfColumns.catPerson) columns.push({ header: activeModule === 'expense' ? 'Category' : activeModule === 'lending' ? 'Person' : 'Bank', dataKey: 'catPerson' })
          if (pdfColumns.whomType) columns.push({ header: activeModule === 'expense' ? 'For Whom' : activeModule === 'lending' ? 'Type' : 'Description', dataKey: 'whomType' })
          if (pdfColumns.paymentBank) columns.push({ header: activeModule === 'expense' ? 'Payment' : activeModule === 'lending' ? 'Mode' : 'Type', dataKey: 'paymentBank' })
          if (pdfColumns.contact) columns.push({ header: 'Contact', dataKey: 'contact' })
          if (pdfColumns.remarks) columns.push({ header: 'Remarks / Details', dataKey: 'remarks' })
          if (pdfColumns.amount) columns.push({ header: 'Amount', dataKey: 'amount' })

          const rowColors = []
          const rows = sortedItems.map((item, idx) => {
            const isLend = activeModule === 'lending'
            const isBank = activeModule === 'bank'
            const isDebit = isBank && safeAmount(item.debit) > 0
            const amtVal = isBank ? (isDebit ? safeAmount(item.debit) : safeAmount(item.credit)) : (Number(item.amount) || 0)

            let typeText = item.type || 'Entry'
            let amtStr = formatPdfAmount(amtVal)
            let amtColor = PDF_THEME.negative

            if (isLend) {
              const norm = normalizeLendingType(item.type)
              if (norm === 'LEND') { typeText = 'Loan Given'; amtStr = formatPdfAmount(amtVal, { sign: '-' }); amtColor = PDF_THEME.negative }
              else if (norm === 'BORROW') { typeText = 'Loan Taken'; amtStr = formatPdfAmount(amtVal, { sign: '+' }); amtColor = PDF_THEME.positive }
              else if (norm === 'THEY_RETURN') { typeText = 'Recv Return'; amtStr = formatPdfAmount(amtVal, { sign: '+' }); amtColor = PDF_THEME.positive }
              else if (norm === 'I_RETURN') { typeText = 'Paid Return'; amtStr = formatPdfAmount(amtVal, { sign: '-' }); amtColor = PDF_THEME.negative }
              else if (norm === 'FORGIVE') { typeText = 'Forgiven'; amtStr = formatPdfAmount(amtVal); amtColor = PDF_THEME.amber }
              else { amtColor = PDF_THEME.ink }
            } else if (isBank) {
              amtStr = formatPdfAmount(amtVal, { sign: isDebit ? '-' : '+' })
              amtColor = isDebit ? PDF_THEME.negative : PDF_THEME.positive
            } else {
              amtStr = formatPdfAmount(amtVal, { sign: '-' })
              amtColor = PDF_THEME.negative
            }
            rowColors.push(amtColor)

            const rowData = { sNo: idx + 1 }
            if (pdfColumns.date) rowData.date = formatPdfDate(item.dateObj || item.date, { compact: true })
            if (pdfColumns.catPerson) rowData.catPerson = isBank ? (item.bank || 'Bank') : isLend ? (item.person || '—') : (item.category || 'Uncategorized')
            if (pdfColumns.whomType) rowData.whomType = isBank ? (item.description || '—') : isLend ? typeText : formatRecipients(item.forWhom)
            if (pdfColumns.paymentBank) rowData.paymentBank = isBank ? (isDebit ? 'Debit' : 'Credit') : (item.paymentMode || '—')
            if (pdfColumns.contact) rowData.contact = [item.mobileNo || item.phone, item.email].filter(Boolean).join(' | ') || '—'
            if (pdfColumns.remarks) rowData.remarks = [item.details, item.remarks].filter(Boolean).join(' — ') || '—'
            if (pdfColumns.amount) rowData.amount = amtStr
            return rowData
          })

          const colStyles = { sNo: { cellWidth: 9, halign: 'center', textColor: PDF_THEME.inkMuted } }
          if (pdfColumns.date) colStyles.date = { cellWidth: 18 }
          if (pdfColumns.amount) colStyles.amount = { halign: 'right', fontStyle: 'bold', cellWidth: 25 }

          autoTable(doc, {
            startY: currentY,
            columns,
            body: rows,
            theme: 'striped',
            headStyles: { fillColor: PDF_THEME.charcoal, textColor: PDF_THEME.white, fontSize: 7.4, fontStyle: 'bold', cellPadding: 2.3 },
            bodyStyles: baseBodyStyles,
            alternateRowStyles: { fillColor: PDF_THEME.subtleBg },
            columnStyles: colStyles,
            margin: tableMargin,
            tableWidth: 182,
            didParseCell(data) {
              if (data.column.dataKey === 'amount' && data.section === 'body') {
                data.cell.styles.textColor = rowColors[data.row.index] || PDF_THEME.ink
              }
            },
          })
        }
      }

      // Layer the WalletVibe logo watermark, continuation headers, and footer over EVERY page
      applyWatermarkAndFooters(doc, {
        runningTitle: `WalletVibe — ${reportTitle}`,
        runningRight: isAllTime || targetModule !== 'range' ? 'All Time' : `${formatDate(startDate)} – ${formatDate(endDate)}`,
        footerNote: 'Confidential',
      })

      const outName = isFullDoc ? 'Full_Database' : activeModule.toUpperCase()
      doc.save(`WalletVibe_${outName}_Report_${new Date().toISOString().split('T')[0]}.pdf`)
      return true
    } catch (err) {
      console.error('PDF generation error:', err)
      showAlert({
        title: 'PDF Generation Notice',
        message: 'Could not generate PDF. Please try using Print instead.',
        icon: '⚠️',
        variant: 'warning',
      })
      return false
    } finally {
      setDownloading(false)
    }
  }

  const handleShareReportWhatsApp = () => {
    const rawItems = reportType === 'expense' ? expenseReport.items : reportType === 'lending' ? lendingReport.items : filteredBankTxns
    const count = rawItems.length
    const title = reportType === 'expense' ? 'Expenses Detailed Statement' : reportType === 'lending' ? 'Lend / Borrow Detailed Statement' : 'Bank History Statement'
    const summaryText = reportType === 'expense' ? `Total: ₹${expenseReport.total.toLocaleString('en-IN')}` : reportType === 'lending' ? `Receivable: ₹${lendingReport.receivable.toLocaleString('en-IN')} | Payable: ₹${lendingReport.payable.toLocaleString('en-IN')}` : `Debits: ₹${bankStats.debit.toLocaleString('en-IN')} | Credits: ₹${bankStats.credit.toLocaleString('en-IN')}`

    const header = `📋 *WalletVibe ${title}*\n${summaryText}\nTotal Records: ${count}\n\n`
    const rows = rawItems.slice(0, 30).map((it, idx) => {
      const dateStr = formatDate(it.date || it.dateObj)
      const amtStr = `₹${(it.amount || it.debit || it.credit || 0).toLocaleString('en-IN')}`
      if (reportType === 'expense') {
        return `${idx + 1}. ${dateStr} - ${it.category || 'Expense'} (${it.forWhom || 'Self'}): ${amtStr}${it.remarks ? ' [' + it.remarks + ']' : ''}`
      } else if (reportType === 'lending') {
        return `${idx + 1}. ${dateStr} - ${it.person} (${it.type}): ${amtStr}${it.remarks ? ' [' + it.remarks + ']' : ''}`
      } else {
        return `${idx + 1}. ${dateStr} - ${it.bank || 'Bank'} (${it.description || ''}): ${amtStr}`
      }
    }).join('\n')

    const footer = count > 30 ? `\n\n...and ${count - 30} more transactions.` : ''
    const fullMsg = header + rows + footer
    window.open(`https://wa.me/?text=${encodeURIComponent(fullMsg)}`, '_blank', 'noopener,noreferrer')
  }

  const handleShareReportEmail = () => {
    const rawItems = reportType === 'expense' ? expenseReport.items : reportType === 'lending' ? lendingReport.items : filteredBankTxns
    const count = rawItems.length
    const title = reportType === 'expense' ? 'Expenses Detailed Statement' : reportType === 'lending' ? 'Lend / Borrow Detailed Statement' : 'Bank History Statement'
    const summaryText = reportType === 'expense' ? `Total: ₹${expenseReport.total.toLocaleString('en-IN')}` : reportType === 'lending' ? `Receivable: ₹${lendingReport.receivable.toLocaleString('en-IN')} | Payable: ₹${lendingReport.payable.toLocaleString('en-IN')}` : `Debits: ₹${bankStats.debit.toLocaleString('en-IN')} | Credits: ₹${bankStats.credit.toLocaleString('en-IN')}`

    const subject = `WalletVibe Report: ${title}`
    const header = `WalletVibe ${title}\n${summaryText}\nTotal Records: ${count}\n\n`
    const rows = rawItems.map((it, idx) => {
      const dateStr = formatDate(it.date || it.dateObj)
      const amtStr = `₹${(it.amount || it.debit || it.credit || 0).toLocaleString('en-IN')}`
      if (reportType === 'expense') {
        return `${idx + 1}. ${dateStr} | ${it.category || 'Expense'} | ${it.forWhom || 'Self'} | ${amtStr} | ${it.remarks || ''}`
      } else if (reportType === 'lending') {
        return `${idx + 1}. ${dateStr} | ${it.person} | ${it.type} | ${amtStr} | ${it.remarks || ''}`
      } else {
        return `${idx + 1}. ${dateStr} | ${it.bank || 'Bank'} | ${it.description || ''} | ${amtStr}`
      }
    }).join('\n')

    const body = header + rows
    window.open(`mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`, '_self')
  }

  // Expense filters
  const [selectedCats, setSelectedCats] = useState([])
  const [selectedWhom, setSelectedWhom] = useState([])
  const [showCatDropdown, setShowCatDropdown] = useState(false)
  const [showWhomDropdown, setShowWhomDropdown] = useState(false)

  // Lending filters
  const [selectedTypes, setSelectedTypes] = useState([])
  const [selectedPersons, setSelectedPersons] = useState([])
  const [showTypeDropdown, setShowTypeDropdown] = useState(false)
  const [showPersonDropdown, setShowPersonDropdown] = useState(false)

  // Bank filters
  const [selectedBanks, setSelectedBanks] = useState([])
  const [selectedBankTypes, setSelectedBankTypes] = useState([])
  const [showBankDropdown, setShowBankDropdown] = useState(false)
  const [showBankTypeDropdown, setShowBankTypeDropdown] = useState(false)

  // Available filter options (sorted alphabetically for fast searching)
  const catOptions = useMemo(() => [...new Set(allExpenses.map((e) => e.category).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [allExpenses])
  const whomOptions = useMemo(() => [...new Set(allExpenses.flatMap(e => expenseRecipients(e.forWhom)))].sort((a, b) => a.localeCompare(b)), [allExpenses])
  const personOptions = useMemo(() => [...new Set(allLending.map((l) => l.person).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [allLending])
  const typeOptions = ['Lend', 'Borrow', 'They Return', 'I Return', 'Forgive']
  const bankOptions = useMemo(() => [...new Set((bankRecords || []).map((b) => b.bank).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [bankRecords])
  const bankTypeOptions = ['Debit', 'Credit']

  // Filtered data (date + module filters before bottom search query)
  const baseFilteredExpenses = useMemo(() => {
    return allExpenses.filter((e) => {
      if (!isAllTime && startDate && endDate) {
        const d = new Date(e.date)
        const start = new Date(startDate)
        start.setHours(0, 0, 0, 0)
        const end = new Date(endDate)
        end.setHours(23, 59, 59, 999)
        if (d < start || d > end) return false
      }
      if (selectedCats.length && !selectedCats.includes(e.category)) return false
      if (selectedWhom.length && !expenseRecipients(e.forWhom).some(person => selectedWhom.includes(person))) return false
      return true
    })
  }, [allExpenses, isAllTime, startDate, endDate, selectedCats, selectedWhom])

  const baseFilteredLending = useMemo(() => {
    return allLending.filter((l) => {
      if (!isAllTime && startDate && endDate) {
        const d = new Date(l.date)
        const start = new Date(startDate)
        start.setHours(0, 0, 0, 0)
        const end = new Date(endDate)
        end.setHours(23, 59, 59, 999)
        if (d < start || d > end) return false
      }
      if (selectedTypes.length) {
        const norm = normalizeLendingType(l.type || l.label)
        const match = selectedTypes.some((t) => normalizeLendingType(t) === norm)
        if (!match) return false
      }
      if (selectedPersons.length && !selectedPersons.includes(l.person)) return false
      return true
    })
  }, [allLending, isAllTime, startDate, endDate, selectedTypes, selectedPersons])

  const baseFilteredBankTxns = useMemo(() => {
    return (bankRecords || []).filter((b) => {
      if (!isAllTime && startDate && endDate) {
        const dt = b.dateObj || new Date(b.date)
        const start = new Date(startDate)
        start.setHours(0, 0, 0, 0)
        const end = new Date(endDate)
        end.setHours(23, 59, 59, 999)
        if (dt < start || dt > end) return false
      }
      if (selectedBanks.length && !selectedBanks.includes(b.bank)) return false
      if (selectedBankTypes.length) {
        const isDebit = safeAmount(b.debit) > 0
        const isCredit = safeAmount(b.credit) > 0
        const matchDebit = selectedBankTypes.includes('Debit') && isDebit
        const matchCredit = selectedBankTypes.includes('Credit') && isCredit
        if (!matchDebit && !matchCredit) return false
      }
      return true
    })
  }, [bankRecords, isAllTime, startDate, endDate, selectedBanks, selectedBankTypes])

  // Expose active filtered report dataset to the unified bottom search drawer
  const activeReportSearchItems = useMemo(() => {
    if (reportType === 'expense') {
      return baseFilteredExpenses.map((e) => (e.sheet ? e : { ...e, sheet: 'expense', isLend: false }))
    }
    if (reportType === 'lending') {
      return baseFilteredLending.map((l) => (l.sheet ? l : { ...l, sheet: 'lending', isLend: true }))
    }
    return baseFilteredBankTxns.map((b) => (b.sheet ? b : {
      ...b,
      sheet: 'bank',
      isLend: false,
      amount: parseFloat(b.debit || b.credit || 0),
      category: b.bank || 'Bank',
      details: b.description || b.narration || '',
    }))
  }, [reportType, baseFilteredExpenses, baseFilteredLending, baseFilteredBankTxns])

  useEffect(() => {
    onReportSearchItemsChange?.(activeReportSearchItems, reportType)
  }, [activeReportSearchItems, reportType, onReportSearchItemsChange])

  // Build search index only for the active report module so typing never indexes hidden modules
  const expenseSearchIndex = useMemo(
    () => (reportType === 'expense' ? createSearchIndex(baseFilteredExpenses, { sortByTime: false }) : null),
    [reportType, baseFilteredExpenses]
  )
  const lendingSearchIndex = useMemo(
    () => (reportType === 'lending' ? createSearchIndex(baseFilteredLending, { sortByTime: false }) : null),
    [reportType, baseFilteredLending]
  )
  const bankSearchIndex = useMemo(
    () => (reportType === 'bank' ? createSearchIndex(baseFilteredBankTxns, { sortByTime: false }) : null),
    [reportType, baseFilteredBankTxns]
  )

  // Apply unified bottom search query only to the active report module
  const filteredExpenses = useMemo(
    () => (reportType === 'expense' && searchTerm.trim()
      ? filterIndexedRecords(expenseSearchIndex, searchTerm)
      : baseFilteredExpenses),
    [reportType, expenseSearchIndex, baseFilteredExpenses, searchTerm]
  )
  const filteredLending = useMemo(
    () => (reportType === 'lending' && searchTerm.trim()
      ? filterIndexedRecords(lendingSearchIndex, searchTerm)
      : baseFilteredLending),
    [reportType, lendingSearchIndex, baseFilteredLending, searchTerm]
  )
  const filteredBankTxns = useMemo(
    () => (reportType === 'bank' && searchTerm.trim()
      ? filterIndexedRecords(bankSearchIndex, searchTerm)
      : baseFilteredBankTxns),
    [reportType, bankSearchIndex, baseFilteredBankTxns, searchTerm]
  )

  const bankStats = useMemo(() => {
    if (reportType !== 'bank') return { debit: 0, credit: 0, net: 0, count: 0 }
    let debit = 0
    let credit = 0
    filteredBankTxns.forEach((b) => {
      debit += Math.max(0, safeAmount(b.debit))
      credit += Math.max(0, safeAmount(b.credit))
    })
    return { debit, credit, net: credit - debit, count: filteredBankTxns.length }
  }, [reportType, filteredBankTxns])

  // Expense report
  const expenseReport = useMemo(() => {
    if (reportType !== 'expense') return { total: 0, byCat: {}, byWhom: {}, items: [] }
    let total = 0
    const byCat = {}
    const byWhom = {}
    for (const e of filteredExpenses) {
      total += e.amount
      const normWhom = expenseRecipientGroup(e.forWhom)
      byCat[e.category || 'Uncategorized'] = (byCat[e.category || 'Uncategorized'] || 0) + e.amount
      byWhom[normWhom] = (byWhom[normWhom] || 0) + e.amount
    }
    return { total, byCat, byWhom, items: filteredExpenses }
  }, [reportType, filteredExpenses])

  // Lending report
  const lendingReport = useMemo(() => {
    if (reportType !== 'lending') return { totalLent: 0, totalBorrowed: 0, receivable: 0, payable: 0, byPerson: {}, items: [] }
    let totalLent = 0, totalBorrowed = 0, receivable = 0, payable = 0
    const byPerson = {}
    for (const l of filteredLending) {
      const norm = normalizeLendingType(l.type)
      const normPerson = normalizePersonName(l.person || 'Person')
      if (!byPerson[normPerson]) byPerson[normPerson] = { net: 0, items: [] }
      byPerson[normPerson].items.push(l)
      if (norm === 'LEND') { receivable += l.amount; totalLent += l.amount; byPerson[normPerson].net += l.amount }
      else if (norm === 'BORROW') { payable += l.amount; totalBorrowed += l.amount; byPerson[normPerson].net -= l.amount }
      else if (norm === 'THEY_RETURN') { receivable -= l.amount; byPerson[normPerson].net -= l.amount }
      else if (norm === 'I_RETURN') { payable -= l.amount; byPerson[normPerson].net += l.amount }
      else if (norm === 'FORGIVE') { receivable -= l.amount; byPerson[normPerson].net -= l.amount }
    }
    return { totalLent, totalBorrowed, receivable, payable, byPerson, items: filteredLending }
  }, [reportType, filteredLending])

  function toggleGroup(key) {
    setExpandedGroups((g) => ({ ...g, [key]: !g[key] }))
  }

  function toggleFilter(arr, setArr, val) {
    if (arr.includes(val)) setArr(arr.filter((v) => v !== val))
    else setArr([...arr, val])
  }

  function formatDate(iso) {
    try {
      if (!iso) return ''
      const d = new Date(iso)
      if (isNaN(d.getTime())) return ''
      const day = String(d.getDate()).padStart(2, '0')
      const month = String(d.getMonth() + 1).padStart(2, '0')
      const year = d.getFullYear()
      return `${day}-${month}-${year}`
    } catch { return '' }
  }

  const activeModuleResultCount = reportType === 'expense'
    ? expenseReport.items.length
    : reportType === 'lending'
    ? lendingReport.items.length
    : filteredBankTxns.length

  const periodNames = {
    today: 'Today', yesterday: 'Yesterday', thisMonth: 'This month',
    lastMonth: 'Last month', thisYear: 'This year',
    custom: [startDate, endDate].filter(Boolean).map(formatDate).join(' – ') || 'Custom dates',
  }
  const moduleFilters = {
    expense: [...selectedCats, ...selectedWhom],
    lending: [...selectedTypes, ...selectedPersons],
    bank: [...selectedBanks, ...selectedBankTypes],
  }
  const appliedFilters = [periodNames[activeRange], ...moduleFilters[reportType]].filter(Boolean)
  const activeFilterCount = appliedFilters.length
  const scopeParts = searchTerm.trim() ? [...appliedFilters, `“${searchTerm.trim()}”`] : appliedFilters
  const reportScopeLabel = scopeParts.length ? scopeParts.join(' · ') : 'All time'

  const reportDrawerBaseFilters = useMemo(() => {
    const mappedPeriod = activeRange === 'yesterday'
      ? 'custom'
      : activeRange === 'custom'
      ? 'custom'
      : ['today', 'thisMonth', 'lastMonth', 'thisYear'].includes(activeRange)
      ? activeRange
      : 'allTime'
    const normalizedTypes = selectedTypes.map((t) => {
      const k = normalizeLendingType(t)
      return k === 'THEY_RETURN' ? 'THEY_RETURN' : k === 'I_RETURN' ? 'I_RETURN' : k
    })
    const flowFromFilter = selectedBankTypes.length === 1
      ? (selectedBankTypes[0] === 'Debit' ? 'debit' : selectedBankTypes[0] === 'Credit' ? 'credit' : 'all')
      : 'all'
    return {
      expense: {
        period: mappedPeriod,
        startDate: mappedPeriod === 'custom' ? startDate : '',
        endDate: mappedPeriod === 'custom' ? endDate : '',
        categories: selectedCats,
        recipients: selectedWhom,
        query: searchTerm.trim(),
      },
      lending: {
        period: mappedPeriod,
        startDate: mappedPeriod === 'custom' ? startDate : '',
        endDate: mappedPeriod === 'custom' ? endDate : '',
        types: normalizedTypes,
        persons: selectedPersons,
        query: searchTerm.trim(),
      },
      bank: {
        period: mappedPeriod,
        startDate: mappedPeriod === 'custom' ? startDate : '',
        endDate: mappedPeriod === 'custom' ? endDate : '',
        banks: selectedBanks,
        bankFlow: flowFromFilter,
        query: searchTerm.trim(),
      },
    }
  }, [activeRange, startDate, endDate, selectedCats, selectedWhom, selectedTypes, selectedPersons, selectedBanks, selectedBankTypes, searchTerm])
  void reportScopeLabel
  void buildExpenseStatDetail
  void buildLendingStatDetail
  void buildBankStatDetail

  function clearActiveModuleFilters() {
    applyQuickRange('allTime')
    onClearSearch?.()
    if (reportType === 'expense') {
      setSelectedCats([])
      setSelectedWhom([])
    } else if (reportType === 'lending') {
      setSelectedTypes([])
      setSelectedPersons([])
    } else {
      setSelectedBanks([])
      setSelectedBankTypes([])
    }
  }

  return (
    <div className="reports-view animate-fade-in">
      {/* Report Summary Stats directly below header tabs */}
      {reportType === 'expense' ? (
        <div className="report-summary" role="group" aria-label="Expense report summary">
          <button
            type="button"
            className="report-stat report-stat-btn"
            aria-haspopup="dialog"
            aria-label={`Total Spent: ₹${expenseReport.total.toLocaleString('en-IN')}. View details`}
            onClick={() => setReportStatStack([{ module: 'expense', kind: 'filtered' }])}
          >
            <span className="label">Total Spent</span>
            <span className="value">₹{expenseReport.total.toLocaleString('en-IN')}</span>
          </button>
          <button
            type="button"
            className="report-stat report-stat-btn"
            aria-haspopup="dialog"
            aria-label={`Transactions: ${expenseReport.items.length.toLocaleString('en-IN')}. View details`}
            onClick={() => setReportStatStack([{ module: 'expense', kind: 'transactions' }])}
          >
            <span className="label">Transactions</span>
            <span className="value">{expenseReport.items.length.toLocaleString('en-IN')}</span>
          </button>
        </div>
      ) : reportType === 'lending' ? (
        <div className="report-summary" role="group" aria-label="Lending report summary">
          <button
            type="button"
            className="report-stat report-stat-btn"
            aria-haspopup="dialog"
            aria-label={`Receivable: ₹${lendingReport.receivable.toLocaleString('en-IN')}. View details`}
            onClick={() => setReportStatStack([{ module: 'lending', kind: 'receivable' }])}
          >
            <span className="label">Receivable</span>
            <span className="value" style={{ color: 'var(--fin-positive)' }}>₹{lendingReport.receivable.toLocaleString('en-IN')}</span>
          </button>
          <button
            type="button"
            className="report-stat report-stat-btn"
            aria-haspopup="dialog"
            aria-label={`Payable: ₹${lendingReport.payable.toLocaleString('en-IN')}. View details`}
            onClick={() => setReportStatStack([{ module: 'lending', kind: 'payable' }])}
          >
            <span className="label">Payable</span>
            <span className="value" style={{ color: 'var(--fin-negative)' }}>₹{lendingReport.payable.toLocaleString('en-IN')}</span>
          </button>
        </div>
      ) : (
        <div className="report-summary" role="group" aria-label="Bank report summary">
          <button
            type="button"
            className="report-stat report-stat-btn"
            aria-haspopup="dialog"
            aria-label={`Total Debits: ₹${bankStats.debit.toLocaleString('en-IN', { maximumFractionDigits: 2 })}. View details`}
            onClick={() => setReportStatStack([{ module: 'bank', kind: 'debit' }])}
          >
            <span className="label">Total Debits</span>
            <span className="value negative" style={{ color: 'var(--fin-negative)' }}>₹{bankStats.debit.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
          </button>
          <button
            type="button"
            className="report-stat report-stat-btn"
            aria-haspopup="dialog"
            aria-label={`Total Credits: ₹${bankStats.credit.toLocaleString('en-IN', { maximumFractionDigits: 2 })}. View details`}
            onClick={() => setReportStatStack([{ module: 'bank', kind: 'credit' }])}
          >
            <span className="label">Total Credits</span>
            <span className="value positive" style={{ color: 'var(--fin-positive)' }}>₹{bankStats.credit.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
          </button>
          <button
            type="button"
            className="report-stat report-stat-btn"
            aria-haspopup="dialog"
            aria-label={`Transactions: ${bankStats.count.toLocaleString('en-IN')}. View details`}
            onClick={() => setReportStatStack([{ module: 'bank', kind: 'count' }])}
          >
            <span className="label">Transactions</span>
            <span className="value">{bankStats.count.toLocaleString('en-IN')}</span>
          </button>
        </div>
      )}
      {reportStatStack.map((focus, idx) => {
        const mod = focus.module
        const recordsForMod = mod === 'expense' ? allExpenses : mod === 'lending' ? allLending : bankRecords
        const baseInit = reportDrawerBaseFilters[mod] || {}
        const initFilters = {
          ...(mod === 'lending' && focus.person
            ? { ...baseInit, persons: [focus.person], types: [] }
            : mod === 'lending' && focus.kind === 'receivable' && !baseInit.types?.length
            ? { ...baseInit, types: ['LEND', 'THEY_RETURN', 'FORGIVE'] }
            : mod === 'lending' && focus.kind === 'payable' && !baseInit.types?.length
            ? { ...baseInit, types: ['BORROW', 'I_RETURN'] }
            : mod === 'bank' && (focus.kind === 'credit' || focus.kind === 'debit') && baseInit.bankFlow === 'all'
            ? { ...baseInit, bankFlow: focus.kind }
            : baseInit),
          ...(focus.extraFilters || {}),
        }
        return (
          <StatDetailDrawer
            key={`${mod}-${focus?.kind}-${focus?.person || idx}-${focus?.extraKey || ''}`}
            mode={mod}
            kind={focus.kind}
            records={recordsForMod}
            initialQuery={{ kind: focus.kind, person: focus.person, initialFilters: initFilters }}
            isSubView={idx > 0}
            covered={idx < reportStatStack.length - 1}
            zIndex={140 + idx}
            onClose={() => setReportStatStack((prev) => prev.slice(0, idx))}
            onBreakdownAction={(action) => {
              if (action?.type === 'person') {
                setReportStatStack((prev) => [...prev, { module: 'lending', kind: 'person', person: action.person }])
              }
            }}
            onSelectRow={onSelectTxn ? (raw) => {
              onSelectTxn(raw)
            } : undefined}
          />
        )
      })}

      {(() => {
        const filtersTitle = activeFilterCount
          ? `Filters · ${reportModules[reportType]} · ${appliedFilters.join(' · ')}`
          : `Filters · ${reportModules[reportType]}`
        const bottomControls = (
          <div className={`report-bottom-toolbar${bottomToolbarSlot ? ' is-docked' : ''}`} role="group" aria-label="Report controls">
            {reportType === 'expense' && (
              <label
                className={`report-bottom-btn report-group-toggle${expenseBreakdownTab === 'person' ? ' is-active' : ''}`}
                title="Group by person"
              >
                <input
                  type="checkbox"
                  checked={expenseBreakdownTab === 'person'}
                  aria-label="Group by person"
                  onChange={(event) => setExpenseBreakdownTab(event.target.checked ? 'person' : 'category')}
                />
                <span className="report-group-label-full">Group by person</span>
                <span className="report-group-label-short" aria-hidden="true">Person</span>
              </label>
            )}

            <button
              type="button"
              onClick={() => setFiltersOpen(true)}
              className={`report-bottom-btn report-filter-trigger${activeFilterCount > 0 ? ' is-active' : ''}`}
              aria-haspopup="dialog"
              aria-expanded={filtersOpen}
              aria-label={filtersTitle}
              title={filtersTitle}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg>
              <span>Filters</span>
              {activeFilterCount > 0 && <span className="report-filter-badge" aria-hidden="true">{activeFilterCount}</span>}
            </button>

            <button
              type="button"
              onClick={() => setExportMenuOpen(true)}
              className="report-bottom-btn report-export-trigger"
              aria-haspopup="dialog"
              aria-expanded={exportMenuOpen}
              aria-label="Export statement or full database"
              title="Export Statement or Full Database"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m7 10 5 5 5-5" /><path d="M12 15V3" /></svg>
              <span>Export</span>
            </button>
          </div>
        )
        return bottomToolbarSlot ? createPortal(bottomControls, bottomToolbarSlot) : bottomControls
      })()}

      {searchTerm.trim() && (
        <div className="active-search-banner" role="status">
          <span className="active-search-text">
            Search: <strong>“{searchTerm.trim()}”</strong> ({activeModuleResultCount.toLocaleString('en-IN')})
          </span>
          {onClearSearch && (
            <button type="button" className="active-search-clear" onClick={onClearSearch}>
              Clear
            </button>
          )}
        </div>
      )}

      {/* Portal Export & Share Sheet */}
        {exportMenuOpen && createPortal(
          <div className="export-sheet-overlay">
            <div className="export-sheet-backdrop" onClick={() => setExportMenuOpen(false)} />
            <div ref={exportDialogRef} tabIndex={-1} className="export-sheet" role="dialog" aria-modal="true" aria-labelledby="export-sheet-title">
              <div className="export-sheet-header report-drawer-header">
                <button type="button" className="export-sheet-close" aria-label="Back to report from export" onClick={() => setExportMenuOpen(false)}>←</button>
                <div>
                  <h4 id="export-sheet-title">Export &amp; Share</h4>
                </div>
              </div>
              <div className="export-sheet-body custom-scrollbar">
                <div className="report-export-scope">
                  <span id="report-export-scope-label">Records to export</span>
                  <AppSelect
                    ariaLabelledBy="report-export-scope-label"
                    value={exportScope}
                    onChange={setExportScope}
                    minWidth={200}
                  >
                    <option value="range">Current report</option>
                    <option value="full">All records</option>
                    <option value="expense">All expenses</option>
                    <option value="lending">All lending records</option>
                    <option value="bank">All bank transactions</option>
                  </AppSelect>
                </div>
                <div className="export-btn-pair" role="group" aria-label="Download format">
                  <button type="button" className="export-action-btn is-csv" onClick={() => { setExportMenuOpen(false); exportToExcelCSV(exportScope) }}>Download CSV</button>
                  <button type="button" className="export-action-btn is-pdf" disabled={downloading} onClick={async () => {
                    if (await handleDownloadPDF(exportScope)) setExportMenuOpen(false)
                  }}>{downloading ? 'Preparing PDF…' : 'Download PDF'}</button>
                </div>

                <div className="export-section-label">Share &amp; Print</div>
                <div className="export-share-row">
                  <button
                    type="button"
                    className="export-share-btn"
                    onClick={() => { setExportMenuOpen(false); handleShareReportWhatsApp() }}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ color: 'var(--fin-positive)' }}><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" /></svg>
                    WhatsApp
                  </button>
                  <button
                    type="button"
                    className="export-share-btn"
                    onClick={() => { setExportMenuOpen(false); handleShareReportEmail() }}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" /></svg>
                    Email
                  </button>
                  <button
                    type="button"
                    className="export-share-btn"
                    onClick={() => {
                      flushSync(() => {
                        setExportMenuOpen(false)
                        setIsPrinting(true)
                      })
                      window.print()
                    }}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><rect x="6" y="14" width="12" height="8" /></svg>
                    Print
                  </button>
                </div>

                {/* Collapsible PDF Sections & Columns */}
                <details className="export-prefs-box">
                  <summary>
                    <span>Customize PDF sections &amp; columns</span>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                  </summary>
                  <div className="export-prefs-grid">
                    {[
                      { key: 'showStats', label: 'Summary stats' },
                      { key: 'showBreakdown', label: 'Breakdown' },
                      { key: 'showLedger', label: 'Ledger table' },
                    ].map(({ key, label }) => (
                      <label key={key} className="export-pref-check">
                        <input
                          type="checkbox"
                          checked={pdfSettings[key]}
                          onChange={() => setPdfSettings(s => ({ ...s, [key]: !s[key] }))}
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                  <div className="export-prefs-grid">
                    {[
                      { key: 'date', label: 'Date' },
                      { key: 'catPerson', label: reportType === 'expense' ? 'Category' : reportType === 'lending' ? 'Person' : 'Bank' },
                      { key: 'whomType', label: reportType === 'expense' ? 'For Whom' : reportType === 'lending' ? 'Type' : 'Description' },
                      { key: 'paymentBank', label: 'Payment mode' },
                      { key: 'contact', label: 'Contact' },
                      { key: 'remarks', label: 'Remarks' },
                      { key: 'amount', label: 'Amount' },
                    ].map(({ key, label }) => (
                      <label key={key} className="export-pref-check">
                        <input
                          type="checkbox"
                          checked={pdfColumns[key]}
                          onChange={() => setPdfColumns(c => ({ ...c, [key]: !c[key] }))}
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </details>
              </div>
            </div>
          </div>,
          document.body
        )}

        {/* Portal Combined Filters Drawer */}
        {filtersOpen && createPortal(
          <div className="export-sheet-overlay">
            <div className="export-sheet-backdrop" onClick={() => setFiltersOpen(false)} />
            <div ref={filtersDialogRef} tabIndex={-1} className="export-sheet report-filters-drawer" role="dialog" aria-modal="true" aria-labelledby="filters-drawer-title">
              <div className="export-sheet-header report-drawer-header">
                <button type="button" className="export-sheet-close" aria-label="Back to report from filters" onClick={() => setFiltersOpen(false)}>←</button>
                <div>
                  <h4 id="filters-drawer-title">Filters</h4>
                </div>
              </div>
              <div className="export-sheet-body custom-scrollbar">
                <div className="report-type-switcher" role="group" aria-label="Report type">
                  {Object.entries(reportModules).map(([id, label]) => (
                    <button key={id} type="button" aria-pressed={reportType === id}
                      className={`report-type-btn${reportType === id ? ' active' : ''}`} onClick={() => setReportType(id)}>
                      {label}
                    </button>
                  ))}
                </div>
                <div className="filter-drawer-section">
                  <div className="export-section-label">Period</div>
                  <div className="filter-period-grid" role="radiogroup" aria-label="Period">
                    {[
                      ['allTime', 'All time'],
                      ['today', 'Today'],
                      ['yesterday', 'Yesterday'],
                      ['thisMonth', 'This month'],
                      ['lastMonth', 'Last month'],
                      ['thisYear', 'This year'],
                      ['custom', 'Custom dates'],
                    ].map(([id, label]) => (
                      <button
                        type="button"
                        key={id}
                        role="radio"
                        aria-checked={activeRange === id}
                        className={`filter-period-chip${activeRange === id ? ' is-active' : ''}`}
                        onClick={() => applyQuickRange(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {activeRange === 'custom' && (
                    <div className="date-range-row" style={{ marginTop: 10, marginBottom: 0 }}>
                      <input type="date" aria-label="Report start date" value={startDate} onChange={(event) => { setStartDate(event.target.value); setIsAllTime(false) }} />
                      <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>to</span>
                      <input type="date" aria-label="Report end date" value={endDate} onChange={(event) => { setEndDate(event.target.value); setIsAllTime(false) }} />
                    </div>
                  )}
                </div>

                <div className="filter-drawer-section">
                  <div className="export-section-label">Refine by</div>
                  {reportType === 'expense' && (
                    <div className="filter-drawer-fields">
                      <MultiSelect
                        label="Category"
                        options={catOptions}
                        selected={selectedCats}
                        onChange={setSelectedCats}
                        open={showCatDropdown}
                        setOpen={setShowCatDropdown}
                      />
                      <MultiSelect
                        label="For Whom"
                        options={whomOptions}
                        selected={selectedWhom}
                        onChange={setSelectedWhom}
                        open={showWhomDropdown}
                        setOpen={setShowWhomDropdown}
                      />
                    </div>
                  )}
                  {reportType === 'lending' && (
                    <div className="filter-drawer-fields">
                      <MultiSelect
                        label="Type"
                        options={typeOptions}
                        selected={selectedTypes}
                        onChange={setSelectedTypes}
                        open={showTypeDropdown}
                        setOpen={setShowTypeDropdown}
                      />
                      <MultiSelect
                        label="Person"
                        options={personOptions}
                        selected={selectedPersons}
                        onChange={setSelectedPersons}
                        open={showPersonDropdown}
                        setOpen={setShowPersonDropdown}
                      />
                    </div>
                  )}
                  {reportType === 'bank' && (
                    <div className="filter-drawer-fields">
                      <MultiSelect
                        label="Bank"
                        options={bankOptions}
                        selected={selectedBanks}
                        onChange={setSelectedBanks}
                        open={showBankDropdown}
                        setOpen={setShowBankDropdown}
                      />
                      <MultiSelect
                        label="Txn Type"
                        options={bankTypeOptions}
                        selected={selectedBankTypes}
                        onChange={setSelectedBankTypes}
                        open={showBankTypeDropdown}
                        setOpen={setShowBankTypeDropdown}
                      />
                    </div>
                  )}
                </div>
              </div>
              <div className="filter-drawer-footer">
                <button type="button" className="filter-drawer-clear" onClick={clearActiveModuleFilters} disabled={activeFilterCount === 0 && !searchTerm.trim()}>
                  Clear all
                </button>
                <button type="button" className="filter-drawer-apply" onClick={() => setFiltersOpen(false)}>
                  Show {activeModuleResultCount.toLocaleString('en-IN')} results
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Results */}
      {reportType === 'expense' ? (
        <div>
          <div className="sd-breakdown-bar" style={{ margin: '0 0 8px' }}>
            <div className="section-title" style={{ margin: 0 }}>
              {expenseBreakdownTab === 'category' ? 'By Category' : 'By Person'}
            </div>
            <VizModeSwitch
              value={reportVizMode}
              onChange={setReportVizMode}
              ariaLabel="Expense report chart style"
            />
          </div>

          {/* Tab Content 1: By Category */}
          {expenseBreakdownTab === 'category' && (() => {
            const entries = Object.entries(expenseReport.byCat)
              .sort((a, b) => b[1] - a[1])
            const maxVal = Math.max(1, ...entries.map(([, v]) => v))
            if (reportVizMode !== 'bars' && entries.length) {
              const counts = new Map()
              expenseReport.items.forEach((e) => {
                const c = e.category || 'Uncategorized'
                counts.set(c, (counts.get(c) || 0) + 1)
              })
              const vizItems = entries.map(([cat, total]) => ({
                key: cat,
                label: cat,
                meta: `${counts.get(cat) || 0} entries`,
                count: counts.get(cat) || 0,
                rawValue: total,
                valueText: formatINR(total),
                pct: expenseReport.total > 0 ? Math.round((total / expenseReport.total) * 100) : 0,
                barPct: Math.max(4, Math.round((total / maxVal) * 100)),
                tone: 'neutral',
                action: { category: cat },
              }))
              return (
                <div className="report-viz-panel">
                  <StatBreakdownViz
                    vizMode={reportVizMode}
                    items={vizItems}
                    canClick
                    totalLabel={formatINR(expenseReport.total)}
                    onSelect={(action) => {
                      if (action?.category) {
                        setReportStatStack([{ module: 'expense', kind: 'category', extraKey: action.category, extraFilters: { categories: [action.category] } }])
                      }
                    }}
                  />
                </div>
              )
            }
            return (
              <div className="breakdown-list">
                {entries.map(([cat, total]) => {
                  const pct = expenseReport.total > 0 ? (total / expenseReport.total) * 100 : 0
                  const barPct = Math.max(2, (total / maxVal) * 100)
                  const isOpen = !!expandedGroups['cat-' + cat]
                  return (
                    <div key={cat} className="breakdown-group">
                      <div className="breakdown-header" onClick={() => toggleGroup('cat-' + cat)} role="button" tabIndex={0} aria-expanded={isOpen} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleGroup('cat-' + cat) } }}>
                        <div className="breakdown-top-row">
                          <span className="group-name">{cat}</span>
                          <span className="breakdown-right">
                            <span className="breakdown-share">{pct < 0.1 && pct > 0 ? '<0.1' : pct.toFixed(1)}%</span>
                            <span className="group-total">₹{total.toLocaleString('en-IN')}</span>
                            <span className={`breakdown-chevron${isOpen ? ' is-open' : ''}`} aria-hidden="true">
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
                            </span>
                          </span>
                        </div>
                        <div className="breakdown-bar-track" aria-hidden="true">
                          <div className="breakdown-bar-fill" style={{ width: `${barPct}%` }} />
                        </div>
                      </div>
                      {isOpen && (
                        <div style={{ padding: '4px 12px 10px', background: 'var(--bg-subtle)' }}>
                          {expenseReport.items.filter((e) => (e.category || 'Uncategorized') === cat).map((e, i) => (
                            <div
                              key={i}
                              onClick={() => onSelectTxn?.(e)}
                              className="report-txn-row"
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                gap: 10,
                                padding: '7px 6px',
                                fontSize: 12,
                                borderBottom: '1px solid var(--border-color)',
                                cursor: 'pointer',
                              }}
                            >
                              <span style={{ color: 'var(--text-secondary)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{formatDate(e.date)} · {e.details || 'Expense'}</span>
                              <span style={{ fontWeight: 650, fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>₹{e.amount.toLocaleString('en-IN')}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
                {!entries.length && (
                  <div style={{ padding: 20, textAlign: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
                    No matching categories.
                    {searchTerm.trim() && onClearSearch && (
                      <div><button type="button" className="active-search-clear-inline" onClick={onClearSearch}>Clear search</button></div>
                    )}
                  </div>
                )}
              </div>
            )
          })()}

          {/* Tab Content 2: By Person */}
          {expenseBreakdownTab === 'person' && (() => {
            const entries = Object.entries(expenseReport.byWhom)
              .sort((a, b) => b[1] - a[1])
            const maxVal = Math.max(1, ...entries.map(([, v]) => v))
            if (reportVizMode !== 'bars' && entries.length) {
              const counts = new Map()
              expenseReport.items.forEach((e) => {
                const w = expenseRecipientGroup(e.forWhom)
                counts.set(w, (counts.get(w) || 0) + 1)
              })
              const vizItems = entries.map(([whom, total]) => ({
                key: whom,
                label: whom,
                meta: `${counts.get(whom) || 0} entries`,
                count: counts.get(whom) || 0,
                rawValue: total,
                valueText: formatINR(total),
                pct: expenseReport.total > 0 ? Math.round((total / expenseReport.total) * 100) : 0,
                barPct: Math.max(4, Math.round((total / maxVal) * 100)),
                tone: 'neutral',
                action: { recipient: whom },
              }))
              return (
                <div className="report-viz-panel">
                  <StatBreakdownViz
                    vizMode={reportVizMode}
                    items={vizItems}
                    canClick
                    totalLabel={formatINR(expenseReport.total)}
                    onSelect={(action) => {
                      if (action?.recipient) {
                        const first = action.recipient.split(',')[0].trim()
                        setReportStatStack([{ module: 'expense', kind: 'filtered', extraKey: action.recipient, extraFilters: { recipients: [first] } }])
                      }
                    }}
                  />
                </div>
              )
            }
            return (
              <div className="breakdown-list">
                {entries.map(([whom, total]) => {
                  const pct = expenseReport.total > 0 ? (total / expenseReport.total) * 100 : 0
                  const barPct = Math.max(2, (total / maxVal) * 100)
                  const isOpen = !!expandedGroups['whom-' + whom]
                  return (
                    <div key={whom} className="breakdown-group">
                      <div className="breakdown-header" onClick={() => toggleGroup('whom-' + whom)} role="button" tabIndex={0} aria-expanded={isOpen} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleGroup('whom-' + whom) } }}>
                        <div className="breakdown-top-row">
                          <span className="group-name">{whom}</span>
                          <span className="breakdown-right">
                            <span className="breakdown-share">{pct < 0.1 && pct > 0 ? '<0.1' : pct.toFixed(1)}%</span>
                            <span className="group-total">₹{total.toLocaleString('en-IN')}</span>
                            <span className={`breakdown-chevron${isOpen ? ' is-open' : ''}`} aria-hidden="true">
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
                            </span>
                          </span>
                        </div>
                        <div className="breakdown-bar-track" aria-hidden="true">
                          <div className="breakdown-bar-fill" style={{ width: `${barPct}%` }} />
                        </div>
                      </div>
                      {isOpen && (
                        <div style={{ padding: '4px 12px 10px', background: 'var(--bg-subtle)' }}>
                          {expenseReport.items.filter(e => expenseRecipientGroup(e.forWhom) === whom).map((e, i) => (
                            <div
                              key={i}
                              onClick={() => onSelectTxn?.(e)}
                              className="report-txn-row"
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                gap: 10,
                                padding: '7px 6px',
                                fontSize: 12,
                                borderBottom: '1px solid var(--border-color)',
                                cursor: 'pointer',
                              }}
                            >
                              <span style={{ color: 'var(--text-secondary)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{formatDate(e.date)} · {e.category} · {e.details}</span>
                              <span style={{ fontWeight: 650, fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>₹{e.amount.toLocaleString('en-IN')}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
                {!entries.length && (
                  <div style={{ padding: 20, textAlign: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
                    No matching people.
                    {searchTerm.trim() && onClearSearch && (
                      <div><button type="button" className="active-search-clear-inline" onClick={onClearSearch}>Clear search</button></div>
                    )}
                  </div>
                )}
              </div>
            )
          })()}
        </div>
      ) : reportType === 'lending' ? (
        <div>
          <div className="sd-breakdown-bar" style={{ margin: '0 0 8px' }}>
            <div className="section-title" style={{ margin: 0 }}>By Person</div>
            <VizModeSwitch
              value={reportVizMode}
              onChange={setReportVizMode}
              ariaLabel="Lending report chart style"
            />
          </div>

          {(() => {
            const entries = Object.entries(lendingReport.byPerson)
              .sort((a, b) => Math.abs(b[1].net) - Math.abs(a[1].net))
            const maxAbs = Math.max(1, ...entries.map(([, d]) => Math.abs(d.net)))
            if (reportVizMode !== 'bars' && entries.length) {
              const vizItems = entries.map(([person, data]) => ({
                key: person,
                label: person,
                meta: `${data.items.length} entries`,
                count: data.items.length,
                rawValue: data.net,
                valueText: formatINR(data.net, { signed: true }),
                barPct: Math.max(4, Math.round((Math.abs(data.net) / maxAbs) * 100)),
                tone: data.net >= 0 ? 'positive' : 'negative',
                action: { person },
              }))
              return (
                <div className="report-viz-panel">
                  <StatBreakdownViz
                    vizMode={reportVizMode}
                    items={vizItems}
                    canClick
                    onSelect={(action) => {
                      if (action?.person) {
                        setReportStatStack([{ module: 'lending', kind: 'person', person: action.person }])
                      }
                    }}
                  />
                </div>
              )
            }
            return (
              <div className="breakdown-list">
                {entries.map(([person, data]) => {
                  const pKey = personContactKey(person)
                  const contactInfo = personContactMap[pKey] || {}
                  const contactSummary = formatContactSummary(contactInfo)
                  const hasPhone = !!(contactInfo.mobileNo)
                  const hasEmail = !!(contactInfo.email)
                  const barPct = Math.max(2, (Math.abs(data.net) / maxAbs) * 100)
                  const isOpen = !!expandedGroups['p-' + person]
                  return (
                    <div key={person} className="breakdown-group">
                      <div className="breakdown-header" onClick={() => toggleGroup('p-' + person)} role="button" tabIndex={0} aria-expanded={isOpen} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleGroup('p-' + person) } }}>
                        <div className="breakdown-top-row">
                          <span className="group-name" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                            <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{person}</span>
                              {contactSummary && (
                                <span className="report-person-contact">{contactSummary}</span>
                              )}
                            </span>
                            {hasPhone && (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setShareModal({ open: true, channel: 'whatsapp', contact: contactInfo.mobileNo, person, personData: data }) }}
                                title={`WhatsApp ${person} (${contactInfo.mobileNo})`}
                                style={{ border: 'none', background: 'var(--fin-positive-bg)', color: 'var(--fin-positive)', borderRadius: '50%', width: 22, height: 22, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, flexShrink: 0 }}
                              >
                                <i className="fab fa-whatsapp" />
                              </button>
                            )}
                            {hasEmail && (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setShareModal({ open: true, channel: 'email', contact: contactInfo.email, person, personData: data }) }}
                                title={`Email ${person} (${contactInfo.email})`}
                                style={{ border: 'none', background: 'var(--bg-elevated)', color: 'var(--text-secondary)', borderRadius: '50%', width: 22, height: 22, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, flexShrink: 0 }}
                              >
                                <i className="fas fa-envelope" />
                              </button>
                            )}
                          </span>
                          <span className="breakdown-right">
                            <span className="group-total" style={{ color: data.net >= 0 ? 'var(--fin-positive)' : 'var(--fin-negative)' }}>
                              {data.net >= 0 ? '+' : ''}₹{data.net.toLocaleString('en-IN')}
                            </span>
                            <span className={`breakdown-chevron${isOpen ? ' is-open' : ''}`} aria-hidden="true">
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
                            </span>
                          </span>
                        </div>
                        <div className="breakdown-bar-track" aria-hidden="true">
                          <div className={`breakdown-bar-fill ${data.net >= 0 ? 'is-positive' : 'is-negative'}`} style={{ width: `${barPct}%` }} />
                        </div>
                      </div>
                      {isOpen && (
                        <div style={{ padding: '4px 12px 10px', background: 'var(--bg-subtle)' }}>
                          {data.items.map((l, i) => {
                            const norm = normalizeLendingType(l.type)
                            let displayType = l.type
                            if (norm === 'LEND') displayType = 'Loan Given'
                            if (norm === 'BORROW') displayType = 'Borrowed'
                            if (norm === 'THEY_RETURN') displayType = 'Received Return'
                            if (norm === 'I_RETURN') displayType = 'I Returned'
                            if (norm === 'FORGIVE') displayType = 'Forgiven'
                            return (
                              <div
                                key={i}
                                onClick={() => onSelectTxn?.(l)}
                                className="report-txn-row"
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  gap: 10,
                                  padding: '7px 6px',
                                  fontSize: 12,
                                  borderBottom: '1px solid var(--border-color)',
                                  cursor: 'pointer',
                                }}
                              >
                                <span style={{ color: 'var(--text-secondary)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{formatDate(l.date)} · {displayType} {l.remarks ? `(${l.remarks})` : ''}</span>
                                <span style={{ fontWeight: 650, fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>₹{l.amount.toLocaleString('en-IN')}</span>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
                {!entries.length && (
                  <div style={{ padding: 20, textAlign: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
                    No matching people.
                    {searchTerm.trim() && onClearSearch && (
                      <div><button type="button" className="active-search-clear-inline" onClick={onClearSearch}>Clear search</button></div>
                    )}
                  </div>
                )}
              </div>
            )
          })()}
        </div>
      ) : (
        <div style={{ marginTop: 14, width: '100%', boxSizing: 'border-box' }}>
          {/* BANK HISTORY VIEW */}
          {!filteredBankTxns.length ? (
            <div style={{ textAlign: 'center', padding: '36px 16px', background: 'var(--slate-50)', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)', color: 'var(--text-muted)' }}>
              <i className="fas fa-university" style={{ fontSize: 24, color: 'var(--accent-400)', marginBottom: 8 }} />
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>No bank transactions found</div>
              <div style={{ fontSize: 11, marginTop: 4 }}>
                {searchTerm.trim() ? `No bank entries match “${searchTerm.trim()}”.` : 'Upload CSV statements in Bank Sync to view records here.'}
              </div>
              {searchTerm.trim() && onClearSearch && (
                <button type="button" className="active-search-clear-inline" onClick={onClearSearch}>Clear search</button>
              )}
            </div>
          ) : (
            <>
              {(() => {
                const bankDetailViz = buildDynamicStatDetail('bank', 'net', filteredBankTxns, {
                  breakdownBy: bankReportBreakdownBy,
                  period: 'allTime',
                  bankFlow: 'all',
                  sortBy: 'newest',
                  limit: 25,
                })
                if (!bankDetailViz.breakdown?.length) return null
                return (
                  <div className="report-viz-panel" style={{ marginBottom: 10 }}>
                    <div className="sd-breakdown-bar" style={{ marginBottom: 6 }}>
                      <AppSelect
                        size="compact"
                        prefix="By"
                        ariaLabel="Bank report breakdown criteria"
                        value={bankReportBreakdownBy}
                        onChange={setBankReportBreakdownBy}
                        align="start"
                        minWidth={142}
                        options={DRAWER_BREAKDOWN_MODES.bank.map((bm) => ({ value: bm.id, label: bm.label }))}
                      />
                      <VizModeSwitch
                        value={reportVizMode}
                        onChange={setReportVizMode}
                        ariaLabel="Bank report chart style"
                      />
                    </div>
                    <StatBreakdownViz
                      vizMode={reportVizMode}
                      items={bankDetailViz.breakdown}
                      canClick
                      totalLabel={bankDetailViz.heroValue}
                      onSelect={(action) => {
                        if (!action || action.type !== 'toggleFilter') return
                        const { key, value } = action
                        const extraFilters = key === 'monthKey'
                          ? { period: 'month', monthKey: value }
                          : key === 'bankFlow'
                          ? { bankFlow: value }
                          : { [key]: [value] }
                        setReportStatStack([{ module: 'bank', kind: 'net', extraKey: `${key}:${value}`, extraFilters }])
                      }}
                    />
                  </div>
                )
              })()}
              <div className="ledger-card" style={{ borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)', padding: 12 }}>
              <div className="ledger-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontSize: 12, fontWeight: 650, color: 'var(--text-secondary)' }}>
                  Bank Records ({filteredBankTxns.length.toLocaleString('en-IN')})
                </span>
              </div>
              <div className="custom-scrollbar" style={{ overflowX: 'auto', width: '100%', WebkitOverflowScrolling: 'touch' }}>
                <table className="ledger-table" style={{ width: '100%', minWidth: 520, borderCollapse: 'collapse', fontSize: 11 }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid var(--border-color)', textAlign: 'left', color: 'var(--text-muted)' }}>
                      <th style={{ padding: '8px 6px', whiteSpace: 'nowrap' }}>Date</th>
                      <th style={{ padding: '8px 6px', whiteSpace: 'nowrap' }}>Bank</th>
                      <th style={{ padding: '8px 6px' }}>Description</th>
                      <th style={{ padding: '8px 6px', textAlign: 'right', whiteSpace: 'nowrap' }}>Debit</th>
                      <th style={{ padding: '8px 6px', textAlign: 'right', whiteSpace: 'nowrap' }}>Credit</th>
                      <th style={{ padding: '8px 6px', textAlign: 'right', whiteSpace: 'nowrap' }}>Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredBankTxns.slice(0, bankVisibleCount).map((b, idx) => (
                      <tr key={b.id || idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
                        <td style={{ padding: '8px 6px', whiteSpace: 'nowrap', color: 'var(--text-secondary)', fontSize: 11 }}>
                          {b.dateObj ? b.dateObj.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' }) : ''}
                        </td>
                        <td style={{ padding: '8px 6px', fontWeight: 700, color: 'var(--text-primary)', fontSize: 11, whiteSpace: 'nowrap' }}>{b.bank}</td>
                        <td style={{ padding: '8px 6px', color: 'var(--text-secondary)', fontSize: 11, minWidth: 160, wordBreak: 'break-word' }} title={b.description}>
                          {b.description}
                        </td>
                        <td style={{ padding: '8px 6px', textAlign: 'right', color: 'var(--fin-negative)', fontWeight: b.debit ? 650 : 400, whiteSpace: 'nowrap', fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
                          {b.debit ? `-₹${parseFloat(b.debit).toLocaleString('en-IN')}` : '—'}
                        </td>
                        <td style={{ padding: '8px 6px', textAlign: 'right', color: 'var(--fin-positive)', fontWeight: b.credit ? 650 : 400, whiteSpace: 'nowrap', fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
                          {b.credit ? `+₹${parseFloat(b.credit).toLocaleString('en-IN')}` : '—'}
                        </td>
                        <td style={{ padding: '8px 6px', textAlign: 'right', fontWeight: 650, color: 'var(--text-primary)', whiteSpace: 'nowrap', fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
                          {b.balance ? `₹${parseFloat(b.balance).toLocaleString('en-IN')}` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Progressive Batch Load Controls */}
              {bankVisibleCount < filteredBankTxns.length && (
                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <button
                    type="button"
                    onClick={() => setBankVisibleCount((prev) => prev + 50)}
                    style={{
                      flex: 1,
                      padding: '9px 14px',
                      borderRadius: 10,
                      border: '1px solid var(--border-color, #cbd5e1)',
                      background: 'var(--bg-subtle, #f8fafc)',
                      color: 'var(--accent-600)',
                      fontSize: 11.5,
                      fontWeight: 700,
                      cursor: 'pointer',
                      textAlign: 'center',
                    }}
                  >
                    ▼ Load More (+50) — Showing {Math.min(bankVisibleCount, filteredBankTxns.length).toLocaleString('en-IN')} of {filteredBankTxns.length.toLocaleString('en-IN')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBankVisibleCount(filteredBankTxns.length)}
                    style={{
                      padding: '9px 14px',
                      borderRadius: 10,
                      border: '1px solid var(--border-color, #cbd5e1)',
                      background: 'var(--bg-card, #fff)',
                      color: 'var(--text-secondary, #64748b)',
                      fontSize: 11.5,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    Show All ({filteredBankTxns.length.toLocaleString('en-IN')})
                  </button>
                </div>
              )}
            </div>
            </>
          )}
        </div>
      )}

      {/* Branded Print / Save-as-PDF Document Layout (mounted only while printing to keep typing & search fast) */}
      {isPrinting && (
      <div className="print-only print-doc">
        <div className="print-watermark" aria-hidden="true">
          <img src="/favicon.svg" alt="" className="print-watermark-logo" />
          <span className="print-watermark-label">WalletVibe</span>
        </div>

        <header className="print-header">
          <div className="print-header-brand">
            <WalletVibeLogo size={38} className="print-header-logo" />
            <div>
              <h1>WalletVibe</h1>
              <p>
                {reportType === 'expense'
                  ? 'Expenses Statement'
                  : reportType === 'lending'
                  ? 'Lend / Borrow Ledger'
                  : 'Bank Transactions Statement'}
              </p>
            </div>
          </div>
          <div className="print-header-meta">
            <strong>Generated: {new Date().toLocaleDateString('en-IN', { dateStyle: 'long' })}</strong>
            <span>Personal Financial Statement · Confidential</span>
          </div>
        </header>

        {/* Parameters Summary */}
        <section className="print-params">
          <h4>Report Parameters</h4>
          <div className="print-params-grid">
            <div><strong>Period:</strong> {isAllTime ? 'All Time' : `${formatDate(startDate)} to ${formatDate(endDate)}`}</div>
            {reportType === 'expense' ? (
              <>
                <div><strong>Categories:</strong> {selectedCats.length ? selectedCats.join(', ') : 'All'}</div>
                <div><strong>For Whom:</strong> {selectedWhom.length ? selectedWhom.join(', ') : 'All'}</div>
              </>
            ) : reportType === 'lending' ? (
              <>
                <div><strong>Types:</strong> {selectedTypes.length ? selectedTypes.join(', ') : 'All'}</div>
                <div><strong>Persons:</strong> {selectedPersons.length ? selectedPersons.join(', ') : 'All'}</div>
              </>
            ) : (
              <>
                <div><strong>Banks:</strong> {selectedBanks.length ? selectedBanks.join(', ') : 'All Banks'}</div>
                <div><strong>Entry Type:</strong> {selectedBankTypes.length ? selectedBankTypes.join(', ') : 'Debit & Credit'}</div>
              </>
            )}
          </div>
        </section>

        {/* Summary Stat Cards */}
        {pdfSettings.showStats && (
          <section className="print-kpi-grid">
            {reportType === 'expense' ? (
              <>
                <div className="print-kpi is-negative">
                  <span className="print-kpi-label">Total Spent</span>
                  <strong className="print-kpi-value">₹{expenseReport.total.toLocaleString('en-IN')}</strong>
                </div>
                <div className="print-kpi">
                  <span className="print-kpi-label">Transactions</span>
                  <strong className="print-kpi-value">{expenseReport.items.length.toLocaleString('en-IN')}</strong>
                </div>
                <div className="print-kpi">
                  <span className="print-kpi-label">Average Entry</span>
                  <strong className="print-kpi-value">₹{Math.round(expenseReport.items.length ? expenseReport.total / expenseReport.items.length : 0).toLocaleString('en-IN')}</strong>
                </div>
              </>
            ) : reportType === 'lending' ? (
              <>
                <div className="print-kpi is-positive">
                  <span className="print-kpi-label">Net Receivable</span>
                  <strong className="print-kpi-value">₹{lendingReport.receivable.toLocaleString('en-IN')}</strong>
                </div>
                <div className="print-kpi is-negative">
                  <span className="print-kpi-label">Net Payable</span>
                  <strong className="print-kpi-value">₹{lendingReport.payable.toLocaleString('en-IN')}</strong>
                </div>
                <div className="print-kpi">
                  <span className="print-kpi-label">Total Entries</span>
                  <strong className="print-kpi-value">{lendingReport.items.length.toLocaleString('en-IN')}</strong>
                </div>
              </>
            ) : (
              <>
                <div className="print-kpi is-negative">
                  <span className="print-kpi-label">Total Debits</span>
                  <strong className="print-kpi-value">₹{bankStats.debit.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>
                </div>
                <div className="print-kpi is-positive">
                  <span className="print-kpi-label">Total Credits</span>
                  <strong className="print-kpi-value">₹{bankStats.credit.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>
                </div>
                <div className={`print-kpi ${bankStats.net >= 0 ? 'is-positive' : 'is-negative'}`}>
                  <span className="print-kpi-label">Net Flow</span>
                  <strong className="print-kpi-value">{bankStats.net >= 0 ? '+' : '-'}₹{Math.abs(bankStats.net).toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>
                </div>
              </>
            )}
          </section>
        )}

        {/* Summary Breakdown */}
        {pdfSettings.showBreakdown && (
          <section className="print-section">
            <h2 className="print-section-header">Summary Breakdown</h2>
            {reportType === 'expense' ? (
              <div className="print-breakdown-grid">
                <div>
                  <h3>By Category</h3>
                  <table className="print-table print-table-compact">
                    <thead>
                      <tr>
                        <th>Category</th>
                        <th className="is-right">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(expenseReport.byCat).sort((a, b) => b[1] - a[1]).map(([cat, total]) => (
                        <tr key={cat}>
                          <td>{cat}</td>
                          <td className="is-right is-strong">₹{total.toLocaleString('en-IN')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div>
                  <h3>By For Whom</h3>
                  <table className="print-table print-table-compact">
                    <thead>
                      <tr>
                        <th>For Whom</th>
                        <th className="is-right">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(expenseReport.byWhom).sort((a, b) => b[1] - a[1]).map(([whom, total]) => (
                        <tr key={whom}>
                          <td>{whom}</td>
                          <td className="is-right is-strong">₹{total.toLocaleString('en-IN')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : reportType === 'lending' ? (
              <table className="print-table print-table-compact">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th>Status</th>
                    <th className="is-right">Net Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(lendingReport.byPerson).sort((a, b) => Math.abs(b[1].net) - Math.abs(a[1].net)).map(([person, data]) => (
                    <tr key={person}>
                      <td className="is-strong">{person}</td>
                      <td>{data.net >= 0 ? 'Receivable' : 'Payable'}</td>
                      <td className={`is-right is-strong ${data.net >= 0 ? 'is-positive' : 'is-negative'}`}>
                        {data.net >= 0 ? '+' : '-'}₹{Math.abs(data.net).toLocaleString('en-IN')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="print-table print-table-compact">
                <thead>
                  <tr>
                    <th>Bank Account</th>
                    <th className="is-center">Entries</th>
                    <th className="is-right">Total Debits</th>
                    <th className="is-right">Total Credits</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(filteredBankTxns.reduce((acc, item) => {
                    const bank = item.bank || 'Bank'
                    if (!acc[bank]) acc[bank] = { debit: 0, credit: 0, count: 0 }
                    acc[bank].debit += Math.max(0, safeAmount(item.debit))
                    acc[bank].credit += Math.max(0, safeAmount(item.credit))
                    acc[bank].count += 1
                    return acc
                  }, {})).sort((a, b) => (b[1].debit + b[1].credit) - (a[1].debit + a[1].credit)).map(([bank, stats]) => (
                    <tr key={bank}>
                      <td className="is-strong">{bank}</td>
                      <td className="is-center">{stats.count}</td>
                      <td className="is-right is-strong is-negative">₹{stats.debit.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</td>
                      <td className="is-right is-strong is-positive">₹{stats.credit.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        )}

        {/* Detailed Transaction Ledger */}
        {pdfSettings.showLedger && (
          <section className="print-section">
            <h2 className="print-section-header">
              Transaction Ledger ({(reportType === 'expense' ? expenseReport.items : reportType === 'lending' ? lendingReport.items : filteredBankTxns).length})
            </h2>
            <table className="print-table">
              <thead>
                <tr>
                  <th className="is-center">#</th>
                  {pdfColumns.date && <th>Date</th>}
                  {pdfColumns.catPerson && <th>{reportType === 'expense' ? 'Category' : reportType === 'lending' ? 'Person' : 'Bank'}</th>}
                  {pdfColumns.whomType && <th>{reportType === 'expense' ? 'For Whom' : reportType === 'lending' ? 'Type' : 'Description'}</th>}
                  {pdfColumns.paymentBank && <th>{reportType === 'expense' ? 'Payment' : reportType === 'lending' ? 'Mode' : 'Type'}</th>}
                  {pdfColumns.contact && <th>Contact</th>}
                  {pdfColumns.remarks && <th>Remarks / Details</th>}
                  {pdfColumns.amount && <th className="is-right">Amount</th>}
                </tr>
              </thead>
              <tbody>
                {[...(reportType === 'expense' ? expenseReport.items : reportType === 'lending' ? lendingReport.items : filteredBankTxns)]
                  .sort((a, b) => new Date(b.dateObj || b.date || 0) - new Date(a.dateObj || a.date || 0))
                  .map((item, idx) => {
                    const isLend = reportType === 'lending'
                    const isBank = reportType === 'bank'
                    const isDebit = isBank && safeAmount(item.debit) > 0
                    const amtVal = isBank ? (isDebit ? safeAmount(item.debit) : safeAmount(item.credit)) : (Number(item.amount) || 0)
                    const formattedAmt = amtVal.toLocaleString('en-IN', { maximumFractionDigits: 2 })
                    let typeText = item.type || 'Entry'
                    let amtClass = 'is-negative'
                    let sign = '-'

                    if (isLend) {
                      const norm = normalizeLendingType(item.type)
                      if (norm === 'LEND') { typeText = 'Loan Given'; amtClass = 'is-negative'; sign = '-' }
                      else if (norm === 'BORROW') { typeText = 'Borrowed'; amtClass = 'is-positive'; sign = '+' }
                      else if (norm === 'THEY_RETURN') { typeText = 'Received Return'; amtClass = 'is-positive'; sign = '+' }
                      else if (norm === 'I_RETURN') { typeText = 'Paid Return'; amtClass = 'is-negative'; sign = '-' }
                      else if (norm === 'FORGIVE') { typeText = 'Forgiven'; amtClass = 'is-amber'; sign = '' }
                    } else if (isBank) {
                      amtClass = isDebit ? 'is-negative' : 'is-positive'
                      sign = isDebit ? '-' : '+'
                    }

                    const rawDate = item.dateObj || item.date
                    const parsedDate = rawDate ? new Date(rawDate) : null
                    const dateDisplay = parsedDate && !Number.isNaN(parsedDate.getTime())
                      ? parsedDate.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
                      : String(rawDate || '—').slice(0, 10)

                    return (
                      <tr key={item.id || idx}>
                        <td className="is-center is-muted">{idx + 1}</td>
                        {pdfColumns.date && <td className="is-nowrap">{dateDisplay}</td>}
                        {pdfColumns.catPerson && <td>{isBank ? (item.bank || 'Bank') : isLend ? (item.person || '—') : (item.category || 'Uncategorized')}</td>}
                        {pdfColumns.whomType && <td>{isBank ? (item.description || '—') : isLend ? typeText : formatCsvRecipients(item.forWhom)}</td>}
                        {pdfColumns.paymentBank && <td>{isBank ? (isDebit ? 'Debit' : 'Credit') : (item.paymentMode || '—')}</td>}
                        {pdfColumns.contact && <td>{[item.mobileNo || item.phone, item.email].filter(Boolean).join(' | ') || '—'}</td>}
                        {pdfColumns.remarks && <td>{[item.details, item.remarks].filter(Boolean).join(' — ') || '—'}</td>}
                        {pdfColumns.amount && (
                          <td className={`is-right is-strong is-nowrap ${amtClass}`}>
                            {sign}₹{formattedAmt}
                          </td>
                        )}
                      </tr>
                    )
                  })}
              </tbody>
            </table>
          </section>
        )}

        <footer className="print-footer">
          <div className="print-footer-brand">
            <WalletVibeLogo size={16} />
            <span>WalletVibe Personal Finance · https://walletvibe.netlify.app</span>
          </div>
          <span>Confidential Statement</span>
        </footer>
      </div>
      )}

      {/* Share Format Selection Modal */}
      {shareModal.open && <Suspense fallback={null}><ShareFormatModal
        isOpen={shareModal.open}
        onClose={() => setShareModal({ ...shareModal, open: false })}
        channel={shareModal.channel}
        targetContact={shareModal.contact}
        person={shareModal.person}
        personData={shareModal.personData}
        normalizeFn={normalizeLendingType}
      /></Suspense>}
    </div>
  )
}

export default memo(ReportsView)

function MultiSelect({ label, options, selected, onChange, open, setOpen }) {
  const containerRef = useRef(null)
  const [search, setSearch] = useState('')
  const [multiMode, setMultiMode] = useState(selected.length > 1)
  useEffect(() => { if (!open) setSearch('') }, [open])
  const plural = label === 'Category' ? 'Categories' : label === 'For Whom' ? 'For Whom' : `${label}s`
  const filtered = options.filter(option => option.toLowerCase().includes(search.trim().toLowerCase()))
  const choose = option => {
    onChange(multiMode ? selected.includes(option) ? selected.filter(item => item !== option) : [...selected, option] : [option])
    if (!multiMode) setOpen(false)
  }
  return <div className="multi-select" ref={containerRef}>
    <div className="multi-select-label">{label}</div>
    <button type="button" className="multi-select-trigger dropdown-toggle" aria-label={open ? `Close ${label} filter` : `${label} filter`} aria-expanded={open} aria-haspopup="listbox" onClick={() => setOpen(!open)}>
      <span className={selected.length ? undefined : 'filter-placeholder'}>{selected.length ? selected.length === 1 ? selected[0] : `${selected.length} selected` : `All ${plural}`}</span>
      <DropdownToggleIcon open={open} />
    </button>
    <FloatingPanel open={open} anchorRef={containerRef} onDismiss={() => setOpen(false)} className="combobox-panel report-filter-panel">
      <div className="combobox-toolbar entry-options-toolbar"><button type="button" aria-pressed={multiMode} onClick={() => setMultiMode(!multiMode)}>{multiMode ? 'Single select' : 'Select multiple'}</button></div>
      <input className="report-filter-search" aria-label={`Search ${plural}`} placeholder="Search options" value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && filtered.length === 1) { event.preventDefault(); choose(filtered[0]) } }} />
      <div className="combobox-options" role="listbox" aria-label={`${label} options`} aria-multiselectable={multiMode || undefined}>
        {!search && <button type="button" role="option" aria-selected={!selected.length} className="combobox-option" onClick={() => { onChange([]); setOpen(false) }}>All {plural}</button>}
        {filtered.map(option => <button type="button" role="option" aria-selected={selected.includes(option)} className="combobox-option" key={option} onClick={() => choose(option)}><span>{option}</span>{selected.includes(option) && <span aria-hidden="true">✓</span>}</button>)}
        {!filtered.length && <p className="combobox-empty">No matching options.</p>}
      </div>
    </FloatingPanel>
  </div>
}
