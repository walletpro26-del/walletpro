/**
 * importHistory.js — Pure helpers for UID-scoped bulk import history,
 * safe date formatting, and honest undo validation.
 */

export const LEGACY_HISTORY_KEY = 'wv_import_history'
const FAKE_BATCH_ID_RE = /^batch_(?:bank|exp|lend)_\d+$/
const MAX_HISTORY_ENTRIES = 30

export function importHistoryStorageKey(uid = '') {
  return uid ? `${LEGACY_HISTORY_KEY}_${uid}` : LEGACY_HISTORY_KEY
}

export function getImportModeLabel(mode) {
  if (mode === 'bank') return 'Bank'
  if (mode === 'lending') return 'Lend / Borrow'
  return 'Expenses'
}

export function getImportRecordNoun(mode, count) {
  const plural = count !== 1
  if (mode === 'bank') return plural ? 'bank transactions' : 'bank transaction'
  if (mode === 'lending') return plural ? 'lend/borrow records' : 'lend/borrow record'
  return plural ? 'expenses' : 'expense'
}

export function formatImportTimestamp(value) {
  if (!value) return 'Date unavailable'
  const dt = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(dt.getTime())) return 'Date unavailable'
  try {
    return dt.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return dt.toISOString().slice(0, 16).replace('T', ' ')
  }
}

export function computeImportDateRange(items = []) {
  const dates = items
    .map((item) => {
      const raw = item?.dateObj || item?.date
      if (!raw) return null
      const dt = raw instanceof Date ? raw : new Date(raw)
      return Number.isNaN(dt.getTime()) ? null : dt
    })
    .filter(Boolean)
    .sort((a, b) => a.getTime() - b.getTime())

  if (!dates.length) return ''
  const fmt = (dt) => {
    try {
      return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    } catch {
      return dt.toISOString().slice(0, 10)
    }
  }
  const first = fmt(dates[0])
  const last = fmt(dates[dates.length - 1])
  return first === last ? first : `${first} – ${last}`
}

export function hasRealDocIds(entry) {
  const ids = Array.isArray(entry?.docIds) ? entry.docIds.filter(Boolean) : []
  if (!ids.length) return false
  return ids.every((id) => typeof id === 'string' && !FAKE_BATCH_ID_RE.test(id))
}

export function normalizeImportHistoryEntry(raw) {
  if (!raw || typeof raw !== 'object') return null
  const mode = raw.mode === 'bank' || raw.mode === 'lending' ? raw.mode : 'expense'
  const importedAt = raw.importedAt || raw.date || ''
  const count = Number.isFinite(Number(raw.count)) && Number(raw.count) > 0
    ? Number(raw.count)
    : Number.isFinite(Number(raw.recordCount)) && Number(raw.recordCount) > 0
    ? Number(raw.recordCount)
    : 0
  const docIds = Array.isArray(raw.docIds) ? raw.docIds.filter((id) => typeof id === 'string' && id.trim()) : []
  const fileName = String(raw.fileName || '').trim()
  const bankName = String(raw.bankName || '').trim()
  const dateRange = String(raw.dateRange || '').trim()
  return {
    batchId: String(raw.batchId || `legacy_${mode}_${importedAt || Math.random()}`),
    mode,
    count,
    docCount: Number.isFinite(Number(raw.docCount)) ? Number(raw.docCount) : docIds.length,
    docIds,
    fileName,
    bankName,
    dateRange,
    importedAt,
    date: importedAt,
    canUndo: hasRealDocIds({ docIds }),
  }
}

export function buildImportHistoryEntry({
  batchId = '',
  mode = 'expense',
  items = [],
  docIds = [],
  fileName = '',
  bankName = '',
  now = new Date().toISOString(),
} = {}) {
  const cleanMode = mode === 'bank' || mode === 'lending' ? mode : 'expense'
  const cleanIds = Array.isArray(docIds) ? docIds.filter((id) => typeof id === 'string' && id.trim()) : []
  const resolvedBank = bankName || (cleanMode === 'bank' ? String(items[0]?.bank || '').trim() : '')
  return normalizeImportHistoryEntry({
    batchId: batchId || `batch_${cleanMode}_${Date.now()}`,
    mode: cleanMode,
    count: Array.isArray(items) ? items.length : 0,
    docCount: cleanIds.length,
    docIds: cleanIds,
    fileName: String(fileName || '').trim(),
    bankName: resolvedBank,
    dateRange: computeImportDateRange(items),
    importedAt: now,
    date: now,
  })
}

export function loadImportHistory(uid = '', storage = typeof localStorage === 'undefined' ? null : localStorage) {
  if (!storage) return []
  try {
    const rawUid = uid ? storage.getItem(importHistoryStorageKey(uid)) : null
    const raw = rawUid ?? storage.getItem(LEGACY_HISTORY_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.map(normalizeImportHistoryEntry).filter(Boolean).slice(0, MAX_HISTORY_ENTRIES)
  } catch {
    return []
  }
}

export function saveImportHistory(entries = [], uid = '', storage = typeof localStorage === 'undefined' ? null : localStorage) {
  if (!storage) return []
  const clean = entries.map(normalizeImportHistoryEntry).filter(Boolean).slice(0, MAX_HISTORY_ENTRIES)
  try {
    storage.setItem(importHistoryStorageKey(uid), JSON.stringify(clean))
  } catch {}
  return clean
}

export function appendImportHistoryEntry(entry, uid = '', storage) {
  const current = loadImportHistory(uid, storage)
  const next = [entry, ...current.filter((h) => h.batchId !== entry.batchId)].slice(0, MAX_HISTORY_ENTRIES)
  return saveImportHistory(next, uid, storage)
}

export function removeImportHistoryEntry(batchId, uid = '', storage) {
  const current = loadImportHistory(uid, storage)
  const next = current.filter((h) => h.batchId !== batchId)
  return saveImportHistory(next, uid, storage)
}
