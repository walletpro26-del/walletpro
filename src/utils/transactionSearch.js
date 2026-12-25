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

export function formatSearchDate(item) {
  const date = getSafeDate(item)
  return date
    ? date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : ''
}

function buildSearchEntry(item) {
  const date = getSafeDate(item)
  const time = date?.getTime() || 0
  const numericDate = date ? date.toLocaleDateString('en-IN') : ''
  const shortDate = date ? date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : ''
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
  const index = items.map(buildSearchEntry).sort((a, b) => b.time - a.time)
  const term = String(query || '').trim().toLowerCase()
  if (!term) return index.slice(0, 6).map((entry) => entry.item)

  const words = term.split(/\s+/).filter(Boolean)
  const matches = []
  for (const entry of index) {
    const { text, amounts, primary } = entry
    if (!words.every((word) => text.includes(word))) continue
    const fullText = ` ${text} `
    const wordScore = words.reduce((score, word) => score + (fullText.includes(` ${word} `) ? 2 : 1), 0)
    const fieldScore = primary.reduce((score, field) => score + (field === term ? 10 : field.includes(term) ? 4 : 0), 0)
    const amountBonus = amounts.some((value) => words.includes(value)) ? 3 : 0
    matches.push({
      ...entry,
      score: wordScore + fieldScore + (text.includes(term) ? 5 : 0) + amountBonus,
    })
  }

  return matches
    .sort((a, b) => b.score - a.score || b.time - a.time)
    .slice(0, limit)
    .map((entry) => entry.item)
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
