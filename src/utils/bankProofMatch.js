/**
 * bankProofMatch.js — Pure bank-proof matching scorer shared across browser and Node tests.
 * Matches both Expenses (especially Online/UPI/Card/Bank Transfer) and Lend/Borrow entries.
 * Only matches strictly above 85% confidence are returned as verified proofs.
 */

import { classifyPaymentMethod } from './paymentModes.js'

function parseSafeDate(d) {
  if (!d) return new Date()
  if (d instanceof Date) return d
  if (typeof d.toDate === 'function') return d.toDate()
  if (typeof d === 'object' && d.seconds) return new Date(d.seconds * 1000)
  const parsed = new Date(d)
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed
}

const GENERIC_STOP_WORDS = new Set([
  'the', 'and', 'for', 'paid', 'via', 'upi', 'transfer', 'to', 'by',
  'payment', 'bank', 'account', 'inr', 'rs', 'from', 'with', 'ref',
  'txn', 'val', 'dr', 'cr', 'null', 'undefined', 'auto', 'self',
])

export function matchBankProofRecords(item, bankRecords = []) {
  if (!item || !item.amount || !Array.isArray(bankRecords) || bankRecords.length === 0) return []

  const isLending = item.isLend || item.sheet === 'lending' || item.formType === 'lending'
  const itemAmt = parseFloat(item.amount) || 0
  if (itemAmt <= 0) return []

  const itemDate = parseSafeDate(item.dateObj || item.date)
  const paymentClass = classifyPaymentMethod(item.paymentMode, item.gateway, item.details)
  const isOnlineMode = !isLending && paymentClass.mode === 'Online'
  const isIncoming = isLending && (
    item.type === 'Borrow' ||
    item.type === 'Borrowed' ||
    item.type === 'They Return' ||
    item.label === 'Borrow' ||
    item.label === 'Borrowed' ||
    item.label === 'They Return' ||
    item.label === 'Received Return'
  )

  const rawKeywords = [
    item.comment,
    item.remarks,
    item.details,
    item.person,
    item.category,
    item.forWhom,
    item.merchant,
    item.payee,
  ]
    .filter(Boolean)
    .map((k) => String(k).toLowerCase().trim())
    .filter((k) => k.length > 1)

  const tokenSet = new Set()
  rawKeywords.forEach((phrase) => {
    if (phrase.length >= 3 && !GENERIC_STOP_WORDS.has(phrase)) {
      tokenSet.add(phrase)
    }
    phrase.split(/[\s,/\\_-]+/).forEach((word) => {
      const clean = word.replace(/[^a-z0-9]/g, '').trim()
      if (clean.length >= 3 && !GENERIC_STOP_WORDS.has(clean)) {
        tokenSet.add(clean)
      }
    })
  })
  const searchTokens = Array.from(tokenSet)

  const matches = []
  bankRecords.forEach((b) => {
    if (!b) return
    const bankDate = parseSafeDate(b.dateObj || b.date)
    const debit = parseFloat(b.debit || 0)
    const credit = parseFloat(b.credit || 0)
    const bankAmt = isIncoming ? credit : (debit > 0 ? debit : (isLending ? 0 : (isOnlineMode ? 0 : credit)))
    if (bankAmt <= 0) return

    let score = 0
    const matchReasons = []

    const amtDiff = Math.abs(bankAmt - itemAmt)
    const relDiff = itemAmt > 0 ? amtDiff / itemAmt : 1
    if (amtDiff < 0.05 || relDiff < 0.0001) {
      score += 50
      matchReasons.push(`Exact Amount (₹${itemAmt.toLocaleString('en-IN')})`)
    } else if (relDiff <= 0.005) {
      score += 42
      matchReasons.push('Amount within 0.5%')
    } else if (relDiff <= 0.01) {
      score += 30
      matchReasons.push('Amount within 1%')
    } else if (relDiff <= 0.02) {
      score += 18
      matchReasons.push('Amount within 2%')
    } else {
      return
    }

    const dateDiffDays = Math.abs(bankDate.getTime() - itemDate.getTime()) / (1000 * 60 * 60 * 24)
    if (dateDiffDays < 0.8) {
      score += 30
      matchReasons.push('Same Date')
    } else if (dateDiffDays <= 1.5) {
      score += 22
      matchReasons.push('Date within 1 day')
    } else if (dateDiffDays <= 2.5) {
      score += 12
      matchReasons.push('Date within 2 days')
    } else if (dateDiffDays <= 3.5) {
      score += 5
      matchReasons.push('Date within 3 days')
    } else {
      return
    }

    const bankDesc = `${b.description || ''} ${b.bank || ''} ${b.narration || ''} ${b.merchant || ''} ${b.category || ''}`.toLowerCase()
    let matchedTokenCount = 0
    let fullPhraseMatch = false
    rawKeywords.forEach((phrase) => {
      if (phrase.length >= 3 && bankDesc.includes(phrase)) fullPhraseMatch = true
    })
    searchTokens.forEach((token) => {
      if (bankDesc.includes(token)) matchedTokenCount++
    })

    if (fullPhraseMatch || matchedTokenCount >= 2) {
      score += 20
      matchReasons.push('Details & Comments Match')
    } else if (matchedTokenCount === 1) {
      score += 12
      matchReasons.push('Keyword / Merchant Match')
    } else if (isOnlineMode && amtDiff < 0.05 && dateDiffDays < 0.8 && debit > 0) {
      score += 6
      matchReasons.push('Online/UPI Debit')
    }

    const confidence = Math.min(100, Math.round(score))
    if (confidence > 85) {
      matches.push({ bankTransaction: b, confidence, reasons: matchReasons, amtDiff, dateDiffDays })
    }
  })

  return matches.sort((a, b) => b.confidence - a.confidence).slice(0, 10)
}
