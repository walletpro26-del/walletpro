import DropdownToggleIcon from './DropdownToggleIcon.jsx'
import FloatingPanel from './FloatingPanel.jsx'
import { lazy, Suspense, useState, useEffect, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { db, auth } from '../firebase'
import { normalizeLendingType } from '../api/lending'
import { loadSnapshot, saveSnapshot } from '../api/localCache'
import { parseSafeDate, fetchBankTransactionsFromFirestore } from '../api/bankTransactions'
import { openWhatsApp, openEmail, getPersonContactMap, openWhatsAppPerson, openEmailPerson } from '../utils/commUtils'
import { normalizePersonName } from '../api/entityNormalizer'
import { splitExpenseRecipients } from '../utils/personContacts'
import './record-views.css'
import { showAlert } from './CustomDialogModal'
import useToolDialog from './useToolDialog'
import StatDetailDrawer from './StatDetailDrawer'
import {
  buildExpenseStatDetail,
  buildLendingStatDetail,
  buildBankStatDetail,
  safeAmount,
} from '../utils/overviewStats'

const reportModules = { expense: 'Expenses', lending: 'Lending', bank: 'Bank' }
const ShareFormatModal = lazy(() => import('./ShareFormatModal'))
const expenseRecipients = value => [...new Set(splitExpenseRecipients(value).map(normalizePersonName))]
const expenseRecipientGroup = value => expenseRecipients(value).sort((a, b) => a.localeCompare(b)).join(', ')

export default function ReportsView({ allExpenses = [], allLending = [], bankRecords: parentBankRecords = [], onSelectTxn, uid, isAdmin = false }) {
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
  const [expenseSearchTerm, setExpenseSearchTerm] = useState('')
  const [bankVisibleCount, setBankVisibleCount] = useState(40)
  const [reportStatStack, setReportStatStack] = useState([])

  useEffect(() => {
    setBankVisibleCount(40)
  }, [reportType, startDate, endDate, isAllTime])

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
  const [personSearch, setPersonSearch] = useState('')
  const [shareModal, setShareModal] = useState({ open: false, channel: 'whatsapp', contact: '', person: '', personData: null })

  // Build contact map from ALL lending transactions (most recent phone/email per person)
  const personContactMap = useMemo(() => getPersonContactMap(allLending), [allLending])

  function exportToExcelCSV(scope = 'full') {
    let csvContent = '\uFEFF' // UTF-8 BOM for Microsoft Excel compatibility
    let fileName = ''

    function escapeCSV(val) {
      if (val === null || val === undefined) return '""'
      const str = String(val).replace(/"/g, '""')
      return `"${str}"`
    }

    if (scope === 'full') {
      fileName = `WalletVibe_Full_Database_${toYYYYMMDD(new Date())}.csv`
      
      csvContent += '=== WALLETVIBE FULL DATABASE EXPORT ===\n'
      csvContent += `Generated Date,${toYYYYMMDD(new Date())}\n\n`

      // 1. EXPENSES SECTION
      csvContent += '--- SECTION 1: ALL EXPENSES ---\n'
      csvContent += 'ID,Date,For Whom,Category,Details,Amount (INR),Payment Mode,Remarks,Attachment\n'
      ;(allExpenses || []).forEach(e => {
        const dStr = e.dateObj ? toYYYYMMDD(e.dateObj) : (e.date ? e.date.slice(0, 10) : '')
        csvContent += [
          escapeCSV(e.id),
          escapeCSV(dStr),
          escapeCSV(e.forWhom || 'Self'),
          escapeCSV(e.category || ''),
          escapeCSV(e.details || ''),
          escapeCSV(e.amount || 0),
          escapeCSV(e.paymentMode || 'Cash'),
          escapeCSV(e.remarks || ''),
          escapeCSV(e.hasAttachment ? 'Yes' : 'No')
        ].join(',') + '\n'
      })

      // 2. LENDING & BORROWING SECTION
      csvContent += '\n--- SECTION 2: LENDING & BORROWING ---\n'
      csvContent += 'ID,Date,Type/Label,Person,Amount (INR),Remarks,Attachment\n'
      ;(allLending || []).forEach(l => {
        const dStr = l.dateObj ? toYYYYMMDD(l.dateObj) : (l.date ? l.date.slice(0, 10) : '')
        csvContent += [
          escapeCSV(l.id),
          escapeCSV(dStr),
          escapeCSV(l.label || l.type || ''),
          escapeCSV(l.person || ''),
          escapeCSV(l.amount || 0),
          escapeCSV(l.remarks || ''),
          escapeCSV(l.hasAttachment ? 'Yes' : 'No')
        ].join(',') + '\n'
      })

      // 3. BANK TRANSACTIONS SECTION
      csvContent += '\n--- SECTION 3: BANK TRANSACTIONS ---\n'
      csvContent += 'ID,Date,Bank,Description,Debit (INR),Credit (INR),Balance (INR)\n'
      ;(bankRecords || []).forEach(b => {
        const dStr = b.dateObj ? toYYYYMMDD(b.dateObj) : (b.date ? String(b.date).slice(0, 10) : '')
        csvContent += [
          escapeCSV(b.id),
          escapeCSV(dStr),
          escapeCSV(b.bank || ''),
          escapeCSV(b.description || ''),
          escapeCSV(b.debit || 0),
          escapeCSV(b.credit || 0),
          escapeCSV(b.balance || 0)
        ].join(',') + '\n'
      })

    } else if (scope === 'expense') {
      fileName = `WalletVibe_Expenses_Full_${toYYYYMMDD(new Date())}.csv`
      csvContent += '=== WALLETVIBE ALL EXPENSES EXPORT ===\n'
      csvContent += `Generated Date,${toYYYYMMDD(new Date())}\n\n`
      csvContent += 'Date,For Whom,Category,Details,Amount (INR),Payment Mode,Remarks\n'
      ;(allExpenses || []).forEach(e => {
        const dStr = e.dateObj ? toYYYYMMDD(e.dateObj) : (e.date ? e.date.slice(0, 10) : '')
        csvContent += [
          escapeCSV(dStr),
          escapeCSV(e.forWhom || 'Self'),
          escapeCSV(e.category || ''),
          escapeCSV(e.details || ''),
          escapeCSV(e.amount || 0),
          escapeCSV(e.paymentMode || 'Cash'),
          escapeCSV(e.remarks || '')
        ].join(',') + '\n'
      })
    } else if (scope === 'lending') {
      fileName = `WalletVibe_Lending_Full_${toYYYYMMDD(new Date())}.csv`
      csvContent += '=== WALLETVIBE ALL LENDING & BORROWING EXPORT ===\n'
      csvContent += `Generated Date,${toYYYYMMDD(new Date())}\n\n`
      csvContent += 'Date,Type,Person,Amount (INR),Remarks\n'
      ;(allLending || []).forEach(l => {
        const dStr = l.dateObj ? toYYYYMMDD(l.dateObj) : (l.date ? l.date.slice(0, 10) : '')
        csvContent += [
          escapeCSV(dStr),
          escapeCSV(l.label || l.type || ''),
          escapeCSV(l.person || ''),
          escapeCSV(l.amount || 0),
          escapeCSV(l.remarks || '')
        ].join(',') + '\n'
      })
    } else if (scope === 'bank') {
      fileName = `WalletVibe_BankTransactions_Full_${toYYYYMMDD(new Date())}.csv`
      csvContent += '=== WALLETVIBE ALL BANK TRANSACTIONS EXPORT ===\n'
      csvContent += `Generated Date,${toYYYYMMDD(new Date())}\n\n`
      csvContent += 'Date,Bank,Description,Debit (INR),Credit (INR),Balance (INR)\n'
      ;(bankRecords || []).forEach(b => {
        const dStr = b.dateObj ? toYYYYMMDD(b.dateObj) : (b.date ? String(b.date).slice(0, 10) : '')
        csvContent += [
          escapeCSV(dStr),
          escapeCSV(b.bank || ''),
          escapeCSV(b.description || ''),
          escapeCSV(b.debit || 0),
          escapeCSV(b.credit || 0),
          escapeCSV(b.balance || 0)
        ].join(',') + '\n'
      })
    } else {
      // Current Range Export
      const rangeLabel = activeRange === 'allTime' ? 'AllTime' : (startDate && endDate ? `${startDate}_to_${endDate}` : activeRange)
      fileName = `WalletVibe_${reportType === 'expense' ? 'Expenses' : reportType === 'lending' ? 'Lending' : 'BankHistory'}_${rangeLabel}.csv`

      if (reportType === 'expense') {
        csvContent += `=== WALLETVIBE EXPENSES EXPORT (${rangeLabel}) ===\n`
        csvContent += `Generated Date,${toYYYYMMDD(new Date())}\n\n`
        csvContent += 'Date,For Whom,Category,Details,Amount (INR),Payment Mode,Remarks\n'
        ;(filteredExpenses || []).forEach(e => {
          const dStr = e.dateObj ? toYYYYMMDD(e.dateObj) : (e.date ? e.date.slice(0, 10) : '')
          csvContent += [
            escapeCSV(dStr),
            escapeCSV(e.forWhom || 'Self'),
            escapeCSV(e.category || ''),
            escapeCSV(e.details || ''),
            escapeCSV(e.amount || 0),
            escapeCSV(e.paymentMode || 'Cash'),
            escapeCSV(e.remarks || '')
          ].join(',') + '\n'
        })
      } else if (reportType === 'lending') {
        csvContent += `=== WALLETVIBE LENDING EXPORT (${rangeLabel}) ===\n`
        csvContent += `Generated Date,${toYYYYMMDD(new Date())}\n\n`
        csvContent += 'Date,Type,Person,Amount (INR),Remarks\n'
        ;(filteredLending || []).forEach(l => {
          const dStr = l.dateObj ? toYYYYMMDD(l.dateObj) : (l.date ? l.date.slice(0, 10) : '')
          csvContent += [
            escapeCSV(dStr),
            escapeCSV(l.label || l.type || ''),
            escapeCSV(l.person || ''),
            escapeCSV(l.amount || 0),
            escapeCSV(l.remarks || '')
          ].join(',') + '\n'
        })
      } else {
        csvContent += `=== WALLETVIBE BANK TRANSACTIONS EXPORT (${rangeLabel}) ===\n`
        csvContent += `Generated Date,${toYYYYMMDD(new Date())}\n\n`
        csvContent += 'Date,Bank,Description,Debit (INR),Credit (INR),Balance (INR)\n'
        ;(filteredBankTxns || []).forEach(b => {
          const dStr = b.dateObj ? toYYYYMMDD(b.dateObj) : (b.date ? String(b.date).slice(0, 10) : '')
          csvContent += [
            escapeCSV(dStr),
            escapeCSV(b.bank || ''),
            escapeCSV(b.description || ''),
            escapeCSV(b.debit || 0),
            escapeCSV(b.credit || 0),
            escapeCSV(b.balance || 0)
          ].join(',') + '\n'
        })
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
      const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
      const doc = new jsPDF()

      const activeModule = (targetModule === 'expense' || targetModule === 'lending' || targetModule === 'bank') ? targetModule : reportType
      const isFullDoc = targetModule === 'full'

      // Set document properties
      doc.setProperties({
        title: `WalletVibe Report — ${isFullDoc ? 'Full Database' : activeModule === 'expense' ? 'Expenses' : activeModule === 'lending' ? 'Lend / Borrow' : 'Bank Transactions'}`,
        author: 'WalletVibe App',
      })

      // Header branding
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(22)
      doc.setTextColor(30, 58, 138) // dark blue #1e3a8a
      doc.text('WalletVibe Report', 14, 20)

      doc.setFont('helvetica', 'normal')
      doc.setFontSize(10)
      doc.setTextColor(100, 116, 139) // Slate-500 #64748b
      doc.text(isFullDoc ? 'Full Database Financial Report' : 'Personal Financial Statement', 14, 25)

      // Right-aligned header metadata
      doc.setFontSize(9)
      doc.setTextColor(71, 85, 105) // Slate-600 #475569
      const generatedText = `Generated: ${new Date().toLocaleDateString('en-IN', { dateStyle: 'long' })}`
      const typeText = `Type: ${isFullDoc ? 'Full Database (All Modules)' : activeModule === 'expense' ? 'Expenses Statement' : activeModule === 'lending' ? 'Lend / Borrow Ledger' : 'Bank Statement'}`
      doc.text(generatedText, 196, 20, { align: 'right' })
      doc.text(typeText, 196, 25, { align: 'right' })

      // Divider line
      doc.setDrawColor(51, 65, 85) // Slate-700 #334155
      doc.setLineWidth(0.5)
      doc.line(14, 28, 196, 28)

      let currentY = 36

      if (isFullDoc) {
        // FULL DATABASE PDF REPORT: Render all 3 sections
        doc.setFillColor(248, 250, 252)
        doc.setDrawColor(226, 232, 240)
        doc.roundedRect(14, currentY, 182, 16, 2, 2, 'FD')
        doc.setFont('helvetica', 'bold')
        doc.setFontSize(9)
        doc.setTextColor(51, 65, 85)
        doc.text('FULL DATABASE SUMMARY', 18, currentY + 6)
        doc.setFont('helvetica', 'normal')
        doc.setFontSize(8.5)
        doc.setTextColor(100, 116, 139)
        doc.text(`Total Records: ${allExpenses.length} Expenses | ${allLending.length} Lending Entries | ${bankRecords.length} Bank Transactions`, 18, currentY + 12)
        currentY += 22

        // ── SECTION 1: EXPENSES ──
        doc.setFont('helvetica', 'bold')
        doc.setFontSize(11)
        doc.setTextColor(32, 43, 39)
        doc.text('1. All Expenses Statement', 14, currentY + 4)
        currentY += 8

        const expRows = (allExpenses || []).map((item) => {
          const d = new Date(item.date || item.dateObj)
          const dateStr = !isNaN(d.getTime()) ? `${String(d.getDate()).padStart(2, '0')}-${d.toLocaleString('en', { month: 'short' })}-${String(d.getFullYear()).slice(-2)}` : String(item.date || '').slice(0, 10)
          return {
            date: dateStr,
            catPerson: item.category || 'Uncategorized',
            whomType: item.forWhom || 'Self',
            paymentBank: item.paymentMode || 'Cash',
            remarks: [item.details, item.remarks].filter(Boolean).join(' — ') || '—',
            amount: `-Rs.${(item.amount || 0).toLocaleString('en-IN')}`
          }
        })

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
          headStyles: { fillColor: [32, 43, 39], fontSize: 7.5 },
          bodyStyles: { fontSize: 7, cellPadding: 1.5, overflow: 'linebreak' },
          columnStyles: { amount: { halign: 'right', fontStyle: 'bold', textColor: [239, 68, 68] } },
          margin: { left: 14, right: 14 },
          tableWidth: 182,
        })

        currentY = (doc.lastAutoTable.finalY || currentY) + 12

        // ── SECTION 2: LENDING & BORROWING ──
        if (currentY > 240) { doc.addPage(); currentY = 20 }
        doc.setFont('helvetica', 'bold')
        doc.setFontSize(11)
        doc.setTextColor(5, 150, 105)
        doc.text('2. Lend & Borrow Ledger', 14, currentY + 4)
        currentY += 8

        const lendRows = (allLending || []).map((item) => {
          const d = new Date(item.date || item.dateObj)
          const dateStr = !isNaN(d.getTime()) ? `${String(d.getDate()).padStart(2, '0')}-${d.toLocaleString('en', { month: 'short' })}-${String(d.getFullYear()).slice(-2)}` : String(item.date || '').slice(0, 10)
          const norm = normalizeLendingType(item.type)
          const amt = (item.amount || 0).toLocaleString('en-IN')
          let typeText = item.type
          let amtStr = `Rs.${amt}`
          if (norm === 'LEND') { typeText = 'Loan Given'; amtStr = `-Rs.${amt}` }
          else if (norm === 'BORROW') { typeText = 'Borrowed'; amtStr = `+Rs.${amt}` }
          else if (norm === 'THEY_RETURN') { typeText = 'Received Return'; amtStr = `+Rs.${amt}` }
          else if (norm === 'I_RETURN') { typeText = 'I Returned'; amtStr = `-Rs.${amt}` }
          else if (norm === 'FORGIVE') { typeText = 'Forgiven'; amtStr = `-Rs.${amt}` }

          return {
            date: dateStr,
            catPerson: item.person || '—',
            whomType: typeText,
            remarks: item.remarks || '—',
            amount: amtStr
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
          headStyles: { fillColor: [5, 150, 105], fontSize: 7.5 },
          bodyStyles: { fontSize: 7, cellPadding: 1.5, overflow: 'linebreak' },
          columnStyles: { amount: { halign: 'right', fontStyle: 'bold' } },
          margin: { left: 14, right: 14 },
          tableWidth: 182,
          didParseCell: function(data) {
            if (data.column.dataKey === 'amount' && data.section === 'body') {
              const isPositive = data.cell.raw.startsWith('+');
              data.cell.styles.textColor = isPositive ? [5, 150, 105] : [239, 68, 68];
            }
          }
        })

        currentY = (doc.lastAutoTable.finalY || currentY) + 12

        // ── SECTION 3: BANK TRANSACTIONS ──
        if (currentY > 240) { doc.addPage(); currentY = 20 }
        doc.setFont('helvetica', 'bold')
        doc.setFontSize(11)
        doc.setTextColor(2, 132, 199)
        doc.text('3. Bank Transactions History', 14, currentY + 4)
        currentY += 8

        const bankPdfRows = (bankRecords || []).map((item, idx) => {
          const d = new Date(item.date || item.dateObj)
          const dateStr = !isNaN(d.getTime()) ? `${String(d.getDate()).padStart(2, '0')}-${d.toLocaleString('en', { month: 'short' })}-${String(d.getFullYear()).slice(-2)}` : String(item.date || '').slice(0, 10)
          const amtVal = item.debit ? parseFloat(item.debit) : parseFloat(item.credit || 0)
          const amtStr = item.debit ? `-Rs.${amtVal.toLocaleString('en-IN')}` : `+Rs.${amtVal.toLocaleString('en-IN')}`
          return {
            sNo: idx + 1,
            date: dateStr,
            catPerson: item.bank || 'Bank',
            whomType: item.description || '—',
            paymentBank: item.debit ? 'Debit' : 'Credit',
            amount: amtStr,
            balance: item.balance ? `Rs.${parseFloat(item.balance).toLocaleString('en-IN')}` : '—'
          }
        })

        autoTable(doc, {
          startY: currentY,
          columns: [
            { header: 'Sl. No.', dataKey: 'sNo' },
            { header: 'Date', dataKey: 'date' },
            { header: 'Bank', dataKey: 'catPerson' },
            { header: 'Description', dataKey: 'whomType' },
            { header: 'Type', dataKey: 'paymentBank' },
            { header: 'Amount', dataKey: 'amount' },
            { header: 'Ending Balance', dataKey: 'balance' },
          ],
          body: bankPdfRows,
          theme: 'striped',
          headStyles: { fillColor: [2, 132, 199], fontSize: 7.5 },
          bodyStyles: { fontSize: 7, cellPadding: 1.5, overflow: 'linebreak' },
          columnStyles: { amount: { halign: 'right', fontStyle: 'bold' }, balance: { halign: 'right' } },
          margin: { left: 14, right: 14 },
          tableWidth: 182,
          didParseCell: function(data) {
            if (data.column.dataKey === 'amount' && data.section === 'body') {
              const isPositive = data.cell.raw.startsWith('+');
              data.cell.styles.textColor = isPositive ? [5, 150, 105] : [239, 68, 68];
            }
          }
        })

      } else {
        // Report Parameters Card for single module
        doc.setFillColor(248, 250, 252)
        doc.setDrawColor(226, 232, 240)
        doc.roundedRect(14, currentY, 182, 22, 2, 2, 'FD')

        doc.setFont('helvetica', 'bold')
        doc.setFontSize(9)
        doc.setTextColor(51, 65, 85)
        doc.text('REPORT PARAMETERS', 18, currentY + 6)

        doc.setFont('helvetica', 'normal')
        doc.setFontSize(9)
        doc.setTextColor(71, 85, 105)
        const periodLabel = `Period: ${isAllTime || targetModule !== 'range' ? 'All Time' : `${formatDate(startDate)} to ${formatDate(endDate)}`}`
        doc.text(periodLabel, 18, currentY + 12)

        let filterLabel = ''
        if (activeModule === 'expense') {
          const catStr = selectedCats.length ? selectedCats.join(', ') : 'All'
          const whomStr = selectedWhom.length ? selectedWhom.join(', ') : 'All'
          filterLabel = `Categories: ${catStr.length > 30 ? catStr.slice(0, 30) + '...' : catStr}  |  For Whom: ${whomStr}`
        } else if (activeModule === 'lending') {
          const typeStr = selectedTypes.length ? selectedTypes.join(', ') : 'All'
          const personStr = selectedPersons.length ? selectedPersons.join(', ') : 'All'
          filterLabel = `Types: ${typeStr}  |  Persons: ${personStr.length > 35 ? personStr.slice(0, 35) + '...' : personStr}`
        } else {
          filterLabel = `Bank History: All Accounts & Statements (${bankRecords.length} transactions)`
        }
        doc.text(filterLabel, 18, currentY + 17)

        currentY += 28

        // Detailed Transaction Ledger
        doc.setFont('helvetica', 'bold')
        doc.setFontSize(11)
        doc.setTextColor(15, 23, 42)
        doc.text(`Detailed ${activeModule === 'expense' ? 'Expenses' : activeModule === 'lending' ? 'Lend & Borrow' : 'Bank Transactions'} Statement`, 14, currentY + 4)
        currentY += 8

        const columns = [
          { header: 'Sl. No.', dataKey: 'sNo' }
        ]
        if (pdfColumns.date) columns.push({ header: 'Date', dataKey: 'date' })
        if (pdfColumns.catPerson) columns.push({ header: activeModule === 'expense' ? 'Category' : activeModule === 'lending' ? 'Person' : 'Bank', dataKey: 'catPerson' })
        if (pdfColumns.whomType) columns.push({ header: activeModule === 'expense' ? 'For Whom' : activeModule === 'lending' ? 'Type' : 'Description', dataKey: 'whomType' })
        if (pdfColumns.paymentBank) columns.push({ header: activeModule === 'expense' ? 'Payment' : activeModule === 'lending' ? 'Mode' : 'Type', dataKey: 'paymentBank' })
        if (pdfColumns.contact) columns.push({ header: 'Contact', dataKey: 'contact' })
        if (pdfColumns.remarks) columns.push({ header: 'Remarks / Details', dataKey: 'remarks' })
        if (pdfColumns.amount) columns.push({ header: 'Amount', dataKey: 'amount' })

        let rawItems = []
        if (targetModule === 'expense') rawItems = allExpenses
        else if (targetModule === 'lending') rawItems = allLending
        else if (targetModule === 'bank') rawItems = bankRecords
        else rawItems = reportType === 'expense' ? expenseReport.items : reportType === 'lending' ? lendingReport.items : filteredBankTxns

        const rows = (rawItems || [])
          .sort((a, b) => new Date(b.date || b.dateObj) - new Date(a.date || a.dateObj))
          .map((item, idx) => {
            const isLend = activeModule === 'lending'
            const isBank = activeModule === 'bank'
            const amtVal = item.amount || (item.debit ? parseFloat(item.debit) : parseFloat(item.credit || 0))
            const amt = (amtVal || 0).toLocaleString('en-IN')
            
            let typeText = item.type
            let amtStr = `Rs.${amt}`
            
            if (isLend) {
              const norm = normalizeLendingType(item.type)
              if (norm === 'LEND') { typeText = 'Loan Given'; amtStr = `-Rs.${amt}` }
              else if (norm === 'BORROW') { typeText = 'Loan Taken'; amtStr = `+Rs.${amt}` }
              else if (norm === 'THEY_RETURN') { typeText = 'Recv Return'; amtStr = `+Rs.${amt}` }
              else if (norm === 'I_RETURN') { typeText = 'Paid Return'; amtStr = `-Rs.${amt}` }
              else if (norm === 'FORGIVE') { typeText = 'Forgiven'; amtStr = `Rs.${amt}` }
            } else if (isBank) {
              amtStr = item.debit ? `-Rs.${amt}` : `+Rs.${amt}`
            } else {
              amtStr = `-Rs.${amt}`
            }

            const d = new Date(item.date || item.dateObj)
            const day = String(d.getDate()).padStart(2, '0')
            const mon = d.toLocaleString('en', { month: 'short' })
            const yr = String(d.getFullYear()).slice(-2)
            const dateStr = `${day}-${mon}-${yr}`

            const rowData = { sNo: idx + 1 }
            if (pdfColumns.date) rowData.date = dateStr
            if (pdfColumns.catPerson) rowData.catPerson = isBank ? (item.bank || 'Bank') : isLend ? (item.person || '—') : (item.category || 'Uncategorized')
            if (pdfColumns.whomType) rowData.whomType = isBank ? (item.description || '—') : isLend ? typeText : (item.forWhom || 'Self')
            if (pdfColumns.paymentBank) rowData.paymentBank = isBank ? (item.debit ? 'Debit' : 'Credit') : isLend ? (item.paymentMode || '—') : (item.paymentMode || '—')
            if (pdfColumns.contact) rowData.contact = [item.mobileNo || item.phone, item.email].filter(Boolean).join(' | ') || '—'
            if (pdfColumns.remarks) rowData.remarks = [item.details, item.remarks].filter(Boolean).join(' — ') || '—'
            if (pdfColumns.amount) rowData.amount = amtStr

            return rowData
          })

        const colStyles = {}
        if (pdfColumns.date) colStyles.date = { cellWidth: 18 }
        if (pdfColumns.amount) colStyles.amount = { halign: 'right', fontStyle: 'bold', cellWidth: 26 }

        autoTable(doc, {
          startY: currentY,
          columns: columns,
          body: rows,
          theme: 'striped',
          headStyles: { fillColor: [30, 41, 59], fontSize: 7, cellPadding: 2 },
          bodyStyles: { fontSize: 7, cellPadding: 1.5, overflow: 'linebreak' },
          columnStyles: colStyles,
          margin: { left: 14, right: 14 },
          tableWidth: 182,
          didParseCell: function(data) {
            if (data.column.dataKey === 'amount' && data.section === 'body') {
              const isPositive = data.cell.raw.startsWith('+');
              const isNeutral = data.cell.raw.includes('Forgiven');
              if (isPositive) {
                data.cell.styles.textColor = [5, 150, 105];
              } else if (!isNeutral) {
                data.cell.styles.textColor = [239, 68, 68];
              } else {
                data.cell.styles.textColor = [100, 116, 139];
              }
            }
          }
        })
      }

      // Add Page Numbers & App Install Link in footer of every page
      const pageCount = doc.internal.getNumberOfPages();
      for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.3);
        doc.line(14, 282, 196, 282);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text('WalletVibe Personal Finance — Open/Install App: https://walletvibe.netlify.app', 14, 287);
        doc.text(`Page ${i} of ${pageCount}`, 196, 287, { align: 'right' });
      }

      const outName = isFullDoc ? 'Full_Database' : activeModule.toUpperCase()
      doc.save(`WalletVibe_${outName}_Report_${new Date().toISOString().split('T')[0]}.pdf`);
      return true
    } catch (err) {
      console.error('PDF generation error:', err);
      showAlert({
        title: 'PDF Generation Notice',
        message: 'Could not generate PDF. Please try using Print instead.',
        icon: '⚠️',
        variant: 'warning',
      });
      return false
    } finally {
      setDownloading(false)
    }
  };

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

  // Filtered data
  const filteredExpenses = useMemo(() => {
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

  const filteredLending = useMemo(() => {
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

  const filteredBankTxns = useMemo(() => {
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

  const bankStats = useMemo(() => {
    let debit = 0
    let credit = 0
    filteredBankTxns.forEach((b) => {
      debit += Math.max(0, safeAmount(b.debit))
      credit += Math.max(0, safeAmount(b.credit))
    })
    return { debit, credit, net: credit - debit, count: filteredBankTxns.length }
  }, [filteredBankTxns])

  // Expense report
  const expenseReport = useMemo(() => {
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
  }, [filteredExpenses])

  // Lending report
  const lendingReport = useMemo(() => {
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
  }, [filteredLending])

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
  const filterPreview = appliedFilters.slice(0, 2).join(' · ')
  const reportScopeLabel = appliedFilters.length ? appliedFilters.join(' · ') : 'All time'

  const reportStatDetails = useMemo(() => reportStatStack.map((focus) => {
    if (focus.module === 'expense') {
      return buildExpenseStatDetail(focus.kind, expenseReport.items, { scopeLabel: reportScopeLabel })
    }
    if (focus.module === 'lending') {
      return buildLendingStatDetail(focus.kind, lendingReport.items, {
        scopeLabel: reportScopeLabel,
        person: focus.person,
      })
    }
    return buildBankStatDetail(focus.kind, filteredBankTxns, { scopeLabel: reportScopeLabel })
  }), [reportStatStack, expenseReport.items, lendingReport.items, filteredBankTxns, reportScopeLabel])

  function clearActiveModuleFilters() {
    applyQuickRange('allTime')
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
      {reportStatDetails.map((detail, idx) => {
        const focus = reportStatStack[idx]
        return (
          <StatDetailDrawer
            key={`${focus?.module}-${focus?.kind}-${focus?.person || idx}`}
            detail={detail}
            isSubView={idx > 0}
            covered={idx < reportStatDetails.length - 1}
            zIndex={140 + idx}
            onClose={() => setReportStatStack((prev) => prev.slice(0, idx))}
            onBreakdownAction={(action) => {
              if (action?.type === 'person') {
                setReportStatStack((prev) => [...prev, { module: 'lending', kind: 'person', person: action.person }])
              }
            }}
            onSelectRow={focus?.module !== 'bank' && onSelectTxn ? (raw) => {
              onSelectTxn(raw)
            } : undefined}
          />
        )
      })}

      <div className="report-card report-toolbar">
        <div className="report-header-actions report-actions-row" role="group" aria-label="Report controls">
          <button
            type="button"
            onClick={() => setFiltersOpen(true)}
            className={`export-menu-btn report-filter-trigger${activeFilterCount > 0 ? ' is-active' : ''}`}
            aria-haspopup="dialog"
            aria-expanded={filtersOpen}
            title={activeFilterCount ? appliedFilters.join(' · ') : 'Open filters'}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg>
            <span className="report-filter-label">
              <span>Filters · {reportModules[reportType]}</span>
              {activeFilterCount > 0 && <small aria-label={appliedFilters.join(', ')}>{filterPreview}</small>}
            </span>
            {activeFilterCount > 2 && <span className="report-filter-badge" aria-hidden="true">+{activeFilterCount - 2}</span>}
          </button>

          {/* Unified Export / Share Trigger */}
          <button
            type="button"
            onClick={() => setExportMenuOpen(true)}
            className="export-menu-btn"
            aria-haspopup="dialog"
            aria-expanded={exportMenuOpen}
            title="Export Statement or Full Database"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m7 10 5 5 5-5" /><path d="M12 15V3" /></svg>
            <span>Export</span>
          </button>
        </div>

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
                <label className="report-export-scope">
                  <span>Records to export</span>
                  <select value={exportScope} onChange={event => setExportScope(event.target.value)}>
                    <option value="range">Current report</option>
                    <option value="full">All records</option>
                    <option value="expense">All expenses</option>
                    <option value="lending">All lending records</option>
                    <option value="bank">All bank transactions</option>
                  </select>
                </label>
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
                    onClick={() => { setExportMenuOpen(false); window.print() }}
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
                <button type="button" className="filter-drawer-clear" onClick={clearActiveModuleFilters} disabled={activeFilterCount === 0}>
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
      </div>

      {/* Results */}
      {reportType === 'expense' ? (
        <div>
          <div className="report-breakdown-toolbar">
            {/* Search Filter Input */}
            <div className="report-search-wrap">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <input
                type="text"
                placeholder={expenseBreakdownTab === 'category' ? 'Search category…' : 'Search person…'}
                aria-label={expenseBreakdownTab === 'category' ? 'Search categories' : 'Search people'}
                value={expenseSearchTerm}
                onChange={(e) => setExpenseSearchTerm(e.target.value)}
              />
              {expenseSearchTerm && (
                <button
                  type="button"
                  aria-label="Clear breakdown search"
                  onClick={() => setExpenseSearchTerm('')}
                  style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 12, padding: 0, lineHeight: 1 }}
                >×</button>
              )}
            </div>
            <label className="report-breakdown-group">
              <input type="checkbox" checked={expenseBreakdownTab === 'person'} onChange={event => {
                setExpenseBreakdownTab(event.target.checked ? 'person' : 'category')
                setExpenseSearchTerm('')
              }} />
              Group by person
            </label>
          </div>

          {/* Tab Content 1: By Category */}
          {expenseBreakdownTab === 'category' && (() => {
            const entries = Object.entries(expenseReport.byCat)
              .sort((a, b) => b[1] - a[1])
              .filter(([cat]) => !expenseSearchTerm || cat.toLowerCase().includes(expenseSearchTerm.toLowerCase()))
            const maxVal = Math.max(1, ...entries.map(([, v]) => v))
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
                {!entries.length && <div style={{ padding: 20, textAlign: 'center', fontSize: 12, color: 'var(--text-muted)' }}>No matching categories.</div>}
              </div>
            )
          })()}

          {/* Tab Content 2: By Person */}
          {expenseBreakdownTab === 'person' && (() => {
            const entries = Object.entries(expenseReport.byWhom)
              .sort((a, b) => b[1] - a[1])
              .filter(([whom]) => !expenseSearchTerm || whom.toLowerCase().includes(expenseSearchTerm.toLowerCase()))
            const maxVal = Math.max(1, ...entries.map(([, v]) => v))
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
                {!entries.length && <div style={{ padding: 20, textAlign: 'center', fontSize: 12, color: 'var(--text-muted)' }}>No matching people.</div>}
              </div>
            )
          })()}
        </div>
      ) : reportType === 'lending' ? (
        <div>
          {/* Search & Title */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
            <div className="section-title" style={{ margin: 0 }}>By Person</div>
            <div className="report-search-wrap" style={{ maxWidth: 200 }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <input
                type="text"
                placeholder="Search person…"
                aria-label="Search lending person"
                value={personSearch}
                onChange={(e) => setPersonSearch(e.target.value)}
              />
              {personSearch && (
                <button
                  type="button"
                  aria-label="Clear person search"
                  onClick={() => setPersonSearch('')}
                  style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 12, padding: 0, lineHeight: 1 }}
                >×</button>
              )}
            </div>
          </div>

          {(() => {
            const entries = Object.entries(lendingReport.byPerson)
              .sort((a, b) => Math.abs(b[1].net) - Math.abs(a[1].net))
              .filter(([person]) => !personSearch || person.toLowerCase().includes(personSearch.toLowerCase()))
            const maxAbs = Math.max(1, ...entries.map(([, d]) => Math.abs(d.net)))
            return (
              <div className="breakdown-list">
                {entries.map(([person, data]) => {
                  const pKey = person.trim().toLowerCase()
                  const contactInfo = personContactMap[pKey] || {}
                  const hasPhone = !!(contactInfo.mobileNo)
                  const hasEmail = !!(contactInfo.email)
                  const barPct = Math.max(2, (Math.abs(data.net) / maxAbs) * 100)
                  const isOpen = !!expandedGroups['p-' + person]
                  return (
                    <div key={person} className="breakdown-group">
                      <div className="breakdown-header" onClick={() => toggleGroup('p-' + person)} role="button" tabIndex={0} aria-expanded={isOpen} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleGroup('p-' + person) } }}>
                        <div className="breakdown-top-row">
                          <span className="group-name" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{person}</span>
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
                {!entries.length && <div style={{ padding: 20, textAlign: 'center', fontSize: 12, color: 'var(--text-muted)' }}>No matching people.</div>}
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
              <div style={{ fontSize: 11, marginTop: 4 }}>Upload CSV statements in Bank Sync to view records here.</div>
            </div>
          ) : (
            <div className="ledger-card" style={{ background: 'var(--bg-card)', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)', padding: 12 }}>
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
          )}
        </div>
      )}

      {/* PDF Export / Print Document Layout */}
      <div className="print-only" style={{ padding: '20px', color: '#0f172a', fontFamily: 'sans-serif' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '2px solid #334155', paddingBottom: 15, marginBottom: 20 }}>
          <div>
            <h1 style={{ fontSize: 24, fontWeight: 800, color: '#1e3a8a', margin: 0 }}>WalletVibe Report</h1>
            <p style={{ fontSize: 12, color: '#64748b', margin: '4px 0 0' }}>Personal Financial Statement</p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <p style={{ fontSize: 11, color: '#475569', margin: 0 }}>Generated: {new Date().toLocaleDateString('en-IN', { dateStyle: 'long' })}</p>
            <p style={{ fontSize: 11, color: '#64748b', margin: '2px 0 0' }}>Type: {reportType === 'expense' ? 'Expenses Statement' : 'Lend / Borrow Ledger'}</p>
          </div>
        </div>

        {/* Filters Summary */}
        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 12, marginBottom: 20 }}>
          <h4 style={{ margin: '0 0 6px 0', fontSize: 12, color: '#334155', textTransform: 'uppercase', letterSpacing: 0.5 }}>Report Parameters</h4>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 20px', fontSize: 11, color: '#475569' }}>
            <div><strong>Period:</strong> {isAllTime ? 'All Time' : `${formatDate(startDate)} to ${formatDate(endDate)}`}</div>
            {reportType === 'expense' ? (
              <>
                <div><strong>Categories:</strong> {selectedCats.length ? selectedCats.join(', ') : 'All'}</div>
                <div><strong>For Whom:</strong> {selectedWhom.length ? selectedWhom.join(', ') : 'All'}</div>
              </>
            ) : (
              <>
                <div><strong>Types:</strong> {selectedTypes.length ? selectedTypes.join(', ') : 'All'}</div>
                <div><strong>Persons:</strong> {selectedPersons.length ? selectedPersons.join(', ') : 'All'}</div>
              </>
            )}
          </div>
        </div>

        {/* Summary Stat Cards */}
        {pdfSettings.showStats && (
          reportType === 'expense' ? (
            <div style={{ display: 'flex', gap: 15, marginBottom: 25 }}>
              <div style={{ flex: 1, border: '1px solid #cbd5e1', borderRadius: 8, padding: 12, textAlign: 'center' }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Total Expenses</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: '#ef4444', marginTop: 4 }}>₹{expenseReport.total.toLocaleString('en-IN')}</div>
              </div>
              <div style={{ flex: 1, border: '1px solid #cbd5e1', borderRadius: 8, padding: 12, textAlign: 'center' }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Total Transactions</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: '#0f172a', marginTop: 4 }}>{expenseReport.items.length}</div>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 15, marginBottom: 25 }}>
              <div style={{ flex: 1, border: '1px solid #cbd5e1', borderRadius: 8, padding: 12, textAlign: 'center' }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Total Net Receivable</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: '#10b981', marginTop: 4 }}>₹{lendingReport.receivable.toLocaleString('en-IN')}</div>
              </div>
              <div style={{ flex: 1, border: '1px solid #cbd5e1', borderRadius: 8, padding: 12, textAlign: 'center' }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Total Net Payable</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: '#ef4444', marginTop: 4 }}>₹{lendingReport.payable.toLocaleString('en-IN')}</div>
              </div>
            </div>
          )
        )}

        {/* Section: Breakdown Summary */}
        {pdfSettings.showBreakdown && (
          <>
            <h2 style={{ fontSize: 14, fontWeight: 700, borderBottom: '1px solid #cbd5e1', paddingBottom: 6, marginBottom: 10 }}>Summary Breakdown</h2>
            {reportType === 'expense' ? (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, marginBottom: 25 }}>
                <div>
                  <h3 style={{ fontSize: 12, color: '#475569', marginBottom: 8 }}>By Category</h3>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                    <tbody>
                      {Object.entries(expenseReport.byCat).sort((a, b) => b[1] - a[1]).map(([cat, total]) => (
                        <tr key={cat} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '6px 0', color: '#0f172a' }}>{cat}</td>
                          <td style={{ padding: '6px 0', textAlign: 'right', fontWeight: 700 }}>₹{total.toLocaleString('en-IN')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div>
                  <h3 style={{ fontSize: 12, color: '#475569', marginBottom: 8 }}>By For Whom</h3>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                    <tbody>
                      {Object.entries(expenseReport.byWhom).sort((a, b) => b[1] - a[1]).map(([whom, total]) => (
                        <tr key={whom} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '6px 0', color: '#0f172a' }}>{whom}</td>
                          <td style={{ padding: '6px 0', textAlign: 'right', fontWeight: 700 }}>₹{total.toLocaleString('en-IN')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div style={{ marginBottom: 25 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid #cbd5e1', textAlign: 'left', color: '#475569' }}>
                      <th style={{ padding: 6 }}>Person</th>
                      <th style={{ padding: 6, textAlign: 'right' }}>Net Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(lendingReport.byPerson).sort((a, b) => Math.abs(b[1].net) - Math.abs(a[1].net)).map(([person, data]) => (
                      <tr key={person} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: 6, fontWeight: 600 }}>{person}</td>
                        <td style={{ padding: 6, textAlign: 'right', fontWeight: 700, color: data.net >= 0 ? '#059669' : '#dc2626' }}>
                          {data.net >= 0 ? '+' : ''}₹{data.net.toLocaleString('en-IN')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {/* Section: Transaction Ledger */}
        {pdfSettings.showLedger && (
          <>
            <h2 style={{ fontSize: 14, fontWeight: 700, borderBottom: '1px solid #cbd5e1', paddingBottom: 6, marginBottom: 10 }}>Transaction Ledger (Details)</h2>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10 }}>
              <thead>
                <tr style={{ borderBottom: '2px solid #cbd5e1', textAlign: 'left', color: '#475569' }}>
                  <th style={{ padding: 6 }}>Date</th>
                  {reportType === 'expense' ? (
                    <>
                      <th style={{ padding: 6 }}>Category</th>
                      <th style={{ padding: 6 }}>For Whom</th>
                      {pdfSettings.showRemarks && <th style={{ padding: 6 }}>Details / Remarks</th>}
                    </>
                  ) : (
                    <>
                      <th style={{ padding: 6 }}>Person</th>
                      <th style={{ padding: 6 }}>Type</th>
                      {pdfSettings.showRemarks && <th style={{ padding: 6 }}>Remarks</th>}
                    </>
                  )}
                  <th style={{ padding: 6, textAlign: 'right' }}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {(reportType === 'expense' ? expenseReport.items : lendingReport.items)
                  .sort((a, b) => new Date(b.date) - new Date(a.date))
                  .map((item, idx) => {
                    const isLend = reportType === 'lending'
                    const amt = item.amount.toLocaleString('en-IN')
                    let typeText = item.type
                    let amtColor = '#0f172a'
                    
                    if (isLend) {
                      const norm = normalizeLendingType(item.type)
                      if (norm === 'LEND') { typeText = 'Loan Given'; amtColor = '#dc2626' }
                      else if (norm === 'BORROW') { typeText = 'Borrowed'; amtColor = '#059669' }
                      else if (norm === 'THEY_RETURN') { typeText = 'Received Return'; amtColor = '#059669' }
                      else if (norm === 'I_RETURN') { typeText = 'I Returned'; amtColor = '#dc2626' }
                      else if (norm === 'FORGIVE') { typeText = 'Forgiven'; amtColor = '#64748b' }
                    } else {
                      amtColor = '#dc2626'
                    }

                    return (
                      <tr key={idx} style={{ borderBottom: '1px solid #f1f5f9', background: idx % 2 === 0 ? '#fff' : '#f8fafc' }}>
                        <td style={{ padding: 6 }}>{new Date(item.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                        {reportType === 'expense' ? (
                          <>
                            <td style={{ padding: 6 }}>{item.category}</td>
                            <td style={{ padding: 6 }}>{item.forWhom}</td>
                            {pdfSettings.showRemarks && <td style={{ padding: 6 }}>{[item.details, item.remarks].filter(Boolean).join(' — ')}</td>}
                          </>
                        ) : (
                          <>
                            <td style={{ padding: 6 }}>{item.person}</td>
                            <td style={{ padding: 6 }}>{typeText}</td>
                            {pdfSettings.showRemarks && <td style={{ padding: 6 }}>{item.remarks || '—'}</td>}
                          </>
                        )}
                        <td style={{ padding: 6, textAlign: 'right', fontWeight: 700, color: amtColor }}>
                          {isLend ? (['BORROW', 'THEY_RETURN'].includes(normalizeLendingType(item.type)) ? '+' : '-') : ''}₹{amt}
                        </td>
                      </tr>
                    )
                  })}
              </tbody>
            </table>
          </>
        )}
      </div>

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
