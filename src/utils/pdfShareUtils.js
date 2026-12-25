import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import { cleanPhoneNumber, generateLendingMessage, generatePersonSummaryMessage } from './commUtils'
import { showAlert } from '../components/CustomDialogModal'
import {
  PDF_THEME,
  applyWatermarkAndFooters,
  drawPdfHeader,
  drawPdfKpiRow,
  formatPdfAmount,
  formatPdfDate,
  formatRecipients,
} from './pdfBranding'

function safeFileSegment(value, fallback = 'Record') {
  const cleaned = String(value || fallback)
    .trim()
    .replace(/[^\w\-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
  return cleaned || fallback
}

function defaultNormalizeLendingType(type) {
  const raw = String(type || '').trim().toUpperCase().replace(/\s+/g, '_')
  if (['LEND', 'GIVE', 'GAVE', 'OUT', 'LOAN_GIVEN'].includes(raw)) return 'LEND'
  if (['BORROW', 'BORROWED', 'TAKEN', 'LOAN_TAKEN'].includes(raw)) return 'BORROW'
  if (['THEY_RETURN', 'RECEIVE', 'RECEIVED', 'GOT', 'RECEIVED_RETURN'].includes(raw)) return 'THEY_RETURN'
  if (['I_RETURN', 'PAID_RETURN', 'RETURNED'].includes(raw)) return 'I_RETURN'
  if (['FORGIVE', 'FORGIVEN', 'WAIVED'].includes(raw)) return 'FORGIVE'
  return raw
}

function describeLendingType(rawType, normalizeFn) {
  const norm = (typeof normalizeFn === 'function' ? normalizeFn(rawType) : null) || defaultNormalizeLendingType(rawType)
  if (norm === 'LEND') return { norm, label: 'Loan Given (You Paid)', sign: '-', color: PDF_THEME.negative }
  if (norm === 'BORROW') return { norm, label: 'Borrowed (You Took)', sign: '+', color: PDF_THEME.positive }
  if (norm === 'THEY_RETURN') return { norm, label: 'Received Return', sign: '+', color: PDF_THEME.positive }
  if (norm === 'I_RETURN') return { norm, label: 'Paid Return', sign: '-', color: PDF_THEME.negative }
  if (norm === 'FORGIVE') return { norm, label: 'Forgiven / Written Off', sign: '', color: PDF_THEME.amber }
  return { norm, label: rawType || 'Entry', sign: '', color: PDF_THEME.ink }
}

/**
 * Generate a branded PDF document for a single transaction (Expense or Lend/Borrow).
 */
export function generateSingleTxnPDF(item = {}, returnDocObj = false) {
  const doc = new jsPDF()
  const isLend = Boolean(item.isLend || item.sheet === 'lending')
  const personOrCategory = isLend ? (item.person || 'Person') : (item.category || 'Expense')
  const dateStr = formatPdfDate(item.dateObj || item.date, { fallback: formatPdfDate(new Date()) })
  const generatedDate = formatPdfDate(new Date())

  const meta = describeLendingType(item.type || item.label)
  const isInflow = isLend && ['BORROW', 'THEY_RETURN'].includes(meta.norm)
  const isForgiven = isLend && meta.norm === 'FORGIVE'
  const badgeText = isLend
    ? (isForgiven ? 'FORGIVEN' : isInflow ? 'INFLOW' : 'OUTFLOW')
    : 'EXPENSE'
  const amountColor = isForgiven ? PDF_THEME.amber : isInflow ? PDF_THEME.positive : PDF_THEME.negative
  const amountBg = isForgiven ? PDF_THEME.amberBg : isInflow ? PDF_THEME.positiveBg : PDF_THEME.negativeBg
  const amountStr = formatPdfAmount(item.amount, { sign: isForgiven ? '' : isInflow ? '+' : '-' })

  doc.setProperties({
    title: `WalletVibe Voucher — ${personOrCategory}`,
    subject: isLend ? 'Lend / Borrow Transaction Voucher' : 'Expense Transaction Voucher',
    author: 'WalletVibe Personal Finance',
  })

  let y = drawPdfHeader(doc, {
    title: 'WalletVibe',
    subtitle: isLend ? 'Lend / Borrow Transaction Voucher' : 'Expense Receipt & Voucher',
    metaLines: [`Generated: ${generatedDate}`, item.id ? `Ref: ${String(item.id).slice(-8).toUpperCase()}` : 'Official Copy'],
  })

  // Highlighted Amount Summary Card
  doc.setFillColor(...PDF_THEME.subtleBg)
  doc.setDrawColor(...PDF_THEME.border)
  doc.setLineWidth(0.35)
  doc.roundedRect(14, y, 182, 28, 3, 3, 'FD')

  doc.setFillColor(...amountColor)
  doc.roundedRect(17, y + 5, 1.8, 18, 0.9, 0.9, 'F')

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7.5)
  doc.setTextColor(...PDF_THEME.inkMuted)
  doc.text('TRANSACTION AMOUNT', 23, y + 10)

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(19)
  doc.setTextColor(...amountColor)
  doc.text(amountStr, 23, y + 21)

  // Status badge on right side of card
  doc.setFillColor(...amountBg)
  doc.setDrawColor(...amountColor)
  doc.setLineWidth(0.25)
  doc.roundedRect(156, y + 9, 34, 10, 2, 2, 'FD')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7.2)
  doc.setTextColor(...amountColor)
  doc.text(badgeText, 173, y + 15.3, { align: 'center' })

  y += 35

  // Details Table
  const tableRows = [
    ['Date', dateStr],
    ['Record Type', isLend ? meta.label : (item.label || item.type || 'Expense')],
    [isLend ? 'Person / Counterparty' : 'Category', personOrCategory],
  ]

  if (!isLend && item.forWhom) {
    tableRows.push(['For Whom', formatRecipients(item.forWhom)])
  }
  if (item.mobileNo || item.phone) {
    tableRows.push(['Mobile Number', String(item.mobileNo || item.phone)])
  }
  if (item.email) {
    tableRows.push(['Email Address', String(item.email)])
  }
  if (item.paymentMode) {
    tableRows.push(['Payment Mode', String(item.paymentMode)])
  }
  if (item.details) {
    tableRows.push(['Details', String(item.details)])
  }
  if (item.remarks) {
    tableRows.push(['Remarks', String(item.remarks)])
  }

  autoTable(doc, {
    startY: y,
    head: [['Field', 'Transaction Information']],
    body: tableRows,
    theme: 'striped',
    headStyles: {
      fillColor: PDF_THEME.charcoal,
      textColor: PDF_THEME.white,
      fontSize: 8.5,
      fontStyle: 'bold',
      cellPadding: 3.5,
    },
    bodyStyles: {
      fontSize: 9,
      cellPadding: 3.5,
      textColor: PDF_THEME.ink,
      lineColor: PDF_THEME.border,
      lineWidth: 0.15,
    },
    alternateRowStyles: { fillColor: PDF_THEME.subtleBg },
    columnStyles: {
      0: { cellWidth: 54, fontStyle: 'bold', textColor: PDF_THEME.inkSecondary },
      1: { cellWidth: 'auto' },
    },
    margin: { top: 20, left: 14, right: 14, bottom: 22 },
  })

  applyWatermarkAndFooters(doc, {
    runningTitle: 'WalletVibe Transaction Voucher',
    runningRight: personOrCategory,
    footerNote: 'Official Voucher',
  })

  const fileName = `WalletVibe_${safeFileSegment(personOrCategory)}_${safeFileSegment(dateStr)}.pdf`
  if (returnDocObj) {
    return { doc, fileName }
  }
  doc.save(fileName)
  return fileName
}

/**
 * Generate a branded PDF document for a Person's full Lend/Borrow ledger.
 */
export function generatePersonLedgerPDF(person, data = {}, normalizeFn, returnDocObj = false) {
  const doc = new jsPDF()
  const personName = person || 'Person'
  const dateStr = formatPdfDate(new Date())
  const recordsList = [...(data.records || data.items || [])]
    .sort((a, b) => new Date(b.dateObj || b.date || 0) - new Date(a.dateObj || a.date || 0))

  let totalLent = 0
  let totalBorrowed = 0
  let totalSettled = 0

  const tableRows = recordsList.map((r, index) => {
    const info = describeLendingType(r.type || r.label, normalizeFn)
    const amt = Number(r.amount) || 0
    if (info.norm === 'LEND') totalLent += amt
    else if (info.norm === 'BORROW') totalBorrowed += amt
    else if (info.norm === 'THEY_RETURN' || info.norm === 'I_RETURN') totalSettled += amt

    const rDate = formatPdfDate(r.dateObj || r.date)
    const rAmt = formatPdfAmount(amt, { sign: info.sign })
    const rDetails = [r.details, r.remarks].filter(Boolean).join(' — ') || '—'
    return {
      idx: index + 1,
      date: rDate,
      type: info.label,
      amount: rAmt,
      details: rDetails,
      _color: info.color,
    }
  })

  const netValue = Number(data.net) || 0
  const isReceivable = netValue >= 0
  const netStatus = isReceivable ? 'Receivable (To Receive)' : 'Payable (To Pay)'

  doc.setProperties({
    title: `WalletVibe Account Ledger — ${personName}`,
    subject: `Consolidated Lend / Borrow Statement for ${personName}`,
    author: 'WalletVibe Personal Finance',
  })

  let y = drawPdfHeader(doc, {
    title: 'WalletVibe',
    subtitle: `Account Statement & Ledger — ${personName}`,
    metaLines: [`Generated: ${dateStr}`, `${recordsList.length} ${recordsList.length === 1 ? 'Entry' : 'Entries'}`, 'Confidential'],
  })

  y = drawPdfKpiRow(doc, y, [
    {
      label: 'Net Position',
      value: formatPdfAmount(Math.abs(netValue)),
      sub: netStatus,
      color: isReceivable ? PDF_THEME.positive : PDF_THEME.negative,
      bg: isReceivable ? PDF_THEME.positiveBg : PDF_THEME.negativeBg,
      border: isReceivable ? PDF_THEME.accentBorder : [231, 194, 194],
      accent: isReceivable ? PDF_THEME.positive : PDF_THEME.negative,
      fontSize: 10.5,
    },
    {
      label: 'Total Lent',
      value: formatPdfAmount(totalLent),
      sub: 'Loans given',
      color: PDF_THEME.charcoal,
      accent: PDF_THEME.accent,
      fontSize: 10.5,
    },
    {
      label: 'Total Borrowed',
      value: formatPdfAmount(totalBorrowed),
      sub: 'Loans taken',
      color: PDF_THEME.charcoal,
      accent: PDF_THEME.amber,
      fontSize: 10.5,
    },
    {
      label: 'Repaid / Settled',
      value: formatPdfAmount(totalSettled),
      sub: `${recordsList.length} total entries`,
      color: PDF_THEME.charcoal,
      accent: PDF_THEME.accentMid,
      fontSize: 10.5,
    },
  ], { height: 22 })

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10.5)
  doc.setTextColor(...PDF_THEME.charcoal)
  doc.text('Statement Transactions', 14, y + 3)
  y += 6.5

  autoTable(doc, {
    startY: y,
    columns: [
      { header: '#', dataKey: 'idx' },
      { header: 'Date', dataKey: 'date' },
      { header: 'Transaction Type', dataKey: 'type' },
      { header: 'Remarks / Details', dataKey: 'details' },
      { header: 'Amount', dataKey: 'amount' },
    ],
    body: tableRows,
    theme: 'striped',
    headStyles: {
      fillColor: PDF_THEME.charcoal,
      textColor: PDF_THEME.white,
      fontSize: 8,
      fontStyle: 'bold',
      cellPadding: 3,
    },
    bodyStyles: {
      fontSize: 8,
      cellPadding: 2.8,
      textColor: PDF_THEME.ink,
      lineColor: PDF_THEME.border,
      lineWidth: 0.12,
      overflow: 'linebreak',
    },
    alternateRowStyles: { fillColor: PDF_THEME.subtleBg },
    columnStyles: {
      idx: { cellWidth: 10, halign: 'center', textColor: PDF_THEME.inkMuted },
      date: { cellWidth: 25 },
      type: { cellWidth: 42, fontStyle: 'bold' },
      details: { cellWidth: 'auto' },
      amount: { cellWidth: 30, fontStyle: 'bold', halign: 'right' },
    },
    margin: { top: 20, left: 14, right: 14, bottom: 22 },
    didParseCell(hookData) {
      if (hookData.column.dataKey === 'amount' && hookData.section === 'body') {
        const row = tableRows[hookData.row.index]
        if (row?._color) hookData.cell.styles.textColor = row._color
      }
    },
  })

  applyWatermarkAndFooters(doc, {
    runningTitle: 'WalletVibe Account Ledger',
    runningRight: personName,
    footerNote: 'Confidential',
  })

  const fileName = `WalletVibe_Statement_${safeFileSegment(personName)}_${safeFileSegment(dateStr)}.pdf`
  if (returnDocObj) {
    return { doc, fileName }
  }
  doc.save(fileName)
  return fileName
}

/**
 * Execute Share via WhatsApp with PDF or Text option.
 */
export async function shareViaWhatsApp({ phone, item, person, personData, normalizeFn, format = 'text' }) {
  const cleanPhone = cleanPhoneNumber(phone || item?.mobileNo || item?.phone)

  if (format === 'pdf') {
    let pdfRes = null
    if (person && personData) {
      pdfRes = generatePersonLedgerPDF(person, personData, normalizeFn, true)
    } else if (item) {
      pdfRes = generateSingleTxnPDF(item, true)
    }

    if (!pdfRes) return

    const { doc, fileName } = pdfRes
    const personName = person || item?.person || 'Friend'
    const msg = `Hi ${personName}, here is the official WalletVibe PDF Statement (${fileName}).`

    try {
      const blob = doc.output('blob')
      const pdfFile = new File([blob], fileName, { type: 'application/pdf' })

      if (navigator.canShare && navigator.canShare({ files: [pdfFile] })) {
        await navigator.share({
          title: 'WalletVibe PDF Statement',
          text: msg,
          files: [pdfFile],
        })
        return
      }
    } catch (err) {
      console.warn('[shareViaWhatsApp] Web Share API notice:', err?.message)
    }

    doc.save(fileName)
    const encodedMsg = cleanPhone
      ? `Hi ${personName}, I have generated and downloaded our WalletVibe PDF Statement (${fileName}). Please check the attached file.`
      : `WalletVibe PDF Statement (${fileName})`

    const url = cleanPhone
      ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(encodedMsg)}`
      : `https://wa.me/?text=${encodeURIComponent(encodedMsg)}`

    window.open(url, '_blank', 'noopener,noreferrer')

    showAlert({
      title: 'PDF Downloaded & WhatsApp Opening',
      message: `PDF Statement "${fileName}" has been downloaded to your device.\n\nWhatsApp Web is now opening. Click the Attach icon in your chat to attach the downloaded PDF file.`,
      icon: '📄',
      variant: 'primary',
    })
  } else {
    let msg = ''
    if (person && personData) {
      msg = generatePersonSummaryMessage(person, personData, normalizeFn)
    } else if (item) {
      msg = generateLendingMessage(item)
    }
    const url = cleanPhone
      ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`
    window.open(url, '_blank', 'noopener,noreferrer')
  }
}

/**
 * Execute Share via Email with PDF or Text option.
 */
export function shareViaEmail({ email, item, person, personData, normalizeFn, format = 'text' }) {
  const targetEmail = email || item?.email
  if (!targetEmail || !targetEmail.includes('@')) {
    showAlert({
      title: 'Invalid Email',
      message: 'Please enter or select a valid email address!',
      icon: '⚠️',
      variant: 'warning',
    })
    return
  }

  const personName = person || item?.person || 'Friend'
  const subject = `WalletVibe Financial Statement — ${personName}`

  if (format === 'pdf') {
    let fileName = ''
    if (person && personData) {
      fileName = generatePersonLedgerPDF(person, personData, normalizeFn)
    } else if (item) {
      fileName = generateSingleTxnPDF(item)
    }
    const body = `Hi ${personName},\n\nAttached / generated is the official WalletVibe PDF Statement (${fileName}).\n\n— WalletVibe`
    const url = `mailto:${targetEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
    window.open(url, '_self')
  } else {
    let body = ''
    if (person && personData) {
      body = generatePersonSummaryMessage(person, personData, normalizeFn)
    } else if (item) {
      body = generateLendingMessage(item)
    }
    const url = `mailto:${targetEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
    window.open(url, '_self')
  }
}
