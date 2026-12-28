import {
  formatINR,
  monthKey,
  normalizeLendingKind,
  safeAmount,
  toValidDate,
} from './overviewStats.js'
import { normalizeBankDescription } from './bankDescriptionNormalizer.js'
import { detectPaymentApp, isPaymentGatewayName, resolveRealBankName } from './bankStatementParsers.js'
import { formatPaymentModeLabel, classifyPaymentMethod } from './paymentModes.js'

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] // Mon -> Sun

const LENDING_LABELS = {
  LEND: 'Loan Given',
  BORROW: 'Borrowed',
  THEY_RETURN: 'Received Return',
  I_RETURN: 'I Returned',
  FORGIVE: 'Forgiven',
}

export const DRAWER_PERIOD_OPTIONS = [
  { id: 'allTime', label: 'All time' },
  { id: 'today', label: 'Today' },
  { id: 'week', label: '7d' },
  { id: 'last30', label: '30d' },
  { id: 'thisMonth', label: 'This mo' },
  { id: 'lastMonth', label: 'Last mo' },
  { id: 'thisYear', label: 'This yr' },
  { id: 'month', label: 'Month' },
  { id: 'custom', label: 'Custom' },
]

export const DRAWER_SORT_OPTIONS = [
  { id: 'newest', label: 'Newest' },
  { id: 'oldest', label: 'Oldest' },
  { id: 'highest', label: 'Highest' },
  { id: 'lowest', label: 'Lowest' },
]

export const AMOUNT_TIERS = [
  { id: 'under500', label: 'Under ₹500', min: 0, max: 500 },
  { id: '500to2k', label: '₹500–₹2k', min: 500, max: 2000 },
  { id: '2kto10k', label: '₹2k–₹10k', min: 2000, max: 10000 },
  { id: '10kplus', label: '₹10k+', min: 10000, max: Infinity },
]

export const DRAWER_BREAKDOWN_MODES = {
  expense: [
    { id: 'category', label: 'Category' },
    { id: 'recipient', label: 'Person' },
    { id: 'paymentType', label: 'Online/Offline' },
    { id: 'paymentRail', label: 'Rail' },
    { id: 'paymentMode', label: 'Mode' },
    { id: 'detail', label: 'Item' },
    { id: 'month', label: 'Month' },
    { id: 'weekday', label: 'Day' },
    { id: 'tier', label: 'Size' },
  ],
  lending: [
    { id: 'person', label: 'Person' },
    { id: 'type', label: 'Type' },
    { id: 'status', label: 'Status' },
    { id: 'month', label: 'Month' },
    { id: 'weekday', label: 'Day' },
    { id: 'tier', label: 'Size' },
  ],
  bank: [
    { id: 'bank', label: 'Bank' },
    { id: 'gateway', label: 'Gateway' },
    { id: 'channel', label: 'Channel' },
    { id: 'merchant', label: 'Merchant' },
    { id: 'flow', label: 'Flow' },
    { id: 'month', label: 'Month' },
    { id: 'weekday', label: 'Day' },
    { id: 'tier', label: 'Size' },
  ],
}

const bankMetaCache = new WeakMap()

export function resolveBankDisplay(record) {
  const rawBank = String(record?.bank || '').trim()
  const desc = String(record?.description || record?.narration || '').trim()
  if (rawBank && !isPaymentGatewayName(rawBank)) return rawBank
  return resolveRealBankName(rawBank, desc, 'Unassigned Bank')
}

function getBankMeta(record) {
  if (record && typeof record === 'object' && bankMetaCache.has(record)) {
    return bankMetaCache.get(record)
  }
  const desc = String(record?.description || record?.narration || '').trim()
  const norm = normalizeBankDescription(desc)
  const rawChannel = String(norm?.channel || '').trim().toUpperCase()
  const channel = !rawChannel || rawChannel === 'GENERIC' ? 'Other' : rawChannel
  const rawMerchant = String(norm?.merchant || '').replace(/\s+/g, ' ').trim()
  const merchant = rawMerchant
    ? rawMerchant
        .split(' ')
        .slice(0, 4)
        .map((w) => (w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
        .join(' ')
    : (desc ? desc.slice(0, 28) : 'Unknown')
  const rawGateway = String(record?.gateway || record?.paymentApp || detectPaymentApp(record?.bank || '') || detectPaymentApp(desc) || '').trim()
  const gateway = rawGateway || 'Direct Bank'
  const bank = resolveBankDisplay(record)
  const meta = { channel, merchant, gateway, bank }
  if (record && typeof record === 'object') bankMetaCache.set(record, meta)
  return meta
}

function splitRecipients(forWhom) {
  const raw = String(forWhom || '').trim()
  if (!raw) return ['Self']
  const parts = raw.includes('|||')
    ? raw.split('|||').map((p) => p.trim()).filter(Boolean)
    : [raw]
  return parts.length ? parts : ['Self']
}

function formatDateShort(item) {
  const d = toValidDate(item)
  if (!d) return ''
  return `${d.getDate()} ${SHORT_MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

function monthLabelFromKey(key) {
  const [y, m] = String(key || '').split('-').map(Number)
  if (!y || !m || m < 1 || m > 12) return key || ''
  return `${SHORT_MONTHS[m - 1]} ${y}`
}

function countLabel(n, singular = 'entry', plural = 'entries') {
  return `${n.toLocaleString('en-IN')} ${n === 1 ? singular : plural}`
}

function tierForAmount(amount) {
  const amt = Math.max(0, amount)
  return AMOUNT_TIERS.find((t) => amt >= t.min && amt < t.max) || AMOUNT_TIERS[0]
}

function tierLabel(id) {
  return AMOUNT_TIERS.find((t) => t.id === id)?.label || id
}

function weekdayLabel(idx) {
  const n = Number(idx)
  return Number.isInteger(n) && n >= 0 && n <= 6 ? WEEKDAY_NAMES[n] : String(idx)
}

function recordAmount(mode, item) {
  if (mode === 'bank') {
    return Math.max(0, safeAmount(item?.credit), safeAmount(item?.debit))
  }
  return Math.max(0, safeAmount(item?.amount))
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

function endOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999).getTime()
}

function parseYmdStart(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '').trim())
  if (!m) return null
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0).getTime()
}

function parseYmdEnd(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '').trim())
  if (!m) return null
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999).getTime()
}

function resolvePeriodBounds(filters, now = new Date()) {
  const period = filters?.period || 'allTime'
  if (period === 'allTime') return null
  if (period === 'today') {
    return { start: startOfDay(now), end: endOfDay(now), label: formatDateShort(now) }
  }
  if (period === 'week') {
    const startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)
    return { start: startOfDay(startDate), end: endOfDay(now), label: 'Last 7 days' }
  }
  if (period === 'last30') {
    const startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29)
    return { start: startOfDay(startDate), end: endOfDay(now), label: 'Last 30 days' }
  }
  if (period === 'thisMonth') {
    const startDate = new Date(now.getFullYear(), now.getMonth(), 1)
    const endDate = new Date(now.getFullYear(), now.getMonth() + 1, 0)
    return { start: startOfDay(startDate), end: endOfDay(endDate), label: monthLabelFromKey(monthKey(now)) }
  }
  if (period === 'lastMonth') {
    const startDate = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    const endDate = new Date(now.getFullYear(), now.getMonth(), 0)
    return { start: startOfDay(startDate), end: endOfDay(endDate), label: monthLabelFromKey(monthKey(startDate)) }
  }
  if (period === 'thisYear') {
    const startDate = new Date(now.getFullYear(), 0, 1)
    const endDate = new Date(now.getFullYear(), 11, 31)
    return { start: startOfDay(startDate), end: endOfDay(endDate), label: String(now.getFullYear()) }
  }
  if (period === 'month' && filters.monthKey) {
    const [y, m] = String(filters.monthKey).split('-').map(Number)
    if (y && m >= 1 && m <= 12) {
      const startDate = new Date(y, m - 1, 1)
      const endDate = new Date(y, m, 0)
      return { start: startOfDay(startDate), end: endOfDay(endDate), label: monthLabelFromKey(filters.monthKey) }
    }
    return null
  }
  if (period === 'custom') {
    const start = parseYmdStart(filters.startDate)
    const end = parseYmdEnd(filters.endDate)
    if (start === null && end === null) return null
    const label = filters.startDate && filters.endDate
      ? `${filters.startDate} to ${filters.endDate}`
      : filters.startDate
      ? `From ${filters.startDate}`
      : `Until ${filters.endDate}`
    return { start, end, label }
  }
  return null
}

function computePersonStatusMap(records) {
  const balances = new Map()
  for (const r of records) {
    const amt = Math.max(0, safeAmount(r?.amount))
    if (!amt) continue
    const key = (String(r?.person || '').trim() || 'Unknown').toLowerCase()
    const kind = normalizeLendingKind(r?.type || r?.label)
    const prev = balances.get(key) || 0
    if (kind === 'LEND' || kind === 'I_RETURN') balances.set(key, prev + amt)
    else if (kind === 'BORROW' || kind === 'THEY_RETURN' || kind === 'FORGIVE') balances.set(key, prev - amt)
  }
  const statusMap = new Map()
  for (const [key, net] of balances.entries()) {
    statusMap.set(key, net > 0.5 ? 'receivable' : net < -0.5 ? 'payable' : 'settled')
  }
  return statusMap
}

function statusLabel(status) {
  if (status === 'receivable') return 'They owe you'
  if (status === 'payable') return 'You owe'
  if (status === 'settled') return 'Settled'
  return status
}

export function createInitialDrawerFilters(mode, query = {}, now = new Date()) {
  const init = query?.initialFilters || {}
  const kind = query?.kind || ''
  const defaultBreakdown = mode === 'bank'
    ? 'bank'
    : mode === 'lending'
    ? (kind === 'person' || kind === 'month' ? 'type' : 'person')
    : (kind === 'category' ? 'recipient' : 'category')

  let period = init.period || 'allTime'
  let targetMonthKey = init.monthKey || ''
  let categories = Array.isArray(init.categories) ? [...init.categories] : []
  let recipients = Array.isArray(init.recipients) ? [...init.recipients] : []
  let paymentTypes = Array.isArray(init.paymentTypes) ? [...init.paymentTypes] : []
  let paymentRails = Array.isArray(init.paymentRails) ? [...init.paymentRails] : []
  let paymentModes = Array.isArray(init.paymentModes) ? [...init.paymentModes] : []
  let persons = Array.isArray(init.persons) ? [...init.persons] : []
  let types = Array.isArray(init.types) ? [...init.types] : []
  let banks = Array.isArray(init.banks) ? [...init.banks] : []
  let gateways = Array.isArray(init.gateways) ? [...init.gateways] : []
  let channels = Array.isArray(init.channels) ? [...init.channels] : []
  let merchants = Array.isArray(init.merchants) ? [...init.merchants] : []
  let bankFlow = init.bankFlow || 'all'

  if (mode === 'expense') {
    if (kind === 'today' && !init.period) period = 'today'
    if (kind === 'month' && !init.period) {
      period = 'month'
      targetMonthKey = query.monthKey || monthKey(now)
    }
    if (kind === 'category') {
      if (query.category && !categories.length) categories = [String(query.category).trim() || 'Uncategorized']
      if (query.monthKey && !init.period) {
        period = 'month'
        targetMonthKey = query.monthKey
      }
    }
  } else if (mode === 'lending') {
    if (kind === 'person' && query.person && !persons.length) {
      persons = [String(query.person).trim()]
    }
    if (kind === 'month' && !init.period) {
      period = 'month'
      targetMonthKey = query.monthKey || monthKey(now)
    }
    if (kind === 'receivable' && !types.length) {
      types = ['LEND', 'THEY_RETURN', 'FORGIVE']
    }
    if (kind === 'payable' && !types.length) {
      types = ['BORROW', 'I_RETURN']
    }
  } else if (mode === 'bank') {
    if (kind === 'credit' && bankFlow === 'all') bankFlow = 'credit'
    if (kind === 'debit' && bankFlow === 'all') bankFlow = 'debit'
  }

  return {
    query: String(init.query || ''),
    period,
    monthKey: targetMonthKey,
    startDate: String(init.startDate || ''),
    endDate: String(init.endDate || ''),
    minAmount: init.minAmount !== undefined ? String(init.minAmount) : '',
    maxAmount: init.maxAmount !== undefined ? String(init.maxAmount) : '',
    categories,
    recipients,
    paymentTypes,
    paymentRails,
    paymentModes,
    details: Array.isArray(init.details) ? [...init.details] : [],
    hasAttachment: init.hasAttachment || 'all', // 'all' | 'yes' | 'no'
    persons,
    types,
    balanceStatus: init.balanceStatus || 'all', // 'all' | 'receivable' | 'payable' | 'settled'
    contactFilter: init.contactFilter || 'all', // 'all' | 'with' | 'missing'
    banks,
    gateways,
    channels,
    merchants,
    bankFlow, // 'all' | 'credit' | 'debit'
    weekdays: Array.isArray(init.weekdays) ? [...init.weekdays] : [],
    tiers: Array.isArray(init.tiers) ? [...init.tiers] : [],
    sortBy: init.sortBy || 'newest',
    breakdownBy: init.breakdownBy || defaultBreakdown,
    limit: 25,
    showAllBreakdown: false,
  }
}

export function extractDrawerFacets(mode, records = []) {
  const monthSet = new Map()
  const addMonth = (item) => {
    const d = toValidDate(item)
    if (!d) return
    const key = monthKey(d)
    monthSet.set(key, (monthSet.get(key) || 0) + 1)
  }

  const sortByCountThenName = (map) => [...map.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([value, count]) => ({ value, label: value, count }))

  const buildMonths = () => [...monthSet.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([value, count]) => ({ value, label: monthLabelFromKey(value), count }))

  if (mode === 'expense') {
    const cats = new Map()
    const recs = new Map()
    const types = new Map()
    const rails = new Map()
    const modes = new Map()
    let hasAttachments = false
    for (const item of records) {
      addMonth(item)
      const cat = String(item?.category || '').trim() || 'Uncategorized'
      cats.set(cat, (cats.get(cat) || 0) + 1)
      for (const r of splitRecipients(item?.forWhom)) {
        recs.set(r, (recs.get(r) || 0) + 1)
      }
      const cls = classifyPaymentMethod(item?.paymentMode, item?.gateway, item?.details)
      types.set(cls.mode, (types.get(cls.mode) || 0) + 1)
      const railLabel = cls.rail || 'Unspecified'
      rails.set(railLabel, (rails.get(railLabel) || 0) + 1)
      modes.set(cls.canonicalMode, (modes.get(cls.canonicalMode) || 0) + 1)
      if (item?.hasAttachment || item?.fileData || item?.receipt) hasAttachments = true
    }
    return {
      categories: sortByCountThenName(cats),
      recipients: sortByCountThenName(recs),
      paymentTypes: sortByCountThenName(types),
      paymentRails: sortByCountThenName(rails),
      paymentModes: sortByCountThenName(modes),
      hasAttachments,
      months: buildMonths(),
    }
  }

  if (mode === 'lending') {
    const persons = new Map()
    const types = new Map()
    let hasContacts = false
    let hasAttachments = false
    for (const item of records) {
      addMonth(item)
      const person = String(item?.person || '').trim() || 'Unknown'
      persons.set(person, (persons.get(person) || 0) + 1)
      const k = normalizeLendingKind(item?.type || item?.label)
      types.set(k, (types.get(k) || 0) + 1)
      if (item?.mobileNo || item?.phone || item?.email) hasContacts = true
      if (item?.hasAttachment || item?.fileData || item?.receipt) hasAttachments = true
    }
    return {
      persons: sortByCountThenName(persons),
      types: [...types.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([value, count]) => ({ value, label: LENDING_LABELS[value] || value, count })),
      hasContacts,
      hasAttachments,
      months: buildMonths(),
    }
  }

  const banks = new Map()
  const gateways = new Map()
  const channels = new Map()
  const merchants = new Map()
  for (const item of records) {
    addMonth(item)
    const meta = getBankMeta(item)
    banks.set(meta.bank, (banks.get(meta.bank) || 0) + 1)
    gateways.set(meta.gateway, (gateways.get(meta.gateway) || 0) + 1)
    channels.set(meta.channel, (channels.get(meta.channel) || 0) + 1)
    merchants.set(meta.merchant, (merchants.get(meta.merchant) || 0) + 1)
  }
  return {
    banks: sortByCountThenName(banks),
    gateways: sortByCountThenName(gateways),
    channels: sortByCountThenName(channels),
    merchants: sortByCountThenName(merchants).slice(0, 20),
    months: buildMonths(),
  }
}

export function filterAndSortDrawerRecords(mode, records = [], filters = {}, now = new Date()) {
  const bounds = resolvePeriodBounds(filters, now)
  const queryTokens = String(filters.query || '').trim().toLowerCase().split(/\s+/).filter(Boolean)
  const minAmt = filters.minAmount !== '' && filters.minAmount !== undefined ? Number(filters.minAmount) : null
  const maxAmt = filters.maxAmount !== '' && filters.maxAmount !== undefined ? Number(filters.maxAmount) : null
  const hasMin = minAmt !== null && Number.isFinite(minAmt) && minAmt >= 0
  const hasMax = maxAmt !== null && Number.isFinite(maxAmt) && maxAmt >= 0
  const weekdaySet = filters.weekdays?.length ? new Set(filters.weekdays.map(Number)) : null
  const tierSet = filters.tiers?.length ? new Set(filters.tiers) : null

  const catSet = filters.categories?.length ? new Set(filters.categories.map((v) => v.toLowerCase())) : null
  const recSet = filters.recipients?.length ? new Set(filters.recipients.map((v) => v.toLowerCase())) : null
  const pTypeSet = filters.paymentTypes?.length ? new Set(filters.paymentTypes.map((v) => v.toLowerCase())) : null
  const pRailSet = filters.paymentRails?.length ? new Set(filters.paymentRails.map((v) => v.toLowerCase())) : null
  const modeSet = filters.paymentModes?.length ? new Set(filters.paymentModes.map((v) => v.toLowerCase())) : null
  const detailSet = filters.details?.length ? new Set(filters.details.map((v) => v.toLowerCase())) : null

  const personSet = filters.persons?.length ? new Set(filters.persons.map((v) => v.toLowerCase())) : null
  const typeSet = filters.types?.length ? new Set(filters.types) : null
  const statusMap = mode === 'lending' && filters.balanceStatus && filters.balanceStatus !== 'all'
    ? computePersonStatusMap(records)
    : null

  const bankSet = filters.banks?.length ? new Set(filters.banks.map((v) => v.toLowerCase())) : null
  const gatewaySet = filters.gateways?.length ? new Set(filters.gateways.map((v) => v.toLowerCase())) : null
  const channelSet = filters.channels?.length ? new Set(filters.channels.map((v) => v.toLowerCase())) : null
  const merchantSet = filters.merchants?.length ? new Set(filters.merchants.map((v) => v.toLowerCase())) : null
  const flow = filters.bankFlow || 'all'

  const matched = records.filter((item) => {
    const dt = toValidDate(item)
    const ts = dt ? dt.getTime() : null
    if (bounds) {
      if (ts === null) return false
      if (bounds.start !== null && ts < bounds.start) return false
      if (bounds.end !== null && ts > bounds.end) return false
    }
    if (weekdaySet) {
      if (!dt || !weekdaySet.has(dt.getDay())) return false
    }

    const amt = recordAmount(mode, item)
    if (hasMin && amt < minAmt) return false
    if (hasMax && amt > maxAmt) return false
    if (tierSet && !tierSet.has(tierForAmount(amt).id)) return false

    if (mode === 'expense') {
      if (catSet && !catSet.has((String(item?.category || '').trim() || 'Uncategorized').toLowerCase())) return false
      if (recSet) {
        const list = splitRecipients(item?.forWhom).map((r) => r.toLowerCase())
        if (!list.some((r) => recSet.has(r))) return false
      }
      if (pTypeSet || pRailSet || modeSet) {
        const cls = classifyPaymentMethod(item?.paymentMode, item?.gateway, item?.details)
        if (pTypeSet && !pTypeSet.has(cls.mode.toLowerCase())) return false
        if (pRailSet && !pRailSet.has((cls.rail || 'Unspecified').toLowerCase())) return false
        if (modeSet && !modeSet.has(cls.canonicalMode.toLowerCase())) return false
      }
      if (detailSet) {
        const dLabel = (String(item?.details || '').trim() || 'Unspecified').toLowerCase()
        if (!detailSet.has(dLabel)) return false
      }
      if (filters.hasAttachment === 'yes' && !(item?.hasAttachment || item?.fileData || item?.receipt)) return false
      if (filters.hasAttachment === 'no' && (item?.hasAttachment || item?.fileData || item?.receipt)) return false
      if (queryTokens.length) {
        const hay = `${item?.category || ''} ${item?.forWhom || ''} ${item?.details || ''} ${item?.paymentMode || ''} ${item?.remarks || ''} ${amt} ${formatDateShort(item)}`.toLowerCase()
        if (!queryTokens.every((t) => hay.includes(t))) return false
      }
      return true
    }

    if (mode === 'lending') {
      const person = (String(item?.person || '').trim() || 'Unknown').toLowerCase()
      const kind = normalizeLendingKind(item?.type || item?.label)
      if (personSet && !personSet.has(person)) return false
      if (typeSet && !typeSet.has(kind)) return false
      if (statusMap && statusMap.get(person) !== filters.balanceStatus) return false
      const hasContact = Boolean(item?.mobileNo || item?.phone || item?.email)
      if (filters.contactFilter === 'with' && !hasContact) return false
      if (filters.contactFilter === 'missing' && hasContact) return false
      if (filters.hasAttachment === 'yes' && !(item?.hasAttachment || item?.fileData || item?.receipt)) return false
      if (filters.hasAttachment === 'no' && (item?.hasAttachment || item?.fileData || item?.receipt)) return false
      if (queryTokens.length) {
        const hay = `${item?.person || ''} ${item?.type || ''} ${LENDING_LABELS[kind] || ''} ${item?.remarks || ''} ${item?.mobileNo || item?.phone || ''} ${item?.email || ''} ${amt} ${formatDateShort(item)}`.toLowerCase()
        if (!queryTokens.every((t) => hay.includes(t))) return false
      }
      return true
    }

    const credit = Math.max(0, safeAmount(item?.credit))
    const debit = Math.max(0, safeAmount(item?.debit))
    if (flow === 'credit' && credit <= 0) return false
    if (flow === 'debit' && debit <= 0) return false
    if (bankSet || gatewaySet || channelSet || merchantSet) {
      const meta = getBankMeta(item)
      if (bankSet && !bankSet.has(meta.bank.toLowerCase())) return false
      if (gatewaySet && !gatewaySet.has(meta.gateway.toLowerCase())) return false
      if (channelSet && !channelSet.has(meta.channel.toLowerCase())) return false
      if (merchantSet && !merchantSet.has(meta.merchant.toLowerCase())) return false
    }
    if (queryTokens.length) {
      const hay = `${item?.description || item?.narration || ''} ${item?.bank || ''} ${credit} ${debit} ${item?.balance || ''} ${formatDateShort(item)}`.toLowerCase()
      if (!queryTokens.every((t) => hay.includes(t))) return false
    }
    return true
  })

  const sortBy = filters.sortBy || 'newest'
  matched.sort((a, b) => {
    if (sortBy === 'oldest') {
      return (toValidDate(a)?.getTime() ?? 0) - (toValidDate(b)?.getTime() ?? 0)
    }
    if (sortBy === 'highest') {
      return recordAmount(mode, b) - recordAmount(mode, a)
    }
    if (sortBy === 'lowest') {
      return recordAmount(mode, a) - recordAmount(mode, b)
    }
    return (toValidDate(b)?.getTime() ?? 0) - (toValidDate(a)?.getTime() ?? 0)
  })
  return matched
}

export function getActiveDrawerFilterChips(mode, filters = {}, now = new Date()) {
  const chips = []
  if (filters.query?.trim()) {
    chips.push({ id: 'query', label: `“${filters.query.trim()}”`, patch: { query: '' } })
  }
  const bounds = resolvePeriodBounds(filters, now)
  if (bounds?.label) {
    chips.push({ id: 'period', label: bounds.label, patch: { period: 'allTime', monthKey: '', startDate: '', endDate: '' } })
  }
  if (filters.minAmount !== '' && filters.minAmount !== undefined) {
    chips.push({ id: 'minAmount', label: `Min ₹${filters.minAmount}`, patch: { minAmount: '' } })
  }
  if (filters.maxAmount !== '' && filters.maxAmount !== undefined) {
    chips.push({ id: 'maxAmount', label: `Max ₹${filters.maxAmount}`, patch: { maxAmount: '' } })
  }

  const pushArray = (key, prefix = '', labelFn = (v) => v) => {
    const arr = Array.isArray(filters[key]) ? filters[key] : []
    for (const value of arr) {
      chips.push({
        id: `${key}:${value}`,
        label: prefix ? `${prefix}: ${labelFn(value)}` : labelFn(value),
        patch: { [key]: arr.filter((v) => v !== value) },
      })
    }
  }

  if (mode === 'expense') {
    pushArray('categories', 'Category')
    pushArray('recipients', 'Person')
    pushArray('paymentTypes', 'Type')
    pushArray('paymentRails', 'Rail')
    pushArray('paymentModes', 'Mode')
    pushArray('details', 'Item')
    if (filters.hasAttachment === 'yes') chips.push({ id: 'att', label: 'With receipt', patch: { hasAttachment: 'all' } })
    if (filters.hasAttachment === 'no') chips.push({ id: 'att', label: 'No receipt', patch: { hasAttachment: 'all' } })
  } else if (mode === 'lending') {
    pushArray('persons', 'Person')
    pushArray('types', '', (v) => LENDING_LABELS[v] || v)
    if (filters.balanceStatus && filters.balanceStatus !== 'all') {
      chips.push({ id: 'balanceStatus', label: statusLabel(filters.balanceStatus), patch: { balanceStatus: 'all' } })
    }
    if (filters.contactFilter === 'with') chips.push({ id: 'contact', label: 'Has contact', patch: { contactFilter: 'all' } })
    if (filters.contactFilter === 'missing') chips.push({ id: 'contact', label: 'No contact', patch: { contactFilter: 'all' } })
    if (filters.hasAttachment === 'yes') chips.push({ id: 'att', label: 'With receipt', patch: { hasAttachment: 'all' } })
    if (filters.hasAttachment === 'no') chips.push({ id: 'att', label: 'No receipt', patch: { hasAttachment: 'all' } })
  } else if (mode === 'bank') {
    if (filters.bankFlow === 'credit') chips.push({ id: 'flow', label: 'Credits only', patch: { bankFlow: 'all' } })
    if (filters.bankFlow === 'debit') chips.push({ id: 'flow', label: 'Debits only', patch: { bankFlow: 'all' } })
    pushArray('banks', 'Bank')
    pushArray('gateways', 'Gateway')
    pushArray('channels', 'Channel')
    pushArray('merchants', 'Merchant')
  }

  pushArray('weekdays', 'Day', weekdayLabel)
  pushArray('tiers', 'Size', tierLabel)
  return chips
}

export function countActiveDrawerFilters(mode, filters = {}, now = new Date()) {
  return getActiveDrawerFilterChips(mode, filters, now).length
}

function toggleArrayValue(arr, value) {
  const list = Array.isArray(arr) ? arr : []
  return list.some((v) => String(v) === String(value))
    ? list.filter((v) => String(v) !== String(value))
    : [...list, value]
}

export function applyDrawerBreakdownToggle(mode, filters, toggle) {
  if (!toggle || toggle.type !== 'toggleFilter') return filters
  const { key, value } = toggle
  if (key === 'monthKey') {
    const active = filters.period === 'month' && filters.monthKey === value
    return active
      ? { ...filters, period: 'allTime', monthKey: '', limit: 25 }
      : { ...filters, period: 'month', monthKey: value, startDate: '', endDate: '', limit: 25 }
  }
  if (key === 'bankFlow') {
    return { ...filters, bankFlow: filters.bankFlow === value ? 'all' : value, limit: 25 }
  }
  if (key === 'balanceStatus') {
    return { ...filters, balanceStatus: filters.balanceStatus === value ? 'all' : value, limit: 25 }
  }
  return { ...filters, [key]: toggleArrayValue(filters[key], value), limit: 25 }
}

export function clearAllDrawerFilters(mode, filters = {}) {
  return {
    ...filters,
    query: '',
    period: 'allTime',
    monthKey: '',
    startDate: '',
    endDate: '',
    minAmount: '',
    maxAmount: '',
    categories: [],
    recipients: [],
    paymentModes: [],
    details: [],
    hasAttachment: 'all',
    persons: [],
    types: [],
    balanceStatus: 'all',
    contactFilter: 'all',
    banks: [],
    channels: [],
    merchants: [],
    bankFlow: 'all',
    weekdays: [],
    tiers: [],
    limit: 25,
    showAllBreakdown: false,
  }
}

function buildGroupBars(entries, { totalAmount, maxAbs = null, activeSet = null, actionFor, toneFor, sortMode = 'value' }) {
  const ordered = [...entries]
  if (sortMode === 'value') {
    ordered.sort((a, b) => Math.abs(b.sortValue ?? b.value) - Math.abs(a.sortValue ?? a.value))
  }
  const peak = maxAbs !== null ? maxAbs : Math.max(0, ...ordered.map((e) => Math.abs(e.value)))
  return ordered.map((e) => ({
    key: String(e.key),
    label: e.label,
    meta: e.meta,
    count: Number(e.count) || 0,
    rawValue: Number(e.value) || 0,
    valueText: e.valueText,
    pct: totalAmount > 0 && e.pctValue !== undefined ? Math.round((e.pctValue / totalAmount) * 100) : e.pct,
    barPct: peak > 0 && Math.abs(e.value) > 0 ? Math.max(4, Math.round((Math.abs(e.value) / peak) * 100)) : 0,
    tone: toneFor ? toneFor(e) : (e.tone || 'neutral'),
    active: activeSet ? activeSet.has(String(e.key)) : false,
    action: actionFor ? actionFor(e) : null,
  }))
}

function computeMedian(values) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

function resolveDrawerTitle(mode, kind, filters, bounds, fallbackTitle = '') {
  if (bounds?.label) {
    if (mode === 'expense') return `${bounds.label} spending`
    if (mode === 'lending') return kind === 'person' && filters.persons.length === 1 ? `${filters.persons[0]} · ${bounds.label}` : `${bounds.label} lending`
    return `${bounds.label} bank activity`
  }
  if (mode === 'expense') {
    if (filters.categories.length === 1 && !filters.recipients.length) return filters.categories[0]
    if (filters.recipients.length === 1 && !filters.categories.length) return `${filters.recipients[0]} expenses`
    if (kind === 'transactions') return 'Filtered transactions'
    return fallbackTitle || 'All-time spending'
  }
  if (mode === 'lending') {
    if (filters.persons.length === 1) return filters.persons[0]
    if (kind === 'receivable') return 'To receive'
    if (kind === 'payable') return 'To repay'
    return fallbackTitle || 'Lending summary'
  }
  if (filters.bankFlow === 'credit') return 'Money in'
  if (filters.bankFlow === 'debit') return 'Money out'
  if (kind === 'count') return 'Bank transactions'
  return fallbackTitle || 'Net movement'
}

export function buildDynamicStatDetail(mode, kind, allRecords = [], filters = {}, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date()
  const facets = extractDrawerFacets(mode, allRecords)
  const matched = filterAndSortDrawerRecords(mode, allRecords, filters, now)
  const bounds = resolvePeriodBounds(filters, now)
  const chips = getActiveDrawerFilterChips(mode, filters, now)
  const limit = Math.max(25, Number(filters.limit) || 25)
  const breakdownBy = filters.breakdownBy || DRAWER_BREAKDOWN_MODES[mode]?.[0]?.id || 'category'
  const breakdownLimit = filters.showAllBreakdown ? Infinity : 8

  const activeDaySet = new Set()
  const activeMonthSet = new Set()
  const amounts = []

  if (mode === 'expense') {
    let total = 0
    let largest = 0
    let receiptCount = 0
    let allTotal = 0
    for (const e of allRecords) allTotal += Math.max(0, safeAmount(e?.amount))

    for (const e of matched) {
      const amt = Math.max(0, safeAmount(e?.amount))
      total += amt
      amounts.push(amt)
      if (amt > largest) largest = amt
      if (e?.hasAttachment || e?.fileData || e?.receipt) receiptCount += 1
      const d = toValidDate(e)
      if (d) {
        activeDaySet.add(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`)
        activeMonthSet.add(monthKey(d))
      }
    }

    const count = matched.length
    const avg = count > 0 ? total / count : 0
    const median = computeMedian(amounts)
    const isCurrentMonth = filters.period === 'thisMonth' || (filters.period === 'month' && filters.monthKey === monthKey(now))
    const metrics = [
      { label: 'Entries', value: count.toLocaleString('en-IN') },
      { label: 'Average', value: formatINR(avg) },
      { label: 'Largest', value: formatINR(largest) },
    ]
    if (isCurrentMonth) {
      metrics.push({ label: 'Daily avg', value: formatINR(total / Math.max(1, now.getDate())) })
    } else if (activeMonthSet.size > 1) {
      metrics.push({ label: 'Monthly avg', value: formatINR(total / activeMonthSet.size) })
    } else {
      metrics.push({ label: 'Median', value: formatINR(median) })
    }

    const insights = []
    if (count > 0) {
      insights.push(`${countLabel(activeDaySet.size, 'active day', 'active days')}`)
      if (allTotal > 0 && count !== allRecords.length) {
        insights.push(`${Math.round((total / allTotal) * 100)}% of all spending`)
      }
      if (receiptCount > 0) insights.push(`${countLabel(receiptCount, 'receipt', 'receipts')}`)
      if (isCurrentMonth || activeMonthSet.size > 1) insights.push(`Median ${formatINR(median)}`)
    }

    // Group breakdown dynamically
    const map = new Map()
    const bump = (key, label, amt) => {
      const prev = map.get(key) || { key, label, value: 0, count: 0 }
      prev.value += amt
      prev.count += 1
      map.set(key, prev)
    }

    for (const e of matched) {
      const amt = Math.max(0, safeAmount(e?.amount))
      if (breakdownBy === 'recipient') {
        const recipients = splitRecipients(e?.forWhom)
        const share = recipients.length > 0 ? amt / recipients.length : amt
        for (const r of recipients) bump(r, r, share)
      } else if (breakdownBy === 'paymentType') {
        const cls = classifyPaymentMethod(e?.paymentMode, e?.gateway, e?.details)
        bump(cls.mode, cls.mode, amt)
      } else if (breakdownBy === 'paymentRail') {
        const cls = classifyPaymentMethod(e?.paymentMode, e?.gateway, e?.details)
        const railLabel = cls.rail || 'Unspecified'
        bump(railLabel, railLabel, amt)
      } else if (breakdownBy === 'paymentMode') {
        const pm = formatPaymentModeLabel(e?.paymentMode)
        bump(pm, pm, amt)
      } else if (breakdownBy === 'detail') {
        const itemLabel = String(e?.details || '').trim() || 'Unspecified'
        bump(itemLabel, itemLabel, amt)
      } else if (breakdownBy === 'month') {
        const d = toValidDate(e)
        if (d) {
          const mk = monthKey(d)
          bump(mk, monthLabelFromKey(mk), amt)
        }
      } else if (breakdownBy === 'weekday') {
        const d = toValidDate(e)
        if (d) bump(String(d.getDay()), WEEKDAY_NAMES[d.getDay()], amt)
      } else if (breakdownBy === 'tier') {
        const t = tierForAmount(amt)
        bump(t.id, t.label, amt)
      } else {
        const cat = String(e?.category || '').trim() || 'Uncategorized'
        bump(cat, cat, amt)
      }
    }

    let rawEntries = [...map.values()].map((e) => ({
      ...e,
      meta: countLabel(e.count),
      valueText: formatINR(e.value),
      pctValue: e.value,
    }))
    let sortMode = 'value'
    if (breakdownBy === 'month') {
      rawEntries.sort((a, b) => b.key.localeCompare(a.key))
      sortMode = 'keep'
    } else if (breakdownBy === 'weekday') {
      rawEntries.sort((a, b) => WEEKDAY_ORDER.indexOf(Number(a.key)) - WEEKDAY_ORDER.indexOf(Number(b.key)))
      sortMode = 'keep'
    } else if (breakdownBy === 'tier') {
      const order = AMOUNT_TIERS.map((t) => t.id)
      rawEntries.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
      sortMode = 'keep'
    }

    const totalBreakdown = rawEntries.length
    const toggleKey = breakdownBy === 'recipient'
      ? 'recipients'
      : breakdownBy === 'paymentType'
      ? 'paymentTypes'
      : breakdownBy === 'paymentRail'
      ? 'paymentRails'
      : breakdownBy === 'paymentMode'
      ? 'paymentModes'
      : breakdownBy === 'detail'
      ? 'details'
      : breakdownBy === 'month'
      ? 'monthKey'
      : breakdownBy === 'weekday'
      ? 'weekdays'
      : breakdownBy === 'tier'
      ? 'tiers'
      : 'categories'
    const activeSet = toggleKey === 'monthKey'
      ? new Set(filters.period === 'month' && filters.monthKey ? [filters.monthKey] : [])
      : new Set((filters[toggleKey] || []).map(String))

    const allBars = buildGroupBars(rawEntries, {
      totalAmount: total,
      activeSet,
      sortMode,
      actionFor: (e) => ({ type: 'toggleFilter', key: toggleKey, value: toggleKey === 'weekdays' ? Number(e.key) : e.key }),
    })

    const rows = matched.slice(0, limit).map((item, idx) => {
      const category = String(item?.category || '').trim() || 'Uncategorized'
      const whom = splitRecipients(item?.forWhom).join(', ')
      const subParts = [formatDateShort(item), whom, formatPaymentModeLabel(item?.paymentMode), String(item?.details || '').trim()].filter(Boolean)
      return {
        key: item?.id || `exp-${idx}`,
        title: category,
        subtitle: subParts.join(' · ') || 'Expense',
        amountText: `−${formatINR(Math.max(0, safeAmount(item?.amount)))}`,
        tone: 'negative',
        raw: item,
      }
    })

    const breakdownTitleMap = {
      category: 'By category',
      recipient: 'By person',
      paymentMode: 'By payment mode',
      detail: 'By item / detail',
      month: 'By month',
      weekday: 'By day of week',
      tier: 'By amount size',
    }

    return {
      title: resolveDrawerTitle(mode, kind, filters, bounds, options.title),
      subtitle: `${bounds?.label || 'All time'} · ${countLabel(count, 'transaction', 'transactions')}`,
      heroLabel: chips.length ? 'Filtered total' : 'Total',
      heroValue: formatINR(total),
      heroTone: 'neutral',
      metrics,
      insights,
      breakdownTitle: breakdownTitleMap[breakdownBy] || 'Breakdown',
      breakdownModes: DRAWER_BREAKDOWN_MODES.expense,
      breakdownMode: breakdownBy,
      breakdown: allBars.slice(0, breakdownLimit),
      breakdownTotalCount: totalBreakdown,
      rowsTitle: 'Matching entries',
      rows,
      totalRows: count,
      remaining: Math.max(0, count - rows.length),
      emptyText: 'No expenses match these filters.',
      facets,
      activeCount: chips.length,
      chips,
      filteredCount: count,
      allCount: allRecords.length,
    }
  }

  if (mode === 'lending') {
    let lent = 0
    let borrowed = 0
    let theyReturned = 0
    let iReturned = 0
    let forgiven = 0
    let outTotal = 0
    let inTotal = 0
    const byPerson = new Map()
    const statusMap = computePersonStatusMap(matched)

    for (const item of matched) {
      const amt = Math.max(0, safeAmount(item?.amount))
      if (!amt) continue
      const k = normalizeLendingKind(item?.type || item?.label)
      const person = String(item?.person || '').trim() || 'Unknown'
      const entry = byPerson.get(person) || { key: person, label: person, net: 0, count: 0 }
      entry.count += 1
      if (k === 'LEND') { lent += amt; outTotal += amt; entry.net += amt }
      else if (k === 'BORROW') { borrowed += amt; inTotal += amt; entry.net -= amt }
      else if (k === 'THEY_RETURN') { theyReturned += amt; inTotal += amt; entry.net -= amt }
      else if (k === 'I_RETURN') { iReturned += amt; outTotal += amt; entry.net += amt }
      else if (k === 'FORGIVE') { forgiven += amt; entry.net -= amt }
      byPerson.set(person, entry)
      const d = toValidDate(item)
      if (d) {
        activeDaySet.add(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`)
        activeMonthSet.add(monthKey(d))
      }
    }

    const receivable = lent - theyReturned - forgiven
    const payable = borrowed - iReturned
    const net = receivable - payable
    const openPeople = [...byPerson.values()].filter((p) => Math.abs(p.net) >= 0.5)
    const settledPeople = [...byPerson.values()].filter((p) => Math.abs(p.net) < 0.5)

    let heroLabel = 'Net balance'
    let heroValue = formatINR(net, { signed: true })
    let heroTone = net > 0.5 ? 'positive' : net < -0.5 ? 'negative' : 'neutral'
    let metrics = [
      { label: 'To receive', value: formatINR(receivable) },
      { label: 'To repay', value: formatINR(payable) },
      { label: 'Entries', value: matched.length.toLocaleString('en-IN') },
    ]
    if (kind === 'receivable' && !filters.types?.includes('BORROW')) {
      heroLabel = 'Net receivable'
      heroValue = formatINR(receivable)
      heroTone = receivable > 0 ? 'positive' : 'neutral'
      metrics = [
        { label: 'Lent', value: formatINR(lent) },
        { label: 'Returned', value: formatINR(theyReturned) },
        { label: 'Forgiven', value: formatINR(forgiven) },
      ]
    } else if (kind === 'payable' && !filters.types?.includes('LEND')) {
      heroLabel = 'Net payable'
      heroValue = formatINR(payable)
      heroTone = payable > 0 ? 'negative' : 'neutral'
      metrics = [
        { label: 'Borrowed', value: formatINR(borrowed) },
        { label: 'I repaid', value: formatINR(iReturned) },
        { label: 'Open people', value: openPeople.length.toLocaleString('en-IN') },
      ]
    } else if (kind === 'person' || filters.persons?.length === 1) {
      metrics = [
        { label: 'Lent', value: formatINR(lent) },
        { label: 'Borrowed', value: formatINR(borrowed) },
        { label: 'Returned', value: formatINR(theyReturned + iReturned) },
        { label: 'Forgiven', value: formatINR(forgiven) },
      ]
    } else if (kind === 'month') {
      const netFlow = inTotal - outTotal
      heroLabel = 'Net cash flow'
      heroValue = formatINR(netFlow, { signed: true })
      heroTone = netFlow > 0 ? 'positive' : netFlow < 0 ? 'negative' : 'neutral'
      metrics = [
        { label: 'Cash out', value: formatINR(outTotal) },
        { label: 'Cash in', value: formatINR(inTotal) },
        { label: 'Entries', value: matched.length.toLocaleString('en-IN') },
      ]
    }

    const insights = []
    if (matched.length > 0) {
      insights.push(`${countLabel(openPeople.length, 'open person', 'open people')}`)
      if (settledPeople.length > 0) insights.push(`${settledPeople.length} settled`)
      if (activeDaySet.size > 0) insights.push(`${countLabel(activeDaySet.size, 'active day', 'active days')}`)
    }

    let rawEntries = []
    let toggleKey = ''
    let sortMode = 'value'
    let activeSet = new Set()
    let usePersonDrilldown = false

    if (breakdownBy === 'person') {
      usePersonDrilldown = Boolean(options.allowPersonDrilldown)
      rawEntries = [...byPerson.values()]
        .filter((p) => (Math.abs(p.net) >= 0.5 || p.count > 0))
        .map((p) => ({
          key: p.key,
          label: p.label,
          value: p.net,
          meta: countLabel(p.count),
          valueText: formatINR(p.net, { signed: true }),
          tone: p.net > 0.5 ? 'positive' : p.net < -0.5 ? 'negative' : 'neutral',
        }))
      toggleKey = 'persons'
      activeSet = new Set(filters.persons || [])
    } else if (breakdownBy === 'type') {
      const map = new Map()
      for (const item of matched) {
        const k = normalizeLendingKind(item?.type || item?.label)
        const amt = Math.max(0, safeAmount(item?.amount))
        const prev = map.get(k) || { key: k, label: LENDING_LABELS[k] || k, value: 0, count: 0 }
        prev.value += amt
        prev.count += 1
        map.set(k, prev)
      }
      rawEntries = [...map.values()].map((e) => ({
        ...e,
        meta: countLabel(e.count),
        valueText: formatINR(e.value),
        tone: e.key === 'LEND' || e.key === 'I_RETURN' ? 'negative' : e.key === 'BORROW' || e.key === 'THEY_RETURN' ? 'positive' : 'neutral',
      }))
      toggleKey = 'types'
      activeSet = new Set(filters.types || [])
    } else if (breakdownBy === 'status') {
      const buckets = {
        receivable: { key: 'receivable', label: 'They owe you', value: 0, count: 0, tone: 'positive' },
        payable: { key: 'payable', label: 'You owe', value: 0, count: 0, tone: 'negative' },
        settled: { key: 'settled', label: 'Settled', value: 0, count: 0, tone: 'neutral' },
      }
      for (const p of byPerson.values()) {
        const s = statusMap.get(p.key.toLowerCase()) || 'settled'
        buckets[s].count += 1
        buckets[s].value += Math.abs(p.net)
      }
      rawEntries = Object.values(buckets).filter((b) => b.count > 0).map((b) => ({
        ...b,
        meta: countLabel(b.count, 'person', 'people'),
        valueText: b.key === 'settled' ? '₹0' : formatINR(b.value),
      }))
      toggleKey = 'balanceStatus'
      activeSet = new Set(filters.balanceStatus && filters.balanceStatus !== 'all' ? [filters.balanceStatus] : [])
      sortMode = 'keep'
    } else if (breakdownBy === 'month') {
      const map = new Map()
      for (const item of matched) {
        const d = toValidDate(item)
        if (!d) continue
        const mk = monthKey(d)
        const amt = Math.max(0, safeAmount(item?.amount))
        const prev = map.get(mk) || { key: mk, label: monthLabelFromKey(mk), value: 0, count: 0 }
        prev.value += amt
        prev.count += 1
        map.set(mk, prev)
      }
      rawEntries = [...map.values()].sort((a, b) => b.key.localeCompare(a.key)).map((e) => ({
        ...e,
        meta: countLabel(e.count),
        valueText: formatINR(e.value),
      }))
      toggleKey = 'monthKey'
      activeSet = new Set(filters.period === 'month' && filters.monthKey ? [filters.monthKey] : [])
      sortMode = 'keep'
    } else if (breakdownBy === 'weekday') {
      const map = new Map()
      for (const item of matched) {
        const d = toValidDate(item)
        if (!d) continue
        const wd = String(d.getDay())
        const amt = Math.max(0, safeAmount(item?.amount))
        const prev = map.get(wd) || { key: wd, label: WEEKDAY_NAMES[d.getDay()], value: 0, count: 0 }
        prev.value += amt
        prev.count += 1
        map.set(wd, prev)
      }
      rawEntries = [...map.values()]
        .sort((a, b) => WEEKDAY_ORDER.indexOf(Number(a.key)) - WEEKDAY_ORDER.indexOf(Number(b.key)))
        .map((e) => ({ ...e, meta: countLabel(e.count), valueText: formatINR(e.value) }))
      toggleKey = 'weekdays'
      activeSet = new Set((filters.weekdays || []).map(String))
      sortMode = 'keep'
    } else if (breakdownBy === 'tier') {
      const map = new Map()
      for (const item of matched) {
        const amt = Math.max(0, safeAmount(item?.amount))
        const t = tierForAmount(amt)
        const prev = map.get(t.id) || { key: t.id, label: t.label, value: 0, count: 0 }
        prev.value += amt
        prev.count += 1
        map.set(t.id, prev)
      }
      const order = AMOUNT_TIERS.map((t) => t.id)
      rawEntries = [...map.values()]
        .sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
        .map((e) => ({ ...e, meta: countLabel(e.count), valueText: formatINR(e.value) }))
      toggleKey = 'tiers'
      activeSet = new Set(filters.tiers || [])
      sortMode = 'keep'
    }

    const totalVolume = rawEntries.reduce((sum, e) => sum + Math.abs(e.value), 0)
    const allBars = buildGroupBars(rawEntries, {
      totalAmount: breakdownBy === 'person' || breakdownBy === 'status' ? 0 : totalVolume,
      activeSet,
      sortMode,
      actionFor: (e) => {
        if (usePersonDrilldown) return { type: 'person', person: e.label }
        return { type: 'toggleFilter', key: toggleKey, value: toggleKey === 'weekdays' ? Number(e.key) : e.key }
      },
    })

    const rows = matched.slice(0, limit).map((item, idx) => {
      const k = normalizeLendingKind(item?.type || item?.label)
      const amt = Math.max(0, safeAmount(item?.amount))
      const label = LENDING_LABELS[k] || item?.label || item?.type || 'Entry'
      const isOut = k === 'LEND' || k === 'I_RETURN'
      const isIn = k === 'BORROW' || k === 'THEY_RETURN'
      const subParts = [formatDateShort(item), label, String(item?.remarks || '').trim()].filter(Boolean)
      return {
        key: item?.id || `lend-${idx}`,
        title: String(item?.person || '').trim() || label,
        subtitle: subParts.join(' · '),
        amountText: `${isOut ? '−' : isIn ? '+' : ''}${formatINR(amt)}`,
        tone: isOut ? 'negative' : isIn ? 'positive' : 'neutral',
        raw: item,
      }
    })

    const breakdownTitleMap = {
      person: 'By person',
      type: 'By type',
      status: 'By status',
      month: 'By month',
      weekday: 'By day of week',
      tier: 'By amount size',
    }

    return {
      title: resolveDrawerTitle(mode, kind, filters, bounds, options.title),
      subtitle: `${bounds?.label || 'All time'} · ${countLabel(matched.length)}`,
      heroLabel,
      heroValue,
      heroTone,
      metrics,
      insights,
      breakdownTitle: breakdownTitleMap[breakdownBy] || 'Breakdown',
      breakdownModes: DRAWER_BREAKDOWN_MODES.lending,
      breakdownMode: breakdownBy,
      breakdown: allBars.slice(0, breakdownLimit),
      breakdownTotalCount: rawEntries.length,
      rowsTitle: kind === 'person' ? 'Ledger history' : 'Matching entries',
      rows,
      totalRows: matched.length,
      remaining: Math.max(0, matched.length - rows.length),
      emptyText: 'No lending records match these filters.',
      facets,
      activeCount: chips.length,
      chips,
      filteredCount: matched.length,
      allCount: allRecords.length,
    }
  }

  // Bank mode
  let creditTotal = 0
  let debitTotal = 0
  let creditCount = 0
  let debitCount = 0
  let largest = 0

  for (const r of matched) {
    const debit = Math.max(0, safeAmount(r?.debit))
    const credit = Math.max(0, safeAmount(r?.credit))
    if (credit > 0) {
      creditTotal += credit
      creditCount += 1
      if (credit > largest) largest = credit
      amounts.push(credit)
    }
    if (debit > 0) {
      debitTotal += debit
      debitCount += 1
      if (debit > largest) largest = debit
      amounts.push(debit)
    }
    const d = toValidDate(r)
    if (d) {
      activeDaySet.add(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`)
      activeMonthSet.add(monthKey(d))
    }
  }
  const net = creditTotal - debitTotal
  const totalGross = creditTotal + debitTotal

  let heroLabel = 'Net movement'
  let heroValue = formatINR(net, { signed: true, maxDecimals: 2 })
  let heroTone = net > 0 ? 'positive' : net < 0 ? 'negative' : 'neutral'
  let metrics = [
    { label: 'Money in', value: formatINR(creditTotal, { maxDecimals: 2 }) },
    { label: 'Money out', value: formatINR(debitTotal, { maxDecimals: 2 }) },
    { label: 'Credits', value: creditCount.toLocaleString('en-IN') },
    { label: 'Debits', value: debitCount.toLocaleString('en-IN') },
  ]
  if (filters.bankFlow === 'credit') {
    heroLabel = 'Total credits'
    heroValue = formatINR(creditTotal, { maxDecimals: 2 })
    heroTone = creditTotal > 0 ? 'positive' : 'neutral'
    metrics = [
      { label: 'Credit txns', value: creditCount.toLocaleString('en-IN') },
      { label: 'Average', value: formatINR(creditCount > 0 ? creditTotal / creditCount : 0, { maxDecimals: 2 }) },
      { label: 'Largest', value: formatINR(largest, { maxDecimals: 2 }) },
    ]
  } else if (filters.bankFlow === 'debit') {
    heroLabel = 'Total debits'
    heroValue = formatINR(debitTotal, { maxDecimals: 2 })
    heroTone = debitTotal > 0 ? 'negative' : 'neutral'
    metrics = [
      { label: 'Debit txns', value: debitCount.toLocaleString('en-IN') },
      { label: 'Average', value: formatINR(debitCount > 0 ? debitTotal / debitCount : 0, { maxDecimals: 2 }) },
      { label: 'Largest', value: formatINR(largest, { maxDecimals: 2 }) },
    ]
  } else if (kind === 'count') {
    heroLabel = 'Matching transactions'
    heroValue = matched.length.toLocaleString('en-IN')
    heroTone = 'neutral'
  }

  const insights = []
  if (matched.length > 0) {
    insights.push(`${countLabel(activeDaySet.size, 'active day', 'active days')}`)
    if (amounts.length > 0) insights.push(`Median ${formatINR(computeMedian(amounts), { maxDecimals: 2 })}`)
    if (totalGross > 0 && filters.bankFlow === 'all') {
      insights.push(`${Math.round((creditTotal / totalGross) * 100)}% inflow`)
    }
  }

  const map = new Map()
  const bumpBank = (key, label, credit, debit) => {
    const prev = map.get(key) || { key, label, credit: 0, debit: 0, count: 0 }
    prev.credit += credit
    prev.debit += debit
    prev.count += 1
    map.set(key, prev)
  }

  for (const r of matched) {
    const credit = Math.max(0, safeAmount(r?.credit))
    const debit = Math.max(0, safeAmount(r?.debit))
    if (breakdownBy === 'gateway') {
      const meta = getBankMeta(r)
      bumpBank(meta.gateway, meta.gateway, credit, debit)
    } else if (breakdownBy === 'channel') {
      const meta = getBankMeta(r)
      bumpBank(meta.channel, meta.channel, credit, debit)
    } else if (breakdownBy === 'merchant') {
      const meta = getBankMeta(r)
      bumpBank(meta.merchant, meta.merchant, credit, debit)
    } else if (breakdownBy === 'flow') {
      if (credit > 0) bumpBank('credit', 'Money in (Credits)', credit, 0)
      if (debit > 0) bumpBank('debit', 'Money out (Debits)', 0, debit)
    } else if (breakdownBy === 'month') {
      const d = toValidDate(r)
      if (d) {
        const mk = monthKey(d)
        bumpBank(mk, monthLabelFromKey(mk), credit, debit)
      }
    } else if (breakdownBy === 'weekday') {
      const d = toValidDate(r)
      if (d) bumpBank(String(d.getDay()), WEEKDAY_NAMES[d.getDay()], credit, debit)
    } else if (breakdownBy === 'tier') {
      const t = tierForAmount(Math.max(credit, debit))
      bumpBank(t.id, t.label, credit, debit)
    } else {
      const name = getBankMeta(r).bank
      bumpBank(name, name, credit, debit)
    }
  }

  const valForBucket = (b) => (filters.bankFlow === 'credit' ? b.credit : filters.bankFlow === 'debit' ? b.debit : (b.credit + b.debit))
  const textForBucket = (b) => {
    if (filters.bankFlow === 'credit') return `+${formatINR(b.credit, { maxDecimals: 2 })}`
    if (filters.bankFlow === 'debit') return `−${formatINR(b.debit, { maxDecimals: 2 })}`
    if (breakdownBy === 'flow') return b.key === 'credit' ? `+${formatINR(b.credit, { maxDecimals: 2 })}` : `−${formatINR(b.debit, { maxDecimals: 2 })}`
    const bNet = b.credit - b.debit
    return formatINR(bNet, { signed: true, maxDecimals: 2 })
  }
  const toneForBucket = (b) => {
    if (filters.bankFlow === 'credit' || (breakdownBy === 'flow' && b.key === 'credit')) return 'positive'
    if (filters.bankFlow === 'debit' || (breakdownBy === 'flow' && b.key === 'debit')) return 'negative'
    const bNet = b.credit - b.debit
    return bNet > 0 ? 'positive' : bNet < 0 ? 'negative' : 'neutral'
  }

  let rawEntries = [...map.values()].map((b) => ({
    key: b.key,
    label: b.label,
    count: b.count,
    value: valForBucket(b),
    meta: countLabel(b.count, 'txn', 'txns'),
    valueText: textForBucket(b),
    tone: toneForBucket(b),
    pctValue: valForBucket(b),
  }))

  let sortMode = 'value'
  if (breakdownBy === 'month') {
    rawEntries.sort((a, b) => b.key.localeCompare(a.key))
    sortMode = 'keep'
  } else if (breakdownBy === 'weekday') {
    rawEntries.sort((a, b) => WEEKDAY_ORDER.indexOf(Number(a.key)) - WEEKDAY_ORDER.indexOf(Number(b.key)))
    sortMode = 'keep'
  } else if (breakdownBy === 'tier') {
    const order = AMOUNT_TIERS.map((t) => t.id)
    rawEntries.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
    sortMode = 'keep'
  }

  const toggleKey = breakdownBy === 'gateway'
    ? 'gateways'
    : breakdownBy === 'channel'
    ? 'channels'
    : breakdownBy === 'merchant'
    ? 'merchants'
    : breakdownBy === 'flow'
    ? 'bankFlow'
    : breakdownBy === 'month'
    ? 'monthKey'
    : breakdownBy === 'weekday'
    ? 'weekdays'
    : breakdownBy === 'tier'
    ? 'tiers'
    : 'banks'
  const activeSet = toggleKey === 'monthKey'
    ? new Set(filters.period === 'month' && filters.monthKey ? [filters.monthKey] : [])
    : toggleKey === 'bankFlow'
    ? new Set(filters.bankFlow && filters.bankFlow !== 'all' ? [filters.bankFlow] : [])
    : new Set((filters[toggleKey] || []).map(String))

  const denom = filters.bankFlow === 'credit' ? creditTotal : filters.bankFlow === 'debit' ? debitTotal : totalGross
  const allBars = buildGroupBars(rawEntries, {
    totalAmount: denom,
    activeSet,
    sortMode,
    actionFor: (e) => ({ type: 'toggleFilter', key: toggleKey, value: toggleKey === 'weekdays' ? Number(e.key) : e.key }),
  })

  const rows = matched.slice(0, limit).map((r, idx) => {
    const credit = Math.max(0, safeAmount(r?.credit))
    const debit = Math.max(0, safeAmount(r?.debit))
    const isCredit = credit > 0 && credit >= debit
    const amount = isCredit ? credit : debit
    const meta = getBankMeta(r)
    const subParts = [formatDateShort(r), String(r?.bank || '').trim(), meta.channel !== 'Other' ? meta.channel : ''].filter(Boolean)
    return {
      key: r?.id || `bank-${idx}`,
      title: String(r?.description || r?.narration || '').trim() || 'Bank transaction',
      subtitle: subParts.join(' · '),
      amountText: amount > 0 ? `${isCredit ? '+' : '−'}${formatINR(amount, { maxDecimals: 2 })}` : '₹0',
      tone: amount > 0 ? (isCredit ? 'positive' : 'negative') : 'neutral',
      raw: r,
    }
  })

  const breakdownTitleMap = {
    bank: 'By bank',
    channel: 'By channel',
    merchant: 'By merchant / counterparty',
    flow: 'By flow',
    month: 'By month',
    weekday: 'By day of week',
    tier: 'By amount size',
  }

  return {
    title: resolveDrawerTitle(mode, kind, filters, bounds, options.title),
    subtitle: `${bounds?.label || 'All time'} · ${countLabel(matched.length, 'matching transaction', 'matching transactions')}`,
    heroLabel,
    heroValue,
    heroTone,
    metrics,
    insights,
    breakdownTitle: breakdownTitleMap[breakdownBy] || 'Breakdown',
    breakdownModes: DRAWER_BREAKDOWN_MODES.bank,
    breakdownMode: breakdownBy,
    breakdown: allBars.slice(0, breakdownLimit),
    breakdownTotalCount: rawEntries.length,
    rowsTitle: filters.bankFlow === 'credit' ? 'Recent credits' : filters.bankFlow === 'debit' ? 'Recent debits' : 'Matching transactions',
    rows,
    totalRows: matched.length,
    remaining: Math.max(0, matched.length - rows.length),
    emptyText: 'No bank transactions match these filters.',
    facets,
    activeCount: chips.length,
    chips,
    filteredCount: matched.length,
    allCount: allRecords.length,
  }
}
