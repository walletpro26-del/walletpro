/**
 * Global, deterministic, schema-driven bank & UPI statement parser engine.
 * Zero DOM/React dependencies — runs identically in browsers and Node tests.
 *
 * Supported formats:
 * - Digital PDFs: Google Pay, PhonePe, Paytm, and header-anchored table PDFs
 *   (J&K Bank, HDFC, SBI, ICICI, Axis, Kotak, PNB, BoB, Canara, IDFC, Chase, HSBC, Barclays, etc.)
 * - Spreadsheets & delimited text: .xlsx, .xls, .csv, .tsv, .txt (comma, tab, pipe, semicolon)
 * - Open banking structured formats: OFX / QFX, QIF, SWIFT MT940 (.sta/.940/.mt940), ISO 20022 CAMT.053 XML
 *
 * Output transaction shape matches WalletVibe's Bank History schema:
 * { date: 'YYYY-MM-DD', bank: string, description: string, debit: number, credit: number, balance: number | null }
 */

const MONTH_MAP = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
}

const KNOWN_BANKS = [
  // Indian banks (actual banks only — payment apps live in PAYMENT_GATEWAYS below)
  // Full bank names and 11-char IFSC prefixes only; short UPI counterparty codes live in NARRATION_BANK_CODES.
  { label: 'J&K Bank', pattern: /\b(?:jammu\s*(?:&|and)\s*kashmir\s*bank|j\s*&\s*k\s*bank|jk\s*bank|jkb|jaka0\w{6})\b/i },
  { label: 'HDFC Bank', pattern: /\b(?:hdfc\s*bank|hdfc0\w{6}|hdfc)\b/i },
  { label: 'SBI', pattern: /\b(?:state\s*bank\s*of\s*india|sbin0\w{6}|\bsbi\b)\b/i },
  { label: 'ICICI Bank', pattern: /\b(?:icici\s*bank|icic0\w{6}|\bicici\b)\b/i },
  { label: 'Axis Bank', pattern: /\b(?:axis\s*bank|utib0\w{6}|\baxis\b)\b/i },
  { label: 'Kotak Mahindra Bank', pattern: /\b(?:kotak\s*mahindra|kkbk0\w{6}|\bkotak\b)\b/i },
  { label: 'Punjab National Bank', pattern: /\b(?:punjab\s*national\s*bank|punb0\w{6}|\bpnb\b)\b/i },
  { label: 'Bank of Baroda', pattern: /\b(?:bank\s*of\s*baroda|barb0\w{6}|\bbob\b)\b/i },
  { label: 'Canara Bank', pattern: /\b(?:canara\s*bank|cnrb0\w{6})\b/i },
  { label: 'Union Bank', pattern: /\b(?:union\s*bank\s*of\s*india|ubin0\w{6})\b/i },
  { label: 'IDFC FIRST Bank', pattern: /\b(?:idfc\s*first|idfb0\w{6}|\bidfc\b)\b/i },
  { label: 'IndusInd Bank', pattern: /\b(?:indusind|indb0\w{6})\b/i },
  { label: 'Yes Bank', pattern: /\b(?:yes\s*bank|yesb0\w{6})\b/i },
  { label: 'Federal Bank', pattern: /\b(?:federal\s*bank|fdrl0\w{6})\b/i },
  { label: 'Bank of India', pattern: /\b(?:bank\s*of\s*india|bkid0\w{6})\b/i },
  { label: 'Indian Bank', pattern: /\b(?:indian\s*bank|idib0\w{6})\b/i },
  { label: 'IDBI Bank', pattern: /\b(?:idbi\s*bank|ibkl0\w{6})\b/i },
  { label: 'Central Bank of India', pattern: /\b(?:central\s*bank\s*of\s*india|cbin0\w{6})\b/i },
  { label: 'South Indian Bank', pattern: /\b(?:south\s*indian\s*bank|sibl0\w{6})\b/i },
  { label: 'Karur Vysya Bank', pattern: /\b(?:karur\s*vysya|kvbl0\w{6})\b/i },
  { label: 'Karnataka Bank', pattern: /\b(?:karnataka\s*bank|karb0\w{6})\b/i },
  { label: 'Bandhan Bank', pattern: /\b(?:bandhan\s*bank|bdbl0\w{6})\b/i },
  { label: 'RBL Bank', pattern: /\b(?:rbl\s*bank|ratn0\w{6})\b/i },
  { label: 'UCO Bank', pattern: /\b(?:uco\s*bank|ucba0\w{6})\b/i },
  { label: 'Punjab & Sind Bank', pattern: /\b(?:punjab\s*(?:&|and)\s*sind|psib0\w{6})\b/i },
  { label: 'Saraswat Bank', pattern: /\b(?:saraswat\s*bank|srcb0\w{6})\b/i },
  { label: 'Au Small Finance Bank', pattern: /\b(?:au\s*small\s*finance|aubl0\w{6})\b/i },
  { label: 'Paytm Payments Bank', pattern: /\b(?:paytm\s*payments?\s*bank|pytm0\w{6})\b/i },
  { label: 'Airtel Payments Bank', pattern: /\b(?:airtel\s*payments?\s*bank|airp0\w{6})\b/i },
  { label: 'Jio Payments Bank', pattern: /\b(?:jio\s*payments?\s*bank|jiop0\w{6})\b/i },
  { label: 'India Post Payments Bank', pattern: /\b(?:india\s*post\s*payments?\s*bank|ipos0\w{6})\b/i },
  { label: 'Fino Payments Bank', pattern: /\b(?:fino\s*payments?\s*bank|fino0\w{6})\b/i },
  // Global banks & neobanks
  { label: 'Chase', pattern: /\b(?:jpmorgan\s*chase|chase\s*bank|\bchase\b)\b/i },
  { label: 'Bank of America', pattern: /\bbank\s*of\s*america\b/i },
  { label: 'Wells Fargo', pattern: /\bwells\s*fargo\b/i },
  { label: 'Citibank', pattern: /\b(?:citibank|citi\s*bank)\b/i },
  { label: 'HSBC', pattern: /\bhsbc\b/i },
  { label: 'Barclays', pattern: /\bbarclays\b/i },
  { label: 'Lloyds Bank', pattern: /\blloyds\b/i },
  { label: 'NatWest', pattern: /\bnatwest\b/i },
  { label: 'Standard Chartered', pattern: /\bstandard\s*chartered\b/i },
  { label: 'Revolut', pattern: /\brevolut\b/i },
  { label: 'Wise', pattern: /\b(?:wise\s*payments?|transferwise|\bwise\b)\b/i },
  { label: 'Monzo', pattern: /\bmonzo\b/i },
  { label: 'Starling Bank', pattern: /\bstarling\b/i },
  { label: 'DBS', pattern: /\bdbs\s*bank\b/i },
  { label: 'Emirates NBD', pattern: /\bemirates\s*nbd\b/i },
]

const PAYMENT_GATEWAYS = [
  { label: 'Google Pay', pattern: /\b(?:google\s*pay|g[\s-]*pay)\b/i },
  { label: 'PhonePe', pattern: /\bphone\s*pe\b/i },
  { label: 'Paytm', pattern: /\bpaytm\b(?!\s*payments?\s*bank)/i },
  { label: 'BHIM', pattern: /\bbhim\b/i },
  { label: 'Amazon Pay', pattern: /\bamazon\s*pay\b/i },
  { label: 'WhatsApp Pay', pattern: /\bwhatsapp\s*pay\b/i },
  { label: 'MobiKwik', pattern: /\bmobikwik\b/i },
  { label: 'Freecharge', pattern: /\bfreecharge\b/i },
  { label: 'CRED', pattern: /\bcred\b/i },
]

const US_BANKS = new Set(['Chase', 'Bank of America', 'Wells Fargo', 'Citibank'])

export function detectPaymentApp(text = '') {
  const sample = String(text || '')
  if (!sample) return ''
  for (const gw of PAYMENT_GATEWAYS) {
    if (gw.pattern.test(sample)) return gw.label
  }
  return ''
}

export function isPaymentGatewayName(name = '') {
  const clean = String(name || '').trim()
  if (!clean) return false
  if (/^(?:upi|imps|neft|rtgs|wallet|gateway)$/i.test(clean)) return true
  if (/payments?\s*bank/i.test(clean)) return false
  return Boolean(detectPaymentApp(clean))
}

const NARRATION_BANK_CODES = [
  { label: 'J&K Bank', pattern: /\b(?:jaka|jkb)\b/i },
  { label: 'SBI', pattern: /\bsbin?\b/i },
  { label: 'HDFC Bank', pattern: /\bhdfc\b/i },
  { label: 'ICICI Bank', pattern: /\bicic\b/i },
  { label: 'Axis Bank', pattern: /\butib\b/i },
  { label: 'Kotak Mahindra Bank', pattern: /\bkkbk\b/i },
  { label: 'Punjab National Bank', pattern: /\bpunb\b/i },
  { label: 'Bank of Baroda', pattern: /\bbarb\b/i },
  { label: 'Canara Bank', pattern: /\bcnrb\b/i },
  { label: 'Union Bank', pattern: /\bubin\b/i },
  { label: 'IDFC FIRST Bank', pattern: /\bidfb\b/i },
  { label: 'IndusInd Bank', pattern: /\bindb\b/i },
  { label: 'Yes Bank', pattern: /\byesb\b/i },
  { label: 'Federal Bank', pattern: /\bfdrl\b/i },
]

export const BANK_NAME_OPTIONS = [...new Set(KNOWN_BANKS.map((b) => b.label))].sort((a, b) => a.localeCompare(b))

export function isUnknownBankName(name = '') {
  const clean = String(name || '').trim()
  if (!clean) return true
  if (isPaymentGatewayName(clean)) return true
  return /^(?:bank|unknown\s*bank|unassigned\s*bank|n\/?a|[-–—]+)$/i.test(clean)
}

export function detectBankMatch(text = '') {
  const sample = String(text || '')
  if (!sample) return { bank: '', confident: false }
  let best = null
  for (const b of KNOWN_BANKS) {
    const m = b.pattern.exec(sample)
    if (!m) continue
    const matchLen = m[0].length
    const isStrong = matchLen >= 8
    const pos = m.index
    if (
      !best ||
      (isStrong && !best.isStrong) ||
      (isStrong === best.isStrong && pos < best.pos)
    ) {
      best = { label: b.label, pos, isStrong }
    }
  }
  return best ? { bank: best.label, confident: best.isStrong } : { bank: '', confident: false }
}

export function detectBankName(text = '', fallback = 'Bank') {
  const match = detectBankMatch(text)
  return match.bank || fallback
}

export function summarizeGateways(items = []) {
  const counts = new Map()
  for (const item of items) {
    const raw = String(item?.gateway || item?.paymentApp || '').trim()
    const label = raw || 'Direct Bank'
    counts.set(label, (counts.get(label) || 0) + 1)
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, count]) => ({ name, count }))
}

export function assessBankImportConfirmation(items = [], { bankConfident = true, gateway = '' } = {}) {
  const summary = summarizeBanks(items)
  const unknownCount = items.filter((item) => isUnknownBankName(item?.bank)).length
  const hasRealBank = summary.bankNames.length > 0
  const isMultiBank = summary.bankNames.length > 1
  const needsConfirmation = unknownCount > 0 || !hasRealBank || (!isMultiBank && !bankConfident)
  const gateways = summarizeGateways(items.map((item) => ({
    ...item,
    gateway: item?.gateway || gateway || detectPaymentApp(item?.description || '') || '',
  })))
  return {
    primaryBank: hasRealBank ? summary.primaryBank : '',
    detectedBanks: summary.banks,
    bankNames: summary.bankNames,
    unknownCount,
    isMultiBank,
    needsConfirmation,
    gateways,
  }
}

export function resolveRealBankName(rawBank = '', description = '', fallback = 'Unknown Bank') {
  const cleanRaw = String(rawBank || '').trim()
  const detectedRaw = cleanRaw ? detectBankName(cleanRaw, '') : ''
  if (detectedRaw) return detectedRaw
  if (cleanRaw && !isPaymentGatewayName(cleanRaw) && !/^(?:bank|unknown\s*bank|unassigned\s*bank|n\/a|-)$/i.test(cleanRaw)) {
    return cleanRaw
  }
  const detectedDesc = description ? detectBankName(description, '') : ''
  if (detectedDesc) return detectedDesc
  if (description) {
    for (const entry of NARRATION_BANK_CODES) {
      if (entry.pattern.test(description)) return entry.label
    }
  }
  return fallback
}

export function summarizeBanks(items = []) {
  const counts = new Map()
  let unknownCount = 0
  for (const item of items) {
    const raw = String(item?.bank || '').trim()
    if (!raw || isPaymentGatewayName(raw) || /^(?:bank|unknown\s*bank)$/i.test(raw)) {
      unknownCount += 1
      continue
    }
    const label = detectBankName(raw, raw)
    counts.set(label, (counts.get(label) || 0) + 1)
  }
  const banks = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, count]) => ({ name, count }))
  const bankNames = banks.map((b) => b.name)
  const primaryBank = bankNames[0] || 'Unknown Bank'
  const displayLabel = bankNames.length === 0
    ? 'Unknown Bank'
    : bankNames.length === 1
    ? bankNames[0]
    : bankNames.length === 2
    ? `${bankNames[0]} + ${bankNames[1]}`
    : `${bankNames[0]} + ${bankNames.length - 1} more`
  return {
    primaryBank,
    banks,
    bankNames,
    isMultiBank: bankNames.length > 1,
    unknownCount,
    displayLabel,
  }
}

function finalizeGatewayStatement(transactions, { format, formatLabel, gateway }) {
  const realSet = new Set(
    transactions
      .map((t) => String(t.bank || '').trim())
      .filter((b) => b && !isPaymentGatewayName(b) && b !== 'Unknown Bank' && b !== 'Bank')
  )
  const singleBank = realSet.size === 1 ? [...realSet][0] : ''
  const finalized = transactions.map((t) => {
    const resolved = resolveRealBankName(t.bank, t.description, singleBank || 'Unknown Bank')
    return {
      ...t,
      bank: resolved,
      gateway: t.gateway || gateway,
    }
  })
  const summary = summarizeBanks(finalized)
  return {
    format,
    formatLabel,
    gateway,
    bank: summary.primaryBank,
    bankNames: summary.bankNames,
    items: finalized,
    balanceCheck: verifyRunningBalances(finalized),
  }
}

function stripMaskedAccountSuffix(raw = '') {
  return String(raw || '')
    .replace(/\b(?:a\/c|acct|account)\s*(?:no\.?)?\s*[:#-]?\s*[x*•\d-]{2,}\b/gi, '')
    .replace(/\s+[x*•]{2,}\d{2,6}\b/gi, '')
    .replace(/\s+\d{3,6}$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function toYMD(year, monthIdx, day) {
  if (!Number.isInteger(year) || !Number.isInteger(monthIdx) || !Number.isInteger(day)) return ''
  if (year < 1990 || year > 2100 || monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return ''
  const dt = new Date(year, monthIdx, day)
  if (dt.getFullYear() !== year || dt.getMonth() !== monthIdx || dt.getDate() !== day) return ''
  return `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/**
 * Inspects a batch of raw date strings to unambiguously determine DD/MM vs MM/DD.
 * Falls back to `defaultOrder` ('DMY' for India/UK/EU, 'MDY' for US banks).
 */
export function inferDateOrder(samples = [], defaultOrder = 'DMY') {
  let dmyEvidence = 0
  let mdyEvidence = 0
  for (const raw of samples) {
    const s = String(raw || '').trim()
    const m = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/)
    if (!m) continue
    const a = Number(m[1])
    const b = Number(m[2])
    if (a > 12 && b <= 12) dmyEvidence += 1
    else if (b > 12 && a <= 12) mdyEvidence += 1
  }
  if (dmyEvidence > mdyEvidence) return 'DMY'
  if (mdyEvidence > dmyEvidence) return 'MDY'
  return defaultOrder
}

/**
 * Parses common Indian & global statement date formats into YYYY-MM-DD.
 * Supports Excel serials, Date objects, ISO YYYY-MM-DD, YYYYMMDD,
 * DD-MMM-YYYY, MMM DD YYYY, QIF M/D'YY, and numeric DMY/MDY with explicit `order`.
 */
export function parseStatementDate(raw, order = 'DMY') {
  if (raw == null || raw === '') return ''
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return toYMD(raw.getFullYear(), raw.getMonth(), raw.getDate())
  }
  if (typeof raw === 'number' && raw > 25000 && raw < 80000) {
    const utcMs = Math.round((raw - 25569) * 86400 * 1000)
    const dt = new Date(utcMs)
    return toYMD(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate())
  }

  const s = String(raw).trim().replace(/['’]/g, '/').replace(/,/g, ' ').replace(/\s+/g, ' ')
  if (!s) return ''

  // Compact YYYYMMDD (OFX/CAMT)
  let m = s.match(/^(\d{4})(\d{2})(\d{2})(?:\d{0,6})/)
  if (m) return toYMD(Number(m[1]), Number(m[2]) - 1, Number(m[3]))

  // YYYY-MM-DD or YYYY/MM/DD
  m = s.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/)
  if (m) return toYMD(Number(m[1]), Number(m[2]) - 1, Number(m[3]))

  // DD-MMM-YYYY / DD MMM YYYY / DD-MMM-YY
  m = s.match(/\b(\d{1,2})[-/.\s]+([A-Za-z]{3,9})[-/.\s]+(\d{2,4})\b/)
  if (m) {
    const mon = MONTH_MAP[m[2].toLowerCase()]
    if (mon !== undefined) {
      let yr = Number(m[3])
      if (yr < 100) yr += 2000
      return toYMD(yr, mon, Number(m[1]))
    }
  }

  // MMM DD YYYY (US PDF style, e.g. "Oct 24 2026")
  m = s.match(/\b([A-Za-z]{3,9})[-/.\s]+(\d{1,2})[-/.\s]+(\d{2,4})\b/)
  if (m) {
    const mon = MONTH_MAP[m[1].toLowerCase()]
    if (mon !== undefined) {
      let yr = Number(m[3])
      if (yr < 100) yr += 2000
      return toYMD(yr, mon, Number(m[2]))
    }
  }

  // Numeric DD/MM/YYYY or MM/DD/YYYY
  m = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/)
  if (m) {
    const p1 = Number(m[1])
    const p2 = Number(m[2])
    let yr = Number(m[3])
    if (yr < 100) yr += 2000
    if (p1 > 12 && p2 <= 12) return toYMD(yr, p2 - 1, p1)
    if (p2 > 12 && p1 <= 12) return toYMD(yr, p1 - 1, p2)
    return order === 'MDY' ? toYMD(yr, p1 - 1, p2) : toYMD(yr, p2 - 1, p1)
  }

  return ''
}

const DATE_LINE_START_RE = /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.\s]+[A-Za-z]{3,9}[-/.\s,]+\d{2,4}|[A-Za-z]{3,9}[-/.\s]+\d{1,2}[-/.\s,]+\d{2,4}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})\b/

/**
 * Parses Indian (1,25,450.50), US/UK (1,254.50), European (1.234,56),
 * Swiss (1'234.56), accounting parentheses ((125.00)), and Cr/Dr suffixes.
 */
export function parseStatementAmount(raw) {
  if (raw == null) return null
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? { value: Math.abs(raw), sign: raw < 0 ? -1 : 1, drcr: '' } : null
  }
  let s = String(raw).trim()
  if (!s || /^[-–—]+$/.test(s) || /^nil$/i.test(s) || /^n\/?a$/i.test(s)) return null

  // Detect accounting parentheses e.g. "(1,250.00)"
  let isParenNeg = false
  if (/^\([^()]*\d[^()]*\)$/.test(s)) {
    isParenNeg = true
    s = s.slice(1, -1).trim()
  }

  const drcrMatch = s.match(/\b(CR|DR)\b|\((CR|DR)\)/i)
  const drcr = drcrMatch ? (drcrMatch[1] || drcrMatch[2]).toUpperCase() : ''

  let cleaned = s
    .replace(/₹|€|£|¥|INR|Rs\.?|USD|GBP|EUR|AED|SGD|CAD|AUD|CHF|\$/gi, '')
    .replace(/\(?(CR|DR)\)?/gi, '')
    .replace(/[−–]/g, '-')
    .replace(/['’\s\u00a0]/g, '')

  // Detect European decimal comma: "1.234,56" or "250,50"
  const lastComma = cleaned.lastIndexOf(',')
  const lastDot = cleaned.lastIndexOf('.')
  if (lastComma > lastDot && cleaned.length - lastComma - 1 <= 2 && lastComma !== -1) {
    cleaned = cleaned.replace(/\./g, '').replace(',', '.')
  } else {
    cleaned = cleaned.replace(/,/g, '')
  }

  if (!/^[+-]?\d+(?:\.\d{1,4})?$/.test(cleaned)) return null
  const num = Number(cleaned)
  if (!Number.isFinite(num)) return null
  const isNeg = isParenNeg || num < 0 || drcr === 'DR'
  return {
    value: Math.abs(num),
    sign: isNeg ? -1 : 1,
    drcr,
  }
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100
}

function normHeader(h) {
  return String(h || '').toLowerCase().replace(/\*/g, '').replace(/[^a-z0-9]/g, '')
}

function hasAny(text, list) {
  return list.some((k) => text.includes(k))
}

function isSummaryOrNoiseLine(text) {
  const t = String(text || '').trim().toLowerCase()
  if (!t) return true
  return (
    /^page\s+\d+\s*(?:of|\/)\s*\d+/i.test(t) ||
    /^(?:opening|closing|brought\s+forward|carried\s+forward|beginning|ending|b\/f|c\/f|total)\s+balance\b/i.test(t) ||
    /^(?:statement\s+summary|end\s+of\s+statement|generated\s+on|computer\s+generated|disclaimer|\*+\s*end)/i.test(t) ||
    /^(?:date|txn\s*date|transaction\s*date|tran\s*date|posting\s*date)\b.*\b(?:particulars|narration|description|remarks?|details?)\b.*\b(?:balance|debit|credit|withdrawal|deposit|money\s*(?:in|out))\b/i.test(t)
  )
}

/**
 * Verifies running balances mathematically across extracted rows.
 * Checks both ascending and descending chronological orders.
 */
export function verifyRunningBalances(rows = []) {
  const withBal = rows.filter((r) => typeof r.balance === 'number' && Number.isFinite(r.balance))
  if (withBal.length < 2) {
    return { checked: 0, matched: 0, mismatched: 0, order: 'unknown', ok: false }
  }

  const countMatches = (arr) => {
    let matched = 0
    let mismatched = 0
    for (let i = 1; i < arr.length; i += 1) {
      const prev = arr[i - 1]
      const cur = arr[i]
      const expected = prev.balance - (cur.debit || 0) + (cur.credit || 0)
      if (Math.abs(expected - cur.balance) <= 0.05) matched += 1
      else mismatched += 1
    }
    return { matched, mismatched }
  }

  const asc = countMatches(withBal)
  const desc = countMatches([...withBal].reverse())
  const best = asc.matched >= desc.matched
    ? { ...asc, order: 'asc' }
    : { ...desc, order: 'desc' }
  const checked = best.matched + best.mismatched
  return {
    checked,
    matched: best.matched,
    mismatched: best.mismatched,
    order: best.order,
    ok: checked > 0 && best.matched / checked >= 0.9,
  }
}

export function groupWordsIntoLines(words = [], yTolerance = 3.2) {
  const sorted = [...words]
    .filter((w) => w && String(w.text || '').trim())
    .sort((a, b) => (a.y - b.y) || (a.x - b.x))

  const lines = []
  for (const w of sorted) {
    let line = lines[lines.length - 1]
    if (!line || Math.abs(w.y - line.y) > yTolerance) {
      line = { y: w.y, words: [] }
      lines.push(line)
    }
    line.words.push(w)
  }

  for (const line of lines) {
    line.words.sort((a, b) => a.x - b.x)
    line.text = line.words.map((w) => w.text).join(' ').replace(/\s+/g, ' ').trim()
  }
  return lines
}

function normalizeDescription(parts) {
  return parts
    .join(' ')
    .replace(/\s+\/\s+/g, '/')
    .replace(/\/P2\s+([PMA])\b/g, '/P2$1')
    .replace(/\/P\s+2([PMA])\b/g, '/P2$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/* ─────────────────────────── UPI APP ADAPTERS ─────────────────────────── */

export function parseGpayPdfPages(pages = []) {
  const fullText = pages.slice(0, 2).map((p) => (p.words || []).map((w) => w.text).join(' ')).join(' ')
  if (!/transaction\s+statement/i.test(fullText) || !/upi\s+reference\s+number/i.test(fullText)) {
    return null
  }

  const transactions = []
  let current = null

  const flush = () => {
    if (!current) return
    const descParts = [current.partyLine]
    if (current.rrn) descParts.push(`UPI Ref ${current.rrn}`)
    const amt = current.amount
    if (current.date && amt && amt.value > 0) {
      transactions.push({
        date: current.date,
        bank: current.bank || '',
        gateway: 'Google Pay',
        description: descParts.filter(Boolean).join(' · ').trim() || 'UPI Transaction',
        debit: current.isCredit ? 0 : round2(amt.value),
        credit: current.isCredit ? round2(amt.value) : 0,
        balance: null,
      })
    }
    current = null
  }

  const dateLineRe = /^(\d{1,2}\s+[A-Za-z]{3,9},?\s+\d{4})\b/

  for (const page of pages) {
    const lines = groupWordsIntoLines(page.words || [], 4)
    for (const line of lines) {
      const txt = line.text
      if (!txt) continue
      if (
        /^page\s+\d+\s+of\s+\d+/i.test(txt) ||
        /^transaction\s+statement/i.test(txt) ||
        /^date\s*&\s*time\b/i.test(txt) ||
        /^note:\s*this\s+statement/i.test(txt) ||
        /^received\.?\s+any\s+payments/i.test(txt) ||
        /^sent\s+received$/i.test(txt) ||
        /^\d{2}\s+[A-Za-z]+\s+\d{4}\s*-\s*\d{2}\s+[A-Za-z]+\s+\d{4}/.test(txt)
      ) {
        continue
      }

      const dm = txt.match(dateLineRe)
      if (dm) {
        const afterDate = txt.slice(dm[0].length).trim()
        if (afterDate.startsWith('-')) continue
        flush()

        const parsedDate = parseStatementDate(dm[1])
        let amount = null
        let middle = afterDate
        const amtMatch = afterDate.match(/(₹|INR|Rs\.?)?\s*([+-]?[\d,]+(?:\.\d{1,2})?)\s*$/i)
        if (amtMatch && (amtMatch[1] || line.words[line.words.length - 1]?.x >= (page.width || 595) * 0.72)) {
          const parsedAmt = parseStatementAmount(amtMatch[0])
          if (parsedAmt && parsedAmt.value > 0) {
            amount = parsedAmt
            middle = afterDate.slice(0, amtMatch.index).trim()
          }
        }

        const isCredit = /^(received\s+from|refund|cashback|reward|credited)/i.test(middle)
        current = { date: parsedDate, partyLine: middle, rrn: '', bank: '', expectBank: false, amount, isCredit }
        continue
      }

      if (!current) continue

      const rrnMatch = txt.match(/upi\s+reference\s+number\s*:?\s*(\d{8,18})/i)
      if (rrnMatch) {
        current.rrn = rrnMatch[1]
        if (!current.amount) {
          const tail = txt.match(/(₹\s*[\d,]+(?:\.\d{1,2})?)\s*$/)
          if (tail) current.amount = parseStatementAmount(tail[1])
        }
        continue
      }

      if (/^(?:paid\s+by|received\s+in|credited\s+to|debited\s+from|from\s+bank|to\s+bank)\s*:?$/i.test(txt)) {
        current.expectBank = true
        continue
      }

      const bankMatch = txt.match(/(?:paid\s+by|received\s+in|credited\s+to|debited\s+from|from\s+bank|to\s+bank)\s*:?\s+(.+)$/i)
      if (bankMatch || current.expectBank) {
        current.expectBank = false
        const rawSource = bankMatch ? bankMatch[1] : txt
        const tailAmt = rawSource.match(/(₹\s*[\d,]+(?:\.\d{1,2})?)\s*$/)
        const withoutAmt = tailAmt ? rawSource.slice(0, tailAmt.index).trim() : rawSource
        const cleanBank = stripMaskedAccountSuffix(withoutAmt)
        if (tailAmt && !current.amount) current.amount = parseStatementAmount(tailAmt[1])
        const detected = detectBankName(cleanBank, '')
        current.bank = detected || (!isPaymentGatewayName(cleanBank) ? cleanBank : '')
        continue
      }

      if (/^\d{1,2}:\d{2}\s*(?:AM|PM)$/i.test(txt)) continue
      if (!current.amount) {
        const amtOnly = txt.match(/^(?:₹|INR|Rs\.?)\s*[\d,]+(?:\.\d{1,2})?$/i)
        if (amtOnly) {
          current.amount = parseStatementAmount(amtOnly[0])
          continue
        }
      }

      const cleaned = txt.replace(/^\d{1,2}:\d{2}\s*(?:AM|PM)\s*/i, '').trim()
      if (cleaned && !current.rrn && !/^note:/i.test(cleaned)) {
        const tailAmt = cleaned.match(/(₹\s*[\d,]+(?:\.\d{1,2})?)\s*$/)
        if (tailAmt && !current.amount) {
          current.amount = parseStatementAmount(tailAmt[1])
          const rest = cleaned.slice(0, tailAmt.index).trim()
          if (rest) current.partyLine = `${current.partyLine} ${rest}`.trim()
        } else {
          current.partyLine = `${current.partyLine} ${cleaned}`.trim()
        }
      }
    }
  }
  flush()

  if (!transactions.length) return null
  return finalizeGatewayStatement(transactions, {
    format: 'gpay_pdf',
    formatLabel: 'Google Pay PDF',
    gateway: 'Google Pay',
  })
}

/**
 * Adapter for PhonePe PDF transaction statements.
 * Skips FAILED/PENDING attempts so failed UPI pings never pollute Bank History.
 */
export function parsePhonePePdfPages(pages = []) {
  const head = pages.slice(0, 2).map((p) => (p.words || []).map((w) => w.text).join(' ')).join(' ')
  if (!/phonepe/i.test(head) || !/(?:transaction\s+statement|utr\s*no|transaction\s+id)/i.test(head)) {
    return null
  }

  const transactions = []
  let current = null

  const flush = () => {
    if (!current) return
    if (current.status === 'FAILED' || current.status === 'PENDING') {
      current = null
      return
    }
    if (current.date && current.amount && current.amount.value > 0) {
      const desc = [current.party, current.utr ? `UTR ${current.utr}` : ''].filter(Boolean).join(' · ')
      transactions.push({
        date: current.date,
        bank: current.bank || '',
        gateway: 'PhonePe',
        description: desc || 'PhonePe UPI',
        debit: current.isCredit ? 0 : round2(current.amount.value),
        credit: current.isCredit ? round2(current.amount.value) : 0,
        balance: null,
      })
    }
    current = null
  }

  const dateRe = /^([A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}[-/\s]+[A-Za-z]{3,9}[-/\s,]+\d{4}|\d{2}[-/]\d{2}[-/]\d{4})\b/

  for (const page of pages) {
    const lines = groupWordsIntoLines(page.words || [], 4)
    for (const line of lines) {
      const txt = line.text
      if (!txt || /^page\s+\d+/i.test(txt) || /^date\s+transaction\s+details/i.test(txt)) continue

      const dm = txt.match(dateRe)
      if (dm) {
        flush()
        const rest = txt.slice(dm[0].length).trim()
        const amtMatch = rest.match(/(?:DEBIT|CREDIT)?\s*(?:₹|INR|Rs\.?)\s*[\d,]+(?:\.\d{1,2})?\s*$/i)
        const amount = amtMatch ? parseStatementAmount(amtMatch[0].replace(/DEBIT|CREDIT/gi, '')) : null
        const isCredit = /\bCREDIT\b/i.test(rest) || /\b(?:received\s+from|refund|cashback)\b/i.test(rest)
        const party = amtMatch ? rest.slice(0, amtMatch.index).trim() : rest.replace(/\b(?:DEBIT|CREDIT)\b/gi, '').trim()
        current = {
          date: parseStatementDate(dm[1]),
          party,
          utr: '',
          bank: '',
          amount,
          isCredit,
          status: 'SUCCESS',
        }
        continue
      }

      if (!current) continue
      if (/\bFAILED\b/i.test(txt)) current.status = 'FAILED'
      else if (/\bPENDING\b/i.test(txt)) current.status = 'PENDING'

      const utrMatch = txt.match(/(?:utr\s*no\.?|upi\s*ref(?:\s*no\.?)?|transaction\s*id)\s*:?\s*([A-Z0-9]{8,24})/i)
      if (utrMatch && !current.utr) current.utr = utrMatch[1]

      const bankMatch = txt.match(/(?:debited\s+from|credited\s+to|paid\s+by)\s+([A-Za-z0-9 &*x•.-]+)/i)
      if (bankMatch) {
        const cleanBank = stripMaskedAccountSuffix(bankMatch[1])
        const detected = detectBankName(cleanBank, '')
        current.bank = detected || (!isPaymentGatewayName(cleanBank) ? cleanBank : '')
      }

      if (!current.amount) {
        const mAmt = txt.match(/(?:₹|INR|Rs\.?)\s*[\d,]+(?:\.\d{1,2})?/i)
        if (mAmt) current.amount = parseStatementAmount(mAmt[0])
      }
      if (!current.party && !/^(?:transaction\s+id|utr|paid\s+by|debited|credited|\d{1,2}:\d{2})/i.test(txt)) {
        current.party = txt
      }
    }
  }
  flush()

  if (!transactions.length) return null
  return finalizeGatewayStatement(transactions, {
    format: 'phonepe_pdf',
    formatLabel: 'PhonePe PDF',
    gateway: 'PhonePe',
  })
}

/**
 * Adapter for Paytm UPI / Passbook PDF statements.
 */
export function parsePaytmPdfPages(pages = []) {
  const head = pages.slice(0, 2).map((p) => (p.words || []).map((w) => w.text).join(' ')).join(' ')
  if (!/paytm/i.test(head) || !/(?:passbook|payments?\s+history|upi\s+ref)/i.test(head)) {
    return null
  }

  const transactions = []
  let current = null

  const flush = () => {
    if (!current) return
    if (current.date && current.amount && current.amount.value > 0) {
      const desc = [current.party, current.ref ? `UPI Ref ${current.ref}` : ''].filter(Boolean).join(' · ')
      transactions.push({
        date: current.date,
        bank: current.bank || '',
        gateway: 'Paytm',
        description: desc || 'Paytm Transaction',
        debit: current.isCredit ? 0 : round2(current.amount.value),
        credit: current.isCredit ? round2(current.amount.value) : 0,
        balance: null,
      })
    }
    current = null
  }

  const dateRe = /^(\d{1,2}\s+[A-Za-z]{3,9}(?:,?\s+\d{4})?|\d{2}[-/]\d{2}[-/]\d{4})\b/

  for (const page of pages) {
    const lines = groupWordsIntoLines(page.words || [], 4)
    for (const line of lines) {
      const txt = line.text
      if (!txt || /^page\s+\d+/i.test(txt) || /^date\s*&\s*time\s+transaction/i.test(txt)) continue

      const dm = txt.match(dateRe)
      if (dm) {
        const parsedDate = parseStatementDate(dm[1])
        if (!parsedDate) continue
        flush()
        const rest = txt.slice(dm[0].length).trim()
        const amtMatch = rest.match(/([+-])\s*(?:₹|Rs\.?\s*)?([\d,]+(?:\.\d{1,2})?)\s*$/)
        const amount = amtMatch ? parseStatementAmount(amtMatch[2]) : null
        const isCredit = amtMatch ? amtMatch[1] === '+' : /^(received|refund|cashback|added)/i.test(rest)
        const party = amtMatch ? rest.slice(0, amtMatch.index).trim() : rest
        current = { date: parsedDate, party, ref: '', bank: '', amount, isCredit }
        continue
      }

      if (!current) continue
      const refMatch = txt.match(/(?:upi\s+ref(?:\s+no)?\.?|order\s+id)\s*:?\s*(\d{8,20})/i)
      if (refMatch && !current.ref) current.ref = refMatch[1]

      const bankHint = detectBankName(txt, '')
      if (bankHint && !current.bank && bankHint !== 'Paytm') current.bank = bankHint

      if (!current.amount) {
        const amtMatch = txt.match(/([+-])\s*(?:₹|Rs\.?\s*)?([\d,]+(?:\.\d{1,2})?)/)
        if (amtMatch) {
          current.amount = parseStatementAmount(amtMatch[2])
          current.isCredit = amtMatch[1] === '+'
        }
      }
    }
  }
  flush()

  if (!transactions.length) return null
  return finalizeGatewayStatement(transactions, {
    format: 'paytm_pdf',
    formatLabel: 'Paytm PDF',
    gateway: 'Paytm',
  })
}

/* ───────────────────── GENERIC PDF TABLE PARSER ───────────────────── */

function classifyHeaderToken(s) {
  const n = normHeader(s)
  if (!n) return ''
  if (n.includes('valuedt') || n.includes('valuedate') || n.includes('valdt')) return 'valueDate'
  if (hasAny(n, ['txndate', 'transactiondate', 'trandate', 'postdate', 'postingdate', 'bookingdate', 'completeddate', 'effective']) || n === 'date' || n === 'dt') return 'date'
  if (hasAny(n, ['bankname', 'institution'])) return 'bank'
  if (hasAny(n, ['particular', 'narration', 'description', 'remark', 'detail', 'memo', 'activity', 'payee', 'merchant'])) return 'desc'
  if (hasAny(n, ['withdraw', 'debit', 'moneyout', 'paidout', 'amountout', 'outflow', 'payment']) || n === 'dr' || n === 'dramt') return 'debit'
  if (hasAny(n, ['deposit', 'credit', 'moneyin', 'paidin', 'amountin', 'inflow', 'receipt']) || n === 'cr' || n === 'cramt') return 'credit'
  if (hasAny(n, ['drcr', 'crdr', 'transtype', 'txntype', 'indicator']) || n === 'type') return 'type'
  if (hasAny(n, ['closingbal', 'runningbal', 'availbal', 'ledgerbal', 'balance', 'bal'])) return 'balance'
  if (hasAny(n, ['transactionamount', 'amount', 'amt'])) return 'amount'
  if (hasAny(n, ['chq', 'cheque', 'refno', 'refid', 'utr', 'instrument'])) return 'ref'
  if (hasAny(n, ['sno', 'slno', 'serial', 'srno', 'branch'])) return 'ignore'
  return ''
}

function detectPdfColumnsFromLine(line) {
  // Join tightly kerned PDF word fragments (e.g. "Pa" "rt" "iculars" -> "Particulars")
  const merged = []
  for (const w of line.words) {
    const x2 = w.x + (w.width || w.text.length * 4.5)
    const prev = merged[merged.length - 1]
    if (prev && w.x - prev.x2 < 3.5) {
      prev.text += w.text
      prev.x2 = Math.max(prev.x2, x2)
    } else {
      merged.push({ x: w.x, x2, text: w.text })
    }
  }

  const joined = merged.map((m) => m.text).join(' ').toLowerCase()
  const hasDate = /\bdate\b|\bdt\b/.test(joined)
  const hasAmt = /\bdebit\b|\bcredit\b|\bwithdrawal|\bdeposit|\bmoney\s*(?:in|out)\b|\bpaid\s*(?:in|out)\b|\bamount\b/.test(joined)
  const hasDescOrBal = /\bparticular|\bnarration|\bdescription|\bremark|\bdetail|\bbalance\b|\bmemo\b/.test(joined)
  if (!hasDate || (!hasAmt && !hasDescOrBal)) return null

  const groups = []
  for (const t of merged) {
    const prev = groups[groups.length - 1]
    if (prev && t.x - prev.x2 < 18 && !classifyHeaderToken(t.text)) {
      prev.text += ` ${t.text}`
      prev.x2 = Math.max(prev.x2, t.x2)
    } else if (prev && t.x - prev.x2 < 10 && classifyHeaderToken(`${prev.text} ${t.text}`)) {
      prev.text += ` ${t.text}`
      prev.x2 = Math.max(prev.x2, t.x2)
    } else {
      groups.push({ ...t })
    }
  }

  const cols = []
  for (const g of groups) {
    const role = classifyHeaderToken(g.text)
    if (role) cols.push({ role, x: g.x, x2: g.x2, label: g.text })
  }

  const hasDateCol = cols.some((c) => c.role === 'date' || c.role === 'valueDate')
  const hasFlowCol = cols.some((c) => c.role === 'debit' || c.role === 'credit' || c.role === 'amount')
  if (!hasDateCol || !hasFlowCol) return null

  cols.sort((a, b) => a.x - b.x)
  // Left-edge boundaries keep wide text columns intact up to next column start
  return cols.map((c, idx) => {
    const next = cols[idx + 1]
    const minX = idx === 0 ? -Infinity : c.x - 10
    const maxX = idx === cols.length - 1 ? Infinity : next.x - 10
    return { ...c, minX, maxX }
  })
}

function splitMergedPdfWord(word, columns) {
  const txt = String(word.text || '')
  if (!txt.includes(' ') || !columns?.length) return [word]
  const endX = word.x + (word.width || 0)
  const crosses = columns.some((c) => c.minX > word.x && c.minX < endX)
  if (!crosses) return [word]

  const parts = []
  const re = /\S+/g
  let m
  const totalLen = Math.max(1, txt.length)
  while ((m = re.exec(txt)) !== null) {
    const startFrac = m.index / totalLen
    const lenFrac = m[0].length / totalLen
    parts.push({
      x: word.x + startFrac * (word.width || 0),
      y: word.y,
      width: lenFrac * (word.width || 0),
      height: word.height,
      text: m[0],
    })
  }
  return parts.length ? parts : [word]
}

function assignWordToColumn(word, columns) {
  let hit = columns.find((c) => word.x >= c.minX && word.x < c.maxX)
  if (!hit) {
    const cx = word.x + (word.width || 0) / 2
    hit = columns.find((c) => cx >= c.minX && cx < c.maxX)
  }
  if (!hit) {
    let bestDist = Infinity
    for (const c of columns) {
      const dist = Math.abs(word.x - c.x)
      if (dist < bestDist) {
        bestDist = dist
        hit = c
      }
    }
  }
  return hit ? hit.role : 'ignore'
}

export function parseGenericTablePdfPages(pages = [], fileName = '') {
  // Scan ONLY lines strictly above the table header on page 1 so counterparty bank codes
  // inside transaction narrations never override the account holder's own bank.
  let headerLinesText = ''
  if (pages[0]?.words?.length) {
    const p0Lines = groupWordsIntoLines(pages[0].words, 3.2)
    const preHeader = []
    for (const line of p0Lines) {
      if (detectPdfColumnsFromLine(line)) break
      preHeader.push(line.text)
    }
    headerLinesText = preHeader.join(' ')
  }
  const headerText = `${headerLinesText} ${fileName}`.trim()
  const bankMatch = detectBankMatch(headerText)
  const bankGuess = bankMatch.bank || 'Bank'
  const bankConfident = bankMatch.confident
  const defaultOrder = US_BANKS.has(bankGuess) ? 'MDY' : 'DMY'

  // Pre-collect sample dates to infer DMY vs MDY globally across the whole document
  const dateSamples = []
  for (const p of pages.slice(0, 4)) {
    for (const w of p.words || []) {
      if (/\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/.test(w.text)) dateSamples.push(w.text)
    }
  }
  const dateOrder = inferDateOrder(dateSamples, defaultOrder)

  let columns = null
  const transactions = []

  for (const page of pages) {
    const lines = groupWordsIntoLines(page.words || [], 3.2)
    if (!lines.length) continue

    let headerLineIdx = -1
    for (let i = 0; i < lines.length; i += 1) {
      const detected = detectPdfColumnsFromLine(lines[i])
      if (detected) {
        columns = detected
        headerLineIdx = i
        break
      }
    }

    if (!columns) continue

    const useRole = columns.some((c) => c.role === 'date') ? 'date' : 'valueDate'
    const startIdx = headerLineIdx >= 0 ? headerLineIdx + 1 : 0
    const pageRows = []
    const anchors = []

    for (let i = startIdx; i < lines.length; i += 1) {
      const line = lines[i]
      if (isSummaryOrNoiseLine(line.text)) continue

      const bucket = { date: [], valueDate: [], desc: [], ref: [], debit: [], credit: [], amount: [], type: [], balance: [], ignore: [] }
      for (const rawWord of line.words) {
        const subWords = splitMergedPdfWord(rawWord, columns)
        for (const w of subWords) {
          const role = assignWordToColumn(w, columns)
          if (bucket[role]) bucket[role].push(w.text)
        }
      }

      const dateStr = bucket[useRole].join(' ').trim()
      const parsedDate = DATE_LINE_START_RE.test(dateStr) ? parseStatementDate(dateStr, dateOrder) : ''

      const rowInfo = { line, y: line.y, bucket, parsedDate }
      pageRows.push(rowInfo)
      if (parsedDate) anchors.push(pageRows.length - 1)
    }

    if (!anchors.length) continue

    const ranges = anchors.map((anchorIdx) => ({ anchorIdx, lines: [] }))

    for (let rIdx = 0; rIdx < pageRows.length; rIdx += 1) {
      const row = pageRows[rIdx]
      if (row.parsedDate) {
        const range = ranges.find((rg) => rg.anchorIdx === rIdx)
        if (range) range.lines.push(row)
        continue
      }

      let prevPos = -1
      let nextPos = -1
      for (let k = 0; k < anchors.length; k += 1) {
        if (anchors[k] < rIdx) prevPos = k
        else if (anchors[k] > rIdx && nextPos === -1) nextPos = k
      }

      const dPrev = prevPos >= 0 ? Math.abs(row.y - pageRows[anchors[prevPos]].y) : Infinity
      const dNext = nextPos >= 0 ? Math.abs(pageRows[anchors[nextPos]].y - row.y) : Infinity
      if (Math.min(dPrev, dNext) > 28) continue

      const hasDesc = row.bucket.desc.length > 0 || row.bucket.ref.length > 0
      const hasNumbers = row.bucket.debit.length > 0 || row.bucket.credit.length > 0 || row.bucket.balance.length > 0 || row.bucket.amount.length > 0
      if (!hasDesc && !hasNumbers) continue
      if (hasNumbers && dPrev > 12 && dNext > 12) continue

      const targetPos = dNext < dPrev ? nextPos : prevPos
      if (targetPos >= 0) ranges[targetPos].lines.push(row)
    }

    for (const rg of ranges) {
      const anchor = pageRows[rg.anchorIdx]
      rg.lines.sort((a, b) => a.y - b.y)

      const descParts = []
      const refParts = []
      const typeParts = []
      let debit = 0
      let credit = 0
      let amountObj = null
      let balance = null

      for (const l of rg.lines) {
        if (l.bucket.desc.length) descParts.push(l.bucket.desc.join(' '))
        if (l.bucket.ref.length) refParts.push(l.bucket.ref.join(' '))
        if (l.bucket.type.length) typeParts.push(l.bucket.type.join(' '))
        if (l.bucket.debit.length && !debit) {
          const a = parseStatementAmount(l.bucket.debit.join(' '))
          if (a && a.value > 0) debit = round2(a.value)
        }
        if (l.bucket.credit.length && !credit) {
          const a = parseStatementAmount(l.bucket.credit.join(' '))
          if (a && a.value > 0) credit = round2(a.value)
        }
        if (!amountObj && l.bucket.amount.length) {
          const a = parseStatementAmount(l.bucket.amount.join(' '))
          if (a && a.value > 0) amountObj = a
        }
        if (l.bucket.balance.length && balance === null) {
          const b = parseStatementAmount(l.bucket.balance.join(' '))
          if (b !== null) balance = round2(b.sign < 0 ? -b.value : b.value)
        }
      }

      if (debit === 0 && credit === 0 && amountObj) {
        const typeStr = typeParts.join(' ').toLowerCase()
        const isCredit = amountObj.drcr === 'CR' || /\b(cr|credit|deposit|in)\b/.test(typeStr) || (!typeStr && !amountObj.drcr && amountObj.sign > 0)
        if (isCredit) credit = round2(amountObj.value)
        else debit = round2(amountObj.value)
      }

      if (debit === 0 && credit === 0) continue

      let description = normalizeDescription(descParts)
      const refText = refParts.join(' ').replace(/\s+/g, ' ').trim()
      if (refText && refText.length >= 6 && !description.includes(refText) && !/^0+$/.test(refText)) {
        description = description ? `${description} · Ref ${refText}` : `Ref ${refText}`
      }

      transactions.push({
        date: anchor.parsedDate,
        bank: bankGuess,
        description: description || 'Transaction',
        debit,
        credit,
        balance,
      })
    }
  }

  if (!transactions.length) return null
  return {
    format: 'table_pdf',
    formatLabel: `${bankGuess !== 'Bank' ? `${bankGuess} ` : ''}PDF statement`,
    bank: bankGuess,
    bankConfident,
    items: transactions,
    balanceCheck: verifyRunningBalances(transactions),
  }
}

export function parsePdfStatementPages(pages = [], fileName = '') {
  const totalWords = pages.reduce(
    (sum, p) => sum + (p.words || []).reduce((ws, w) => ws + String(w?.text || '').trim().split(/\s+/).filter(Boolean).length, 0),
    0
  )
  if (totalWords < 15) {
    return {
      needsAiFallback: true,
      reason: 'This PDF appears scanned or image-only. Run AI extraction instead?',
      items: [],
    }
  }

  for (const adapter of [parseGpayPdfPages, parsePhonePePdfPages, parsePaytmPdfPages]) {
    const matched = adapter(pages)
    if (matched && matched.items.length > 0) return matched
  }

  const table = parseGenericTablePdfPages(pages, fileName)
  if (table && table.items.length > 0) return table

  return {
    needsAiFallback: true,
    reason: 'Could not recognize this PDF layout automatically. Run AI extraction instead?',
    items: [],
  }
}

/* ───────────────────── SPREADSHEET / DELIMITED TEXT ───────────────────── */

export function parseSpreadsheetRows(rows = [], fileName = '') {
  if (!Array.isArray(rows) || rows.length === 0) return null

  let headerRowIdx = -1
  let colMap = null
  const scanLimit = Math.min(rows.length, 60)

  for (let i = 0; i < scanLimit; i += 1) {
    const row = rows[i] || []
    const map = {}
    let score = 0
    for (let c = 0; c < row.length; c += 1) {
      const role = classifyHeaderToken(row[c])
      if (!role || role === 'ignore' || map[role] !== undefined) continue
      map[role] = c
      score += 1
    }
    const hasDate = map.date !== undefined || map.valueDate !== undefined
    const hasFlow = map.debit !== undefined || map.credit !== undefined || map.amount !== undefined
    if (hasDate && hasFlow && score >= 3) {
      headerRowIdx = i
      colMap = map
      break
    }
  }

  if (headerRowIdx === -1 || !colMap) return null

  // Scan ONLY statement metadata rows strictly ABOVE headerRowIdx so counterparty UPI narrations
  // (e.g. "UPI/DR/.../jaka/..." inside an SBI Excel statement) never misidentify the statement bank.
  const metaSample = rows.slice(0, headerRowIdx).map((r) => (r || []).join(' ')).join(' ')
  const bankMatch = detectBankMatch(`${metaSample} ${fileName}`)
  const bankGuess = bankMatch.bank || 'Bank'
  const bankConfident = bankMatch.confident
  const defaultOrder = US_BANKS.has(bankGuess) ? 'MDY' : 'DMY'

  const dateIdx = colMap.date !== undefined ? colMap.date : colMap.valueDate
  const dateSamples = rows.slice(headerRowIdx + 1, headerRowIdx + 80).map((r) => r?.[dateIdx])
  const dateOrder = inferDateOrder(dateSamples, defaultOrder)

  const items = []
  for (let i = headerRowIdx + 1; i < rows.length; i += 1) {
    const row = rows[i] || []
    const rawLine = row.map((v) => String(v ?? '').trim()).filter(Boolean).join(' ')
    if (!rawLine || isSummaryOrNoiseLine(rawLine) || /^[\s*=\-_]+$/.test(rawLine)) continue

    const date = parseStatementDate(row[dateIdx], dateOrder)
    if (!date) continue

    let desc = colMap.desc !== undefined ? String(row[colMap.desc] ?? '').replace(/\s+/g, ' ').trim() : ''
    const refText = colMap.ref !== undefined ? String(row[colMap.ref] ?? '').replace(/\s+/g, ' ').trim() : ''
    if (refText && refText.length >= 6 && !desc.includes(refText) && !/^0+$/.test(refText)) {
      desc = desc ? `${desc} · Ref ${refText}` : `Ref ${refText}`
    }

    const rowBankRaw = colMap.bank !== undefined ? String(row[colMap.bank] ?? '').trim() : ''
    const gateway = detectPaymentApp(rowBankRaw) || detectPaymentApp(desc)
    // Trust statement-level bankGuess when there is no per-row Bank column so counterparty codes
    // inside UPI narrations never overwrite the account holder's own bank.
    const bank = !rowBankRaw && bankGuess !== 'Bank'
      ? bankGuess
      : resolveRealBankName(rowBankRaw, desc, bankGuess !== 'Bank' ? bankGuess : 'Unknown Bank')

    let debit = 0
    let credit = 0
    if (colMap.debit !== undefined) {
      const d = parseStatementAmount(row[colMap.debit])
      if (d && d.value > 0) debit = round2(d.value)
    }
    if (colMap.credit !== undefined) {
      const c = parseStatementAmount(row[colMap.credit])
      if (c && c.value > 0) credit = round2(c.value)
    }
    if (debit === 0 && credit === 0 && colMap.amount !== undefined) {
      const a = parseStatementAmount(row[colMap.amount])
      if (a && a.value > 0) {
        const typeStr = colMap.type !== undefined ? String(row[colMap.type] ?? '').toLowerCase().trim() : ''
        const isCredit = a.drcr === 'CR' || /\b(cr|credit|deposit|in|money in|paid in)\b/.test(typeStr) || (!typeStr && !a.drcr && a.sign > 0)
        if (isCredit) credit = round2(a.value)
        else debit = round2(a.value)
      }
    }

    if (debit === 0 && credit === 0) continue

    let balance = null
    if (colMap.balance !== undefined) {
      const b = parseStatementAmount(row[colMap.balance])
      if (b !== null) balance = round2(b.sign < 0 ? -b.value : b.value)
    }

    items.push({ date, bank, ...(gateway ? { gateway } : {}), description: desc || 'Transaction', debit, credit, balance })
  }

  if (!items.length) return null
  return {
    format: 'spreadsheet',
    formatLabel: `${bankGuess !== 'Bank' ? `${bankGuess} ` : ''}spreadsheet`,
    bank: bankGuess,
    bankConfident,
    items,
    balanceCheck: verifyRunningBalances(items),
  }
}

export function parseDelimitedText(text = '') {
  const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim().length > 0)
  if (!lines.length) return []

  const sample = lines.slice(0, Math.min(25, lines.length)).join('\n')
  const candidates = [',', '\t', '|', ';']
  let delimiter = ','
  let bestScore = -1
  for (const delim of candidates) {
    const count = sample.split(delim).length - 1
    if (count > bestScore) {
      bestScore = count
      delimiter = delim
    }
  }

  return lines.map((line) => {
    const cells = []
    let cur = ''
    let inQuotes = false
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"'
          i += 1
        } else {
          inQuotes = !inQuotes
        }
      } else if (ch === delimiter && !inQuotes) {
        cells.push(cur.trim())
        cur = ''
      } else {
        cur += ch
      }
    }
    cells.push(cur.trim())
    return cells
  })
}

/* ───────────────────── GLOBAL OPEN BANK FORMATS ───────────────────── */

/**
 * Parses OFX / QFX (both SGML tag-without-close and strict XML variants).
 */
export function parseOfxStatement(text = '', fileName = '') {
  const raw = String(text || '')
  if (!/<OFX\b/i.test(raw) || !/<STMTTRN\b/i.test(raw)) return null

  const bankGuess = detectBankName(`${fileName} ${raw.slice(0, 1200)}`, 'Bank')
  const blocks = raw.split(/<STMTTRN>/i).slice(1)
  const items = []

  const tagVal = (block, tag) => {
    const m = block.match(new RegExp(`<${tag}>([^<\\r\\n]+)`, 'i'))
    return m ? m[1].trim() : ''
  }

  for (const block of blocks) {
    const end = block.search(/<\/STMTTRN>/i)
    const body = end >= 0 ? block.slice(0, end) : block
    const date = parseStatementDate(tagVal(body, 'DTPOSTED') || tagVal(body, 'DTUSER'))
    const amt = parseStatementAmount(tagVal(body, 'TRNAMT'))
    if (!date || !amt || amt.value <= 0) continue

    const trnType = tagVal(body, 'TRNTYPE').toUpperCase()
    const isCredit = trnType === 'CREDIT' || trnType === 'DEP' || (trnType !== 'DEBIT' && amt.sign > 0)
    const name = tagVal(body, 'NAME')
    const memo = tagVal(body, 'MEMO')
    const fitid = tagVal(body, 'FITID')
    const desc = [name, memo && memo !== name ? memo : '', fitid ? `Ref ${fitid}` : ''].filter(Boolean).join(' · ')

    items.push({
      date,
      bank: bankGuess,
      description: desc || 'Transaction',
      debit: isCredit ? 0 : round2(amt.value),
      credit: isCredit ? round2(amt.value) : 0,
      balance: null,
    })
  }

  if (!items.length) return null
  return {
    format: 'ofx',
    formatLabel: `${bankGuess !== 'Bank' ? `${bankGuess} ` : ''}OFX / QFX`,
    bank: bankGuess,
    items,
    balanceCheck: verifyRunningBalances(items),
  }
}

/**
 * Parses QIF (Quicken Interchange Format).
 */
export function parseQifStatement(text = '', fileName = '') {
  const raw = String(text || '').trim()
  if (!/^!Type:/im.test(raw)) return null

  const bankGuess = detectBankName(fileName, 'Bank')
  const records = raw.split(/^\^\s*$/m)
  const dateSamples = []
  for (const rec of records) {
    const dm = rec.match(/^D(.+)$/m)
    if (dm) dateSamples.push(dm[1].trim())
  }
  const dateOrder = inferDateOrder(dateSamples, US_BANKS.has(bankGuess) ? 'MDY' : 'DMY')

  const items = []
  for (const rec of records) {
    const get = (prefix) => {
      const m = rec.match(new RegExp(`^${prefix}(.+)$`, 'm'))
      return m ? m[1].trim() : ''
    }
    const date = parseStatementDate(get('D'), dateOrder)
    const amt = parseStatementAmount(get('T') || get('U'))
    if (!date || !amt || amt.value <= 0) continue

    const isCredit = amt.sign > 0
    const payee = get('P')
    const memo = get('M')
    const ref = get('N')
    const desc = [payee, memo && memo !== payee ? memo : '', ref ? `Ref ${ref}` : ''].filter(Boolean).join(' · ')

    items.push({
      date,
      bank: bankGuess,
      description: desc || 'Transaction',
      debit: isCredit ? 0 : round2(amt.value),
      credit: isCredit ? round2(amt.value) : 0,
      balance: null,
    })
  }

  if (!items.length) return null
  return {
    format: 'qif',
    formatLabel: 'QIF statement',
    bank: bankGuess,
    items,
    balanceCheck: verifyRunningBalances(items),
  }
}

/**
 * Parses SWIFT MT940 (.mt940 / .sta / .940) bank statements.
 */
export function parseMt940Statement(text = '', fileName = '') {
  const raw = String(text || '')
  if (!/:61:/m.test(raw) || !/:60[FM]:/m.test(raw)) return null

  const bankGuess = detectBankName(`${fileName} ${raw.slice(0, 600)}`, 'Bank')
  let runningBalance = null
  const openMatch = raw.match(/:60[FM]:([CD])(\d{6})[A-Z]{3}([\d.,]+)/)
  if (openMatch) {
    const val = parseStatementAmount(openMatch[3])
    if (val) runningBalance = openMatch[1] === 'D' ? -val.value : val.value
  }

  const lines = raw.split(/\r?\n/)
  const items = []
  let pending = null

  const flush = () => {
    if (!pending) return
    items.push(pending)
    pending = null
  }

  for (const line of lines) {
    const l61 = line.match(/^:61:(\d{2})(\d{2})(\d{2})(?:\d{4})?(R?[CD])[A-Z]?([\d.,]+)/)
    if (l61) {
      flush()
      const yr = 2000 + Number(l61[1])
      const date = toYMD(yr, Number(l61[2]) - 1, Number(l61[3]))
      const indicator = l61[4]
      const amt = parseStatementAmount(l61[5])
      if (!date || !amt || amt.value <= 0) continue

      const isCredit = indicator === 'C' || indicator === 'RD'
      const debit = isCredit ? 0 : round2(amt.value)
      const credit = isCredit ? round2(amt.value) : 0
      if (runningBalance !== null) runningBalance = round2(runningBalance - debit + credit)

      pending = { date, bank: bankGuess, description: '', debit, credit, balance: runningBalance }
      continue
    }

    const l86 = line.match(/^:86:(.*)$/)
    if (l86 && pending) {
      pending.description = l86[1].trim()
      continue
    }

    if (pending && !/^:\d{2}[A-Z]?:/.test(line) && line.trim()) {
      pending.description = `${pending.description} ${line.trim()}`.trim()
    }
  }
  flush()

  if (!items.length) return null
  return {
    format: 'mt940',
    formatLabel: 'MT940 statement',
    bank: bankGuess,
    items,
    balanceCheck: verifyRunningBalances(items),
  }
}

/**
 * Parses ISO 20022 CAMT.053 XML statements (namespace-agnostic across .02–.08).
 */
export function parseCamt053Xml(text = '', fileName = '') {
  const raw = String(text || '')
  if (!/camt\.053/i.test(raw) && !/<(?:\w+:)?Ntry\b/.test(raw)) return null

  const bankGuess = detectBankName(`${fileName} ${raw.slice(0, 1500)}`, 'Bank')
  const entries = raw.match(/<(?:\w+:)?Ntry\b[^>]*>[\s\S]*?<\/(?:\w+:)?Ntry>/g) || []
  const items = []

  const firstTag = (xml, tag) => {
    const m = xml.match(new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*>([^<]+)<\\/(?:\\w+:)?${tag}>`))
    return m ? m[1].trim() : ''
  }

  for (const ntry of entries) {
    const amt = parseStatementAmount(firstTag(ntry, 'Amt'))
    const dir = firstTag(ntry, 'CdtDbtInd').toUpperCase()
    const dtRaw = firstTag(ntry, 'Dt') || firstTag(ntry, 'DtTm')
    const date = parseStatementDate(dtRaw)
    if (!date || !amt || amt.value <= 0) continue

    const isCredit = dir === 'CRDT'
    const nm = firstTag(ntry, 'Nm')
    const ustrd = firstTag(ntry, 'Ustrd')
    const e2e = firstTag(ntry, 'EndToEndId')
    const ref = e2e && e2e !== 'NOTPROVIDED' ? `Ref ${e2e}` : ''
    const desc = [nm, ustrd, ref].filter(Boolean).join(' · ')

    items.push({
      date,
      bank: bankGuess,
      description: desc || 'Transaction',
      debit: isCredit ? 0 : round2(amt.value),
      credit: isCredit ? round2(amt.value) : 0,
      balance: null,
    })
  }

  if (!items.length) return null
  return {
    format: 'camt053',
    formatLabel: 'CAMT.053 XML',
    bank: bankGuess,
    items,
    balanceCheck: verifyRunningBalances(items),
  }
}

/**
 * Parses any plain-text bank export by auto-detecting OFX/QFX, QIF, MT940,
 * CAMT.053 XML, or delimited CSV/TSV/pipe/semicolon tables.
 */
export function parseTextStatement(text = '', fileName = '') {
  const raw = String(text || '')
  for (const fn of [parseOfxStatement, parseQifStatement, parseMt940Statement, parseCamt053Xml]) {
    const res = fn(raw, fileName)
    if (res && res.items.length > 0) return res
  }
  const rows = parseDelimitedText(raw)
  return parseSpreadsheetRows(rows, fileName)
}

/* ───────────────────── 1-TO-1 OVERLAP DUPLICATE MATCHER ───────────────────── */

function toLocalYmdSafe(val) {
  if (!val) return ''
  if (typeof val === 'string') {
    const s = val.trim()
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
    const parsed = parseStatementDate(s)
    if (parsed) return parsed
  }
  const dt = val instanceof Date ? val : (typeof val?.toDate === 'function' ? val.toDate() : new Date(val))
  if (!(dt instanceof Date) || Number.isNaN(dt.getTime())) return ''
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

function daysBetweenYmd(a, b) {
  if (!a || !b) return Infinity
  const ta = Date.parse(`${a}T00:00:00Z`)
  const tb = Date.parse(`${b}T00:00:00Z`)
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return Infinity
  return Math.abs(ta - tb) / 86400000
}

function normBankKey(bank) {
  const detected = detectBankName(bank || '', '')
  if (detected) return detected.toLowerCase()
  return String(bank || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

function normDescText(desc) {
  return String(desc || '')
    .toLowerCase()
    .replace(/\bupi\s+ref\s+/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function descTokens(desc) {
  const stop = new Set(['upi', 'dr', 'cr', 'p2m', 'p2p', 'p2a', 'neft', 'imps', 'rtgs', 'ach', 'atm', 'ref', 'utr', 'paid', 'to', 'from', 'by', 'received', 'transfer', 'payment', 'txn', 'bank', 'ltd', 'pvt'])
  return normDescText(desc)
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stop.has(w) && !/^\d+$/.test(w))
}

function tokenOverlapScore(a, b) {
  const ta = descTokens(a)
  const tb = descTokens(b)
  if (!ta.length || !tb.length) return 0
  const setB = new Set(tb)
  let hit = 0
  for (const w of ta) if (setB.has(w)) hit += 1
  return hit / Math.max(ta.length, tb.length)
}

function extractRefNumbers(desc) {
  const matches = String(desc || '').match(/\b\d{10,18}\b/g) || []
  return matches.filter((n) => !/^0+$/.test(n))
}

function hasValidBalance(val) {
  if (val === null || val === undefined || val === '') return false
  const n = Number(val)
  return Number.isFinite(n) && n !== 0
}

function normalizeRecordForMatch(rec) {
  const date = toLocalYmdSafe(rec?.dateObj || rec?.date)
  const debit = round2(Number(rec?.debit) || 0)
  const credit = round2(Number(rec?.credit) || 0)
  const balance = hasValidBalance(rec?.balance) ? round2(Number(rec.balance)) : null
  const bankKey = normBankKey(rec?.bank)
  const rawDesc = String(rec?.description || rec?.narration || '').trim()
  return {
    date,
    debit,
    credit,
    balance,
    bankKey,
    rawDesc,
    normDesc: normDescText(rawDesc),
    refs: extractRefNumbers(rawDesc),
  }
}

/**
 * Performs 1-to-1 multiplicity-safe duplicate detection for overlapping statement
 * imports (e.g. Jan–Feb followed by Feb–July, or GPay PDF vs Bank PDF).
 * Each existing transaction can consume at most ONE imported row so legitimate
 * repeated same-day amounts (e.g. two ₹40 teas) are preserved accurately.
 */
export function matchImportDuplicates(candidates = [], existingRecords = []) {
  const existingNorm = (existingRecords || []).map(normalizeRecordForMatch)
  const usedExisting = new Uint8Array(existingNorm.length)

  return candidates.map((cand) => {
    const c = normalizeRecordForMatch(cand)
    let bestIdx = -1
    let bestTier = 0 // 3 = RRN exact, 2 = Date+Amt+Bal+Bank exact, 1 = Date+Amt+Bank+Desc exact
    let bestReason = ''

    for (let i = 0; i < existingNorm.length; i += 1) {
      if (usedExisting[i]) continue
      const e = existingNorm[i]

      const amtMatch = Math.abs(c.debit - e.debit) < 0.01 && Math.abs(c.credit - e.credit) < 0.01
      if (!amtMatch) continue

      const dayDiff = daysBetweenYmd(c.date, e.date)
      if (dayDiff > 2) continue

      const sameBank = !c.bankKey || !e.bankKey || c.bankKey === 'bank' || e.bankKey === 'bank' || c.bankKey === e.bankKey

      // Tier 3: Exact 10-18 digit UTR/UPI RRN + exact amount + date within <= 2 days
      if (c.refs.length > 0 && e.refs.length > 0 && c.refs.some((r) => e.refs.includes(r))) {
        bestIdx = i
        bestTier = 3
        bestReason = 'Exact UPI / Ref match'
        break
      }

      if (dayDiff !== 0 || !sameBank) continue

      const sameDesc = (
        c.normDesc === e.normDesc ||
        (c.normDesc && e.normDesc && (c.normDesc.includes(e.normDesc) || e.normDesc.includes(c.normDesc)))
      )
      const tokScore = tokenOverlapScore(c.rawDesc, e.rawDesc)

      // Tier 2: Exact overlapping statement entry (Date + Debit/Credit + Running Balance + Bank)
      if (c.balance !== null && e.balance !== null && Math.abs(c.balance - e.balance) < 0.01) {
        if (sameDesc || tokScore >= 0.4 || !c.normDesc || !e.normDesc) {
          if (bestTier < 2) {
            bestIdx = i
            bestTier = 2
            bestReason = 'Exact overlap (date, amount & balance)'
          }
          continue
        }
      }

      // Tier 1: Same Date + Amount + Bank + identical/high-overlap Description (for files without balance)
      if (c.normDesc && e.normDesc && (sameDesc || tokScore >= 0.75)) {
        if (bestTier < 1) {
          bestIdx = i
          bestTier = 1
          bestReason = 'Exact date, amount & description'
        }
      }
    }

    if (bestIdx >= 0) {
      usedExisting[bestIdx] = 1
      return {
        ...cand,
        isDuplicate: true,
        duplicateTier: bestTier,
        duplicateReason: bestReason,
        selected: false,
      }
    }

    return {
      ...cand,
      isDuplicate: false,
      duplicateTier: 0,
      duplicateReason: '',
      selected: true,
    }
  })
}
