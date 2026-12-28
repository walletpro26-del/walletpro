/**
 * paymentModes.js — Unified, duplicate-free 4-tier payment taxonomy:
 *   1. mode (paymentType):  Online | Offline | Other | Unspecified
 *   2. rail (paymentRail):  UPI | Card | Net Banking | Bank Transfer | Auto-Debit / ECS | EMI | Wallet | Cash | Cheque | Voucher / Gift Card | ''
 *   3. gateway:             Google Pay | PhonePe | Paytm | BHIM | Amazon Pay | WhatsApp Pay | CRED | MobiKwik | Freecharge | Navi | Razorpay | PayU | Stripe | PayPal | Apple Pay | ''
 *   4. canonicalMode:       Deduplicated user-facing selection (e.g. "Online/UPI", "Google Pay", "Cash", "Credit Card")
 *
 * Choosing any payment gateway or digital rail automatically classifies `mode` as `'Online'`.
 */

export const DEFAULT_PAYMENT_MODE_KEY = 'wv_default_payment_mode'

export function readDefaultPaymentMode(storage = typeof localStorage === 'undefined' ? null : localStorage) {
  try {
    const saved = storage?.getItem(DEFAULT_PAYMENT_MODE_KEY)
    if (!saved) return 'Online/UPI'
    const canonical = canonicalizePaymentMode(saved)
    return canonical === 'Unspecified' ? 'Online/UPI' : canonical
  } catch {
    return 'Online/UPI'
  }
}

export function saveDefaultPaymentMode(mode, storage = typeof localStorage === 'undefined' ? null : localStorage) {
  const canonical = canonicalizePaymentMode(mode)
  const resolved = canonical === 'Unspecified' ? 'Online/UPI' : canonical
  try {
    storage?.setItem(DEFAULT_PAYMENT_MODE_KEY, resolved)
  } catch {}
  return resolved
}

export const PAYMENT_MODE_CATALOG = [
  // Core types
  'Online/UPI',
  'Cash',
  'Bank Transfer',
  'Card',
  // UPI & Payment Gateways (auto-classified as Online)
  'Google Pay',
  'PhonePe',
  'Paytm',
  'BHIM',
  'Amazon Pay',
  'WhatsApp Pay',
  'CRED',
  'MobiKwik',
  'Freecharge',
  'Navi',
  'Razorpay',
  'PayU',
  'Stripe',
  'PayPal',
  'Apple Pay',
  // Card, Bank & Mandate rails
  'Debit Card',
  'Credit Card',
  'Net Banking',
  'IMPS',
  'NEFT',
  'RTGS',
  'Auto-Debit / ECS',
  'EMI',
  'Cheque',
  'Wallet',
  'Voucher / Gift Card',
]

// Logical duplicate & alias map -> single canonical label
const PAYMENT_MODE_ALIASES = new Map([
  ['online', 'Online/UPI'],
  ['upi', 'Online/UPI'],
  ['upi/online', 'Online/UPI'],
  ['online / upi', 'Online/UPI'],
  ['online/ upi', 'Online/UPI'],
  ['online /upi', 'Online/UPI'],
  ['digital', 'Online/UPI'],
  ['gpay', 'Google Pay'],
  ['g-pay', 'Google Pay'],
  ['g pay', 'Google Pay'],
  ['googlepay', 'Google Pay'],
  ['phone pe', 'PhonePe'],
  ['phonepay', 'PhonePe'],
  ['amazonpay', 'Amazon Pay'],
  ['whatsapppay', 'WhatsApp Pay'],
  ['netbanking', 'Net Banking'],
  ['internet banking', 'Net Banking'],
  ['online banking', 'Net Banking'],
  ['ib', 'Net Banking'],
  ['online transfer', 'Bank Transfer'],
  ['banktransfer', 'Bank Transfer'],
  ['neft/rtgs', 'Bank Transfer'],
  ['neft/imps', 'Bank Transfer'],
  ['imps/neft', 'Bank Transfer'],
  ['atm', 'Cash'],
  ['cash withdrawal', 'Cash'],
  ['cwdr', 'Cash'],
  ['debit', 'Debit Card'],
  ['dc', 'Debit Card'],
  ['credit', 'Credit Card'],
  ['cc', 'Credit Card'],
  ['check', 'Cheque'],
  ['chq', 'Cheque'],
  ['ecs', 'Auto-Debit / ECS'],
  ['auto-debit', 'Auto-Debit / ECS'],
  ['autodebit', 'Auto-Debit / ECS'],
  ['nach', 'Auto-Debit / ECS'],
  ['voucher', 'Voucher / Gift Card'],
  ['gift card', 'Voucher / Gift Card'],
  ['giftcard', 'Voucher / Gift Card'],
])

const GATEWAY_SET = new Set([
  'Google Pay',
  'PhonePe',
  'Paytm',
  'BHIM',
  'Amazon Pay',
  'WhatsApp Pay',
  'CRED',
  'MobiKwik',
  'Freecharge',
  'Navi',
  'Razorpay',
  'PayU',
  'Stripe',
  'PayPal',
  'Apple Pay',
])

const UPI_GATEWAYS = new Set([
  'Google Pay',
  'PhonePe',
  'Paytm',
  'BHIM',
  'Amazon Pay',
  'WhatsApp Pay',
  'CRED',
  'MobiKwik',
  'Freecharge',
  'Navi',
])

export function formatPaymentModeLabel(raw) {
  const clean = String(raw ?? '').trim()
  if (!clean || /^(?:[-–—]+|n\/?a|none|null|undefined)$/i.test(clean)) return 'Unspecified'
  const lower = clean.toLowerCase().replace(/\s+/g, ' ')
  return PAYMENT_MODE_ALIASES.get(lower) || clean
}

export function canonicalizePaymentMode(raw) {
  return formatPaymentModeLabel(raw)
}

/**
 * Classifies any expense or bank payment description into the unified 4-tier model.
 * Any gateway, UPI, Card, Net Banking, Bank Transfer, Wallet, EMI, or ECS is always Online.
 */
export function classifyPaymentMethod(rawMode = '', rawGateway = '', description = '') {
  const canonicalMode = canonicalizePaymentMode(rawMode)
  const cleanGatewayInput = String(rawGateway || '').trim()
  const canonicalGatewayInput = cleanGatewayInput ? canonicalizePaymentMode(cleanGatewayInput) : ''

  let gateway = GATEWAY_SET.has(canonicalMode)
    ? canonicalMode
    : (GATEWAY_SET.has(canonicalGatewayInput) ? canonicalGatewayInput : '')

  if (!gateway && description) {
    const desc = String(description)
    if (/\b(?:google\s*pay|g[\s-]*pay)\b/i.test(desc)) gateway = 'Google Pay'
    else if (/\bphone\s*pe\b/i.test(desc)) gateway = 'PhonePe'
    else if (/\bpaytm\b(?!\s*payments?\s*bank)/i.test(desc)) gateway = 'Paytm'
    else if (/\bbhim\b/i.test(desc)) gateway = 'BHIM'
    else if (/\bamazon\s*pay\b/i.test(desc)) gateway = 'Amazon Pay'
    else if (/\brazorpay\b/i.test(desc)) gateway = 'Razorpay'
    else if (/\bpayu\b/i.test(desc)) gateway = 'PayU'
    else if (/\bstripe\b/i.test(desc)) gateway = 'Stripe'
    else if (/\bpaypal\b/i.test(desc)) gateway = 'PayPal'
    else if (/\bapple\s*pay\b/i.test(desc)) gateway = 'Apple Pay'
    else if (/\bcred\b/i.test(desc)) gateway = 'CRED'
  }

  // Determine Online / Offline / Other / Unspecified and Rail
  if (canonicalMode === 'Cash') {
    return { mode: 'Offline', rail: 'Cash', gateway: '', canonicalMode: 'Cash', summary: 'Offline · Cash' }
  }
  if (canonicalMode === 'Cheque') {
    return { mode: 'Offline', rail: 'Cheque', gateway: '', canonicalMode: 'Cheque', summary: 'Offline · Cheque' }
  }
  if (canonicalMode === 'Voucher / Gift Card') {
    return { mode: 'Other', rail: 'Voucher / Gift Card', gateway, canonicalMode: 'Voucher / Gift Card', summary: 'Other · Voucher' }
  }
  if (canonicalMode === 'Unspecified' && !gateway) {
    return { mode: 'Unspecified', rail: '', gateway: '', canonicalMode: 'Unspecified', summary: '' }
  }

  if (gateway) {
    const rail = UPI_GATEWAYS.has(gateway)
      ? 'UPI'
      : gateway === 'Apple Pay'
      ? 'Card'
      : 'Wallet'
    return { mode: 'Online', rail, gateway, canonicalMode, summary: `Online · ${rail}` }
  }

  if (canonicalMode === 'Online/UPI') {
    return { mode: 'Online', rail: 'UPI', gateway: '', canonicalMode: 'Online/UPI', summary: 'Online · UPI' }
  }
  if (canonicalMode === 'Card' || canonicalMode === 'Debit Card' || canonicalMode === 'Credit Card') {
    return { mode: 'Online', rail: 'Card', gateway: '', canonicalMode, summary: 'Online · Card' }
  }
  if (canonicalMode === 'Net Banking') {
    return { mode: 'Online', rail: 'Net Banking', gateway: '', canonicalMode, summary: 'Online · Net Banking' }
  }
  if (['Bank Transfer', 'IMPS', 'NEFT', 'RTGS'].includes(canonicalMode)) {
    return { mode: 'Online', rail: 'Bank Transfer', gateway: '', canonicalMode, summary: 'Online · Transfer' }
  }
  if (canonicalMode === 'Auto-Debit / ECS') {
    return { mode: 'Online', rail: 'Auto-Debit / ECS', gateway: '', canonicalMode, summary: 'Online · Auto-Debit' }
  }
  if (canonicalMode === 'EMI') {
    return { mode: 'Online', rail: 'EMI', gateway: '', canonicalMode, summary: 'Online · EMI' }
  }
  if (canonicalMode === 'Wallet') {
    return { mode: 'Online', rail: 'Wallet', gateway: '', canonicalMode, summary: 'Online · Wallet' }
  }

  // Fallback inspection for any custom free-text payment mode
  if (/(upi|online|net\s*bank|bank|neft|rtgs|imps|card|debit|credit|wallet|emi|ecs|nach|razorpay|payu|stripe|paypal|gpay|phonepe|paytm)/i.test(canonicalMode)) {
    const rail = /card|debit|credit/i.test(canonicalMode) ? 'Card'
      : /net\s*bank/i.test(canonicalMode) ? 'Net Banking'
      : /neft|rtgs|imps|bank/i.test(canonicalMode) ? 'Bank Transfer'
      : /wallet/i.test(canonicalMode) ? 'Wallet'
      : 'UPI'
    return { mode: 'Online', rail, gateway: '', canonicalMode, summary: `Online · ${rail}` }
  }

  return { mode: 'Other', rail: canonicalMode, gateway: '', canonicalMode, summary: canonicalMode }
}

/**
 * Counts how many times each canonical payment mode appears across expense history.
 * Logical duplicates (e.g. "Online" + "Online/UPI", "GPay" + "Google Pay", "-" + "")
 * are merged into one count.
 */
export function countPaymentModes(expenses = []) {
  const counts = {}
  for (const e of expenses) {
    const mode = canonicalizePaymentMode(e?.paymentMode)
    counts[mode] = (counts[mode] || 0) + 1
  }
  return counts
}

/**
 * Returns deduplicated searchable AppSelect options with the user's most-used
 * payment modes pinned at the top (usage count in `meta`).
 */
export function buildRankedPaymentModeOptions(usageCounts = {}, extraModes = [], currentValue = '') {
  const canonicalOrder = []
  const seenLower = new Set()
  const addUnique = (val) => {
    const raw = String(val ?? '').trim()
    if (!raw) return
    const clean = canonicalizePaymentMode(raw)
    const key = clean.toLowerCase()
    if (seenLower.has(key)) return
    seenLower.add(key)
    canonicalOrder.push(clean)
  }

  PAYMENT_MODE_CATALOG.forEach(addUnique)
  extraModes.forEach(addUnique)
  Object.keys(usageCounts || {}).forEach(addUnique)
  if (currentValue) addUnique(currentValue)

  const countFor = (label) => {
    if (!usageCounts || typeof usageCounts !== 'object') return 0
    const lower = label.toLowerCase()
    let sum = 0
    for (const [k, v] of Object.entries(usageCounts)) {
      if (canonicalizePaymentMode(k).toLowerCase() === lower) sum += Number(v) || 0
    }
    return sum
  }

  const orderIndex = new Map(canonicalOrder.map((label, idx) => [label, idx]))
  return canonicalOrder
    .map((label) => ({ label, count: countFor(label), idx: orderIndex.get(label) }))
    .sort((a, b) => {
      if (a.count > 0 || b.count > 0) {
        if (b.count !== a.count) return b.count - a.count
      }
      return a.idx - b.idx
    })
    .map((item) => ({
      value: item.label,
      label: item.label,
      ...(item.count > 0 ? { meta: item.count } : {}),
    }))
}
