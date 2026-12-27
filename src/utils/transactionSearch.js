import { formatINR, normalizeLendingKind, safeAmount } from './overviewStats.js'

export const SEARCH_TAB_SCOPES = [
  { id: 'expense', label: 'Expenses', shortLabel: 'Expenses', placeholder: 'Search expenses…' },
  { id: 'lending', label: 'Lend/Borrow', shortLabel: 'Lend/Borrow', placeholder: 'Search lend/borrow…' },
  { id: 'bank', label: 'Bank History', shortLabel: 'Bank', placeholder: 'Search bank history…' },
  { id: 'reports', label: 'Reports', shortLabel: 'Reports', placeholder: 'Search reports…' },
]

export const ALL_SEARCH_SCOPE_IDS = SEARCH_TAB_SCOPES.map((scope) => scope.id)

const VALID_SCOPE_IDS = new Set(ALL_SEARCH_SCOPE_IDS)

export function getDefaultScopesForTab(tab) {
  return VALID_SCOPE_IDS.has(tab) ? [tab] : ['expense']
}

export function isGlobalSearchSelected(scopes) {
  if (!Array.isArray(scopes)) return false
  return ALL_SEARCH_SCOPE_IDS.every((id) => scopes.includes(id))
}

export function toggleSearchScope(currentScopes, clickedId, fallbackScope = 'expense') {
  const safeFallback = VALID_SCOPE_IDS.has(fallbackScope) ? fallbackScope : 'expense'
  const current = Array.isArray(currentScopes)
    ? currentScopes.filter((id) => VALID_SCOPE_IDS.has(id))
    : [safeFallback]

  if (clickedId === 'global') {
    return isGlobalSearchSelected(current) ? [safeFallback] : [...ALL_SEARCH_SCOPE_IDS]
  }

  if (!VALID_SCOPE_IDS.has(clickedId)) {
    return current.length ? current : [safeFallback]
  }

  if (current.includes(clickedId)) {
    if (current.length <= 1) return current
    return current.filter((id) => id !== clickedId)
  }

  return ALL_SEARCH_SCOPE_IDS.filter((id) => id === clickedId || current.includes(id))
}

export function getScopeTriggerLabel(scopes) {
  if (isGlobalSearchSelected(scopes)) return 'Global'
  const valid = Array.isArray(scopes) ? scopes.filter((id) => VALID_SCOPE_IDS.has(id)) : []
  if (valid.length === 1) {
    return SEARCH_TAB_SCOPES.find((scope) => scope.id === valid[0])?.shortLabel || 'Search'
  }
  if (valid.length > 1) return `${valid.length} tabs`
  return 'Search'
}

export function getScopeHeaderTitle(scopes) {
  if (isGlobalSearchSelected(scopes)) return 'Global search'
  const valid = Array.isArray(scopes) ? scopes.filter((id) => VALID_SCOPE_IDS.has(id)) : []
  if (valid.length === 1) {
    const label = SEARCH_TAB_SCOPES.find((scope) => scope.id === valid[0])?.label
    return label ? `Search ${label}` : 'Search transactions'
  }
  if (valid.length > 1) return `Search ${valid.length} tabs`
  return 'Search transactions'
}

export function getScopePlaceholder(scopes) {
  if (isGlobalSearchSelected(scopes)) return 'Search all tabs…'
  const valid = Array.isArray(scopes) ? scopes.filter((id) => VALID_SCOPE_IDS.has(id)) : []
  if (valid.length === 1) {
    return SEARCH_TAB_SCOPES.find((scope) => scope.id === valid[0])?.placeholder || 'Search…'
  }
  if (valid.length > 1) return `Search ${valid.length} selected tabs…`
  return 'Search…'
}

function getSafeDate(item) {
  const raw = item?.dateObj || item?.date
  if (!raw) return null
  if (raw instanceof Date) return isNaN(raw.getTime()) ? null : raw
  if (typeof raw?.toDate === 'function') {
    const dt = raw.toDate()
    return isNaN(dt?.getTime?.()) ? null : dt
  }
  const dt = new Date(raw)
  return isNaN(dt.getTime()) ? null : dt
}

const SHORT_MONTHS_IN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec']

function formatFastNumericDate(date) {
  if (!date) return ''
  return `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`
}

function formatFastShortDate(date) {
  if (!date) return ''
  return `${date.getDate()} ${SHORT_MONTHS_IN[date.getMonth()]} ${date.getFullYear()}`
}

export function formatSearchDate(item) {
  return formatFastShortDate(getSafeDate(item))
}

function buildSearchEntry(item) {
  const date = getSafeDate(item)
  const time = date?.getTime() || 0
  const numericDate = formatFastNumericDate(date)
  const shortDate = formatFastShortDate(date)
  const recipients = item?.forWhom ? String(item.forWhom).replaceAll('|||', ', ') : ''
  const primary = [item?.category, item?.person, recipients, item?.bank]
    .filter(Boolean)
    .map((value) => String(value).toLowerCase())
  const amounts = [item?.amount, item?.debit, item?.credit, item?.balance]
    .filter((value) => value !== undefined && value !== null && value !== '' && Number(value) !== 0)
    .map((value) => String(value))
  const text = [
    item?.category,
    item?.details,
    item?.person,
    recipients,
    item?.remarks,
    item?.description,
    item?.narration,
    item?.bank,
    item?.type,
    item?.label,
    item?.paymentMode,
    item?.mobileNo,
    item?.phone,
    item?.email,
    item?.txnId,
    item?.transactionId,
    item?.refNo,
    item?.referenceNo,
    item?.rrn,
    ...amounts,
    shortDate,
    numericDate,
  ]
    .map((value) => (value == null ? '' : String(value)))
    .join(' ')
    .toLowerCase()

  return { item, time, primary, amounts, text }
}

export function createSearchIndex(items = [], { sortByTime = true } = {}) {
  const index = (items || []).map(buildSearchEntry)
  if (sortByTime) index.sort((a, b) => b.time - a.time)
  return index
}

export function searchIndexedEntries(index = [], query = '', limit = 50) {
  const term = String(query || '').trim().toLowerCase()
  if (!term) return index.slice(0, Math.min(limit, 6)).map((entry) => entry.item)

  const words = term.split(/\s+/).filter(Boolean)
  const matches = []
  for (let i = 0; i < index.length; i++) {
    const entry = index[i]
    const { text, amounts, primary } = entry
    let allFound = true
    for (let w = 0; w < words.length; w++) {
      if (!text.includes(words[w])) {
        allFound = false
        break
      }
    }
    if (!allFound) continue
    const fullText = ` ${text} `
    let wordScore = 0
    for (let w = 0; w < words.length; w++) {
      wordScore += fullText.includes(` ${words[w]} `) ? 2 : 1
    }
    let fieldScore = 0
    for (let f = 0; f < primary.length; f++) {
      const field = primary[f]
      if (field === term) fieldScore += 10
      else if (field.includes(term)) fieldScore += 4
    }
    let amountBonus = 0
    for (let a = 0; a < amounts.length; a++) {
      if (words.includes(amounts[a])) {
        amountBonus = 3
        break
      }
    }
    matches.push({
      item: entry.item,
      time: entry.time,
      score: wordScore + fieldScore + (text.includes(term) ? 5 : 0) + amountBonus,
    })
  }

  return matches
    .sort((a, b) => b.score - a.score || b.time - a.time)
    .slice(0, limit)
    .map((entry) => entry.item)
}

export function filterIndexedRecords(index = [], query = '') {
  const term = String(query || '').trim().toLowerCase()
  if (!term) return index.map((entry) => entry.item)
  const words = term.split(/\s+/).filter(Boolean)
  const matched = []
  for (let i = 0; i < index.length; i++) {
    const entry = index[i]
    const { text } = entry
    let allFound = true
    for (let w = 0; w < words.length; w++) {
      if (!text.includes(words[w])) {
        allFound = false
        break
      }
    }
    if (allFound) matched.push(entry.item)
  }
  return matched
}

export function buildScopedSearchRecords({
  scopes,
  expenses = [],
  lending = [],
  bank = [],
  reportItems = [],
}) {
  const valid = Array.isArray(scopes) ? scopes.filter((id) => VALID_SCOPE_IDS.has(id)) : []
  const seen = new Set()
  const combined = []

  const addUnique = (records) => {
    for (const item of records || []) {
      const sheet = item?.sheet || (item?.bank !== undefined ? 'bank' : item?.isLend || item?.person !== undefined ? 'lending' : 'expense')
      const key = item?.id !== undefined && item?.id !== null && item?.id !== ''
        ? `${sheet}:${item.id}`
        : null
      if (key) {
        if (seen.has(key)) continue
        seen.add(key)
      }
      combined.push(item?.sheet ? item : { ...item, sheet })
    }
  }

  if (valid.includes('expense')) addUnique(expenses)
  if (valid.includes('lending')) addUnique(lending)
  if (valid.includes('bank')) addUnique(bank)
  if (valid.includes('reports')) addUnique(reportItems)

  return combined
}

export function searchEntries(items = [], query = '', limit = 50) {
  const index = createSearchIndex(items, { sortByTime: true })
  return searchIndexedEntries(index, query, limit)
}

export function filterRecordsByQuery(items = [], query = '') {
  const term = String(query || '').trim().toLowerCase()
  if (!term) return items
  const words = term.split(/\s+/).filter(Boolean)
  return items.filter((item) => {
    const { text } = buildSearchEntry(item)
    return words.every((word) => text.includes(word))
  })
}

function resolveItemSheet(item) {
  if (item?.sheet === 'bank' || item?.sheet === 'lending' || item?.sheet === 'expense') return item.sheet
  if (item?.bank !== undefined) return 'bank'
  if (item?.isLend || item?.person !== undefined) return 'lending'
  return 'expense'
}

function entryCountText(count) {
  return `${count.toLocaleString('en-IN')} ${count === 1 ? 'entry' : 'entries'}`
}

export function summarizeSearchResults(matches = []) {
  const lendingRows = []
  const expenseRows = []
  const bankRows = []

  for (const item of matches || []) {
    const sheet = resolveItemSheet(item)
    if (sheet === 'lending') lendingRows.push(item)
    else if (sheet === 'bank') bankRows.push(item)
    else expenseRows.push(item)
  }

  const sections = []

  if (lendingRows.length) {
    let lent = 0
    let theyReturned = 0
    let borrowed = 0
    let iReturned = 0
    let forgiven = 0
    let receivable = 0
    let payable = 0
    const people = new Map()

    const formatLendingStatus = (netValue) => {
      const settled = Math.abs(netValue) < 0.5
      return {
        settled,
        statusText: settled
          ? 'Settled'
          : netValue > 0
          ? `To receive ${formatINR(netValue)}`
          : `To repay ${formatINR(Math.abs(netValue))}`,
        tone: settled ? 'settled' : netValue > 0 ? 'positive' : 'negative',
      }
    }

    for (const item of lendingRows) {
      const amount = Math.max(0, safeAmount(item?.amount))
      const kind = normalizeLendingKind(item?.type || item?.label)
      const rawName = String(item?.person || '').trim() || 'Unknown'
      const key = rawName.toLowerCase()
      const bucket = people.get(key) || {
        name: rawName,
        count: 0,
        lent: 0,
        theyReturned: 0,
        borrowed: 0,
        iReturned: 0,
        forgiven: 0,
        receivable: 0,
        payable: 0,
      }
      bucket.count += 1
      if (kind === 'LEND') { lent += amount; receivable += amount; bucket.lent += amount; bucket.receivable += amount }
      else if (kind === 'THEY_RETURN') { theyReturned += amount; receivable -= amount; bucket.theyReturned += amount; bucket.receivable -= amount }
      else if (kind === 'FORGIVE') { forgiven += amount; receivable -= amount; bucket.forgiven += amount; bucket.receivable -= amount }
      else if (kind === 'BORROW') { borrowed += amount; payable += amount; bucket.borrowed += amount; bucket.payable += amount }
      else if (kind === 'I_RETURN') { iReturned += amount; payable -= amount; bucket.iReturned += amount; bucket.payable -= amount }
      people.set(key, bucket)
    }

    const net = receivable - payable
    const { settled: isSettled, statusText, tone } = formatLendingStatus(net)

    const details = []
    if (lent > 0) details.push(`Lent ${formatINR(lent)}`)
    if (theyReturned > 0) details.push(`Repaid ${formatINR(theyReturned)}`)
    if (borrowed > 0) details.push(`Borrowed ${formatINR(borrowed)}`)
    if (iReturned > 0) details.push(`I repaid ${formatINR(iReturned)}`)
    if (forgiven > 0) details.push(`Forgiven ${formatINR(forgiven)}`)
    if (isSettled && (lent > 0 || borrowed > 0)) details.push('Net ₹0')

    const personList = [...people.values()].map((p) => {
      const pNet = p.receivable - p.payable
      const pStatus = formatLendingStatus(pNet)
      const pDetails = []
      if (p.lent > 0) pDetails.push(`Lent ${formatINR(p.lent)}`)
      if (p.theyReturned > 0) pDetails.push(`Repaid ${formatINR(p.theyReturned)}`)
      if (p.borrowed > 0) pDetails.push(`Borrowed ${formatINR(p.borrowed)}`)
      if (p.iReturned > 0) pDetails.push(`I repaid ${formatINR(p.iReturned)}`)
      if (p.forgiven > 0) pDetails.push(`Forgiven ${formatINR(p.forgiven)}`)
      return {
        label: p.name,
        query: p.name,
        meta: entryCountText(p.count),
        details: pDetails,
        statusText: pStatus.statusText,
        tone: pStatus.tone,
        net: pNet,
        count: p.count,
      }
    }).sort((a, b) => {
      const diff = Math.abs(b.net) - Math.abs(a.net)
      if (Math.abs(diff) > 0.5) return diff
      return b.count - a.count
    })

    const title = people.size === 1 ? personList[0].label : 'Lend/Borrow'
    const meta = people.size > 1
      ? `${people.size} people · ${entryCountText(lendingRows.length)}`
      : entryCountText(lendingRows.length)

    sections.push({
      id: 'lending',
      title,
      meta,
      statusText,
      tone,
      details,
      breakdown: people.size > 1 ? personList : [],
      count: lendingRows.length,
      lent,
      theyReturned,
      borrowed,
      iReturned,
      forgiven,
      net,
      settled: isSettled,
      peopleCount: people.size,
    })
  }

  if (expenseRows.length) {
    let spent = 0
    const categories = new Map()
    const recipients = new Map()

    for (const item of expenseRows) {
      const amount = Math.max(0, safeAmount(item?.amount))
      spent += amount
      const category = String(item?.category || '').trim()
      if (category) {
        const prev = categories.get(category) || 0
        categories.set(category, prev + amount)
      }
      const rawWhom = String(item?.forWhom || '').trim()
      if (rawWhom) {
        const parts = rawWhom.includes('|||') ? rawWhom.split('|||') : [rawWhom]
        for (const p of parts) {
          const clean = p.trim()
          if (clean) {
            const key = clean.toLowerCase()
            if (!recipients.has(key)) recipients.set(key, clean)
          }
        }
      }
    }

    const avg = expenseRows.length > 1 ? spent / expenseRows.length : 0
    const topCategory = [...categories.entries()].sort((a, b) => b[1] - a[1])[0]
    const title = categories.size === 1
      ? [...categories.keys()][0]
      : recipients.size === 1
      ? [...recipients.values()][0]
      : 'Expenses'

    const details = []
    if (avg > 0) details.push(`Avg ${formatINR(avg)}`)
    if (categories.size > 1 && topCategory) details.push(`Top: ${topCategory[0]}`)
    else if (recipients.size === 1 && categories.size === 1) details.push(`For ${[...recipients.values()][0]}`)

    sections.push({
      id: 'expense',
      title,
      meta: entryCountText(expenseRows.length),
      statusText: `Spent ${formatINR(spent)}`,
      tone: 'neutral',
      details,
      count: expenseRows.length,
      spent,
      avg,
    })
  }

  if (bankRows.length) {
    let credit = 0
    let debit = 0
    const banks = new Map()

    for (const item of bankRows) {
      const c = Math.max(0, safeAmount(item?.credit))
      const d = Math.max(0, safeAmount(item?.debit))
      credit += c
      debit += d
      const bankName = String(item?.bank || '').trim() || 'Bank'
      const key = bankName.toLowerCase()
      const bucket = banks.get(key) || { name: bankName, count: 0, credit: 0, debit: 0 }
      bucket.count += 1
      bucket.credit += c
      bucket.debit += d
      banks.set(key, bucket)
    }

    const formatBankStatus = (c, d) => {
      const n = c - d
      const balanced = Math.abs(n) < 0.5
      return {
        statusText: c > 0 && d === 0
          ? `In +${formatINR(c)}`
          : d > 0 && c === 0
          ? `Out −${formatINR(d)}`
          : balanced
          ? 'Balanced ₹0'
          : `Net ${formatINR(n, { signed: true })}`,
        tone: d > 0 && c === 0 ? 'negative' : c > 0 && d === 0 ? 'positive' : balanced ? 'settled' : n > 0 ? 'positive' : 'negative',
      }
    }

    const net = credit - debit
    const { statusText, tone } = formatBankStatus(credit, debit)

    const details = []
    if (credit > 0 && debit > 0) {
      details.push(`In ${formatINR(credit)}`)
      details.push(`Out ${formatINR(debit)}`)
    } else if (banks.size > 1) {
      details.push(`${banks.size} banks`)
    }

    const bankList = [...banks.values()].map((b) => {
      const bStatus = formatBankStatus(b.credit, b.debit)
      const bDetails = []
      if (b.credit > 0 && b.debit > 0) {
        bDetails.push(`In ${formatINR(b.credit)}`)
        bDetails.push(`Out ${formatINR(b.debit)}`)
      }
      return {
        label: b.name,
        query: b.name,
        meta: entryCountText(b.count),
        details: bDetails,
        statusText: bStatus.statusText,
        tone: bStatus.tone,
        volume: b.credit + b.debit,
        count: b.count,
      }
    }).sort((a, b) => b.volume - a.volume || b.count - a.count)

    sections.push({
      id: 'bank',
      title: banks.size === 1 ? bankList[0].label : 'Bank',
      meta: entryCountText(bankRows.length),
      statusText,
      tone,
      details,
      breakdown: banks.size > 1 ? bankList : [],
      count: bankRows.length,
      credit,
      debit,
      net,
    })
  }

  return {
    totalMatches: matches?.length || 0,
    sections,
  }
}
