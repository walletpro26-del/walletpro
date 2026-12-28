/**
 * importHistory.js — Pure helpers for UID-scoped, 90-day Firestore-synced
 * bulk import history, safe date formatting, bank/gateway labels, and honest undo validation.
 */

export const LEGACY_HISTORY_KEY = 'wv_import_history'
export const IMPORT_UNDO_RETENTION_DAYS = 90
export const IMPORT_UNDO_RETENTION_MS = IMPORT_UNDO_RETENTION_DAYS * 24 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
const FAKE_BATCH_ID_RE = /^batch_(?:bank|exp|lend)_\d+$/
const MAX_HISTORY_ENTRIES = 200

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
  if (mode === 'bank') return plural ? 'txns' : 'txn'
  if (mode === 'lending') return plural ? 'records' : 'record'
  return plural ? 'expenses' : 'expense'
}

export function formatGatewayBadge(gateway = '') {
  const clean = String(gateway || '').trim()
  if (!clean) return ''
  if (/google\s*pay/i.test(clean)) return 'GPay'
  return clean
}

export function formatBatchBankLabel(entry) {
  const names = Array.isArray(entry?.bankNames)
    ? [...new Set(entry.bankNames.map((n) => String(n || '').trim()).filter(Boolean))]
    : []
  if (names.length === 1) return names[0]
  if (names.length === 2) return `${names[0]} + ${names[1]}`
  if (names.length > 2) return `${names[0]} + ${names.length - 1} more`
  return String(entry?.bankName || '').trim()
}

export function formatImportTimestamp(value, { compact = false } = {}) {
  if (!value) return 'Date unavailable'
  const dt = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(dt.getTime())) return 'Date unavailable'
  try {
    return dt.toLocaleString('en-IN', compact
      ? { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }
      : { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
    )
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
  const fmt = (dt, withYear) => {
    try {
      return dt.toLocaleDateString('en-IN', withYear
        ? { day: '2-digit', month: 'short', year: 'numeric' }
        : { day: '2-digit', month: 'short' }
      )
    } catch {
      return dt.toISOString().slice(0, 10)
    }
  }
  const sameYear = dates[0].getFullYear() === dates[dates.length - 1].getFullYear()
  const first = fmt(dates[0], !sameYear)
  const last = fmt(dates[dates.length - 1], true)
  return first === last ? last : `${first} – ${last}`
}

export function hasRealDocIds(entry) {
  const ids = Array.isArray(entry?.docIds) ? entry.docIds.filter(Boolean) : []
  if (!ids.length) return false
  return ids.every((id) => typeof id === 'string' && !FAKE_BATCH_ID_RE.test(id))
}

export function getBatchTimestampMs(entry) {
  const raw = entry?.importedAt || entry?.date || ''
  if (!raw) return 0
  const dt = raw instanceof Date ? raw : (typeof raw?.toDate === 'function' ? raw.toDate() : new Date(raw))
  const ms = dt.getTime()
  return Number.isFinite(ms) ? ms : 0
}

export function getUndoExpiryMs(entry) {
  if (entry?.expiresAt) {
    const dt = entry.expiresAt instanceof Date
      ? entry.expiresAt
      : (typeof entry.expiresAt?.toDate === 'function' ? entry.expiresAt.toDate() : new Date(entry.expiresAt))
    if (Number.isFinite(dt.getTime())) return dt.getTime()
  }
  const ts = getBatchTimestampMs(entry)
  return ts > 0 ? ts + IMPORT_UNDO_RETENTION_MS : 0
}

export function isWithinUndoWindow(entry, now = Date.now()) {
  const expiresMs = getUndoExpiryMs(entry)
  if (!expiresMs) return true
  return now <= expiresMs
}

export function getUndoDaysRemaining(entry, now = Date.now()) {
  const expiresMs = getUndoExpiryMs(entry)
  if (!expiresMs) return IMPORT_UNDO_RETENTION_DAYS
  const diff = expiresMs - now
  if (diff <= 0) return 0
  return Math.max(1, Math.ceil(diff / DAY_MS))
}

export function formatFileSize(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return ''
  if (n < 1024) return `${Math.round(n)} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / (1024 * 1024)).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1)} MB`
}

export function detectFileTypeLabel(fileName = '', fallback = '') {
  const match = /\.([a-z0-9]{2,6})$/i.exec(String(fileName || '').trim())
  if (match) return match[1].toUpperCase()
  return String(fallback || '').trim().toUpperCase()
}

export function buildBatchDocMetadata({
  batchId = '',
  fileName = '',
  fileSize = 0,
  fileType = '',
  formatLabel = '',
  bankName = '',
  bankNames = [],
  gateway = '',
  dateRange = '',
  items = [],
  importedAt = new Date().toISOString(),
} = {}) {
  const dt = importedAt instanceof Date ? importedAt : new Date(importedAt)
  const importedMs = Number.isFinite(dt.getTime()) ? dt.getTime() : Date.now()
  const importedAtIso = new Date(importedMs).toISOString()
  const expiresAtIso = new Date(importedMs + IMPORT_UNDO_RETENTION_MS).toISOString()
  const resolvedRange = String(dateRange || '').trim() || computeImportDateRange(items)
  const cleanFileName = String(fileName || '').trim()
  const cleanSize = Number.isFinite(Number(fileSize)) && Number(fileSize) > 0 ? Math.round(Number(fileSize)) : 0
  const cleanType = detectFileTypeLabel(cleanFileName, fileType)
  const cleanFormat = String(formatLabel || '').trim()
  const cleanBankNames = [...new Set((Array.isArray(bankNames) ? bankNames : []).map((n) => String(n || '').trim()).filter(Boolean))]
  const meta = {
    ...(batchId ? { importBatchId: String(batchId) } : {}),
    ...(cleanFileName ? { importFileName: cleanFileName } : {}),
    ...(cleanSize > 0 ? { importFileSize: cleanSize } : {}),
    ...(cleanType ? { importFileType: cleanType } : {}),
    ...(cleanFormat ? { importFormatLabel: cleanFormat } : {}),
    ...(bankName ? { bank: String(bankName).trim() } : {}),
    ...(cleanBankNames.length ? { bankNames: cleanBankNames } : {}),
    ...(gateway ? { gateway: String(gateway).trim() } : {}),
    ...(resolvedRange ? { importDateRange: resolvedRange } : {}),
    importedAt: importedAtIso,
    importExpiresAtIso: expiresAtIso,
  }
  return { meta, importedMs, importedAtIso, expiresAtMs: importedMs + IMPORT_UNDO_RETENTION_MS, expiresAtIso, dateRange: resolvedRange }
}

export function normalizeImportHistoryEntry(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return null
  const mode = raw.mode === 'bank' || raw.mode === 'lending' ? raw.mode : 'expense'
  const rawImported = raw.importedAt || raw.date || ''
  const importedMs = getBatchTimestampMs({ importedAt: rawImported })
  const importedAt = importedMs > 0 ? new Date(importedMs).toISOString() : (typeof rawImported === 'string' ? rawImported : '')
  const count = Number.isFinite(Number(raw.count)) && Number(raw.count) > 0
    ? Number(raw.count)
    : Number.isFinite(Number(raw.recordCount)) && Number(raw.recordCount) > 0
    ? Number(raw.recordCount)
    : 0
  const docIds = [...new Set(
    (Array.isArray(raw.docIds) ? raw.docIds : [])
      .filter((id) => typeof id === 'string' && id.trim())
  )]
  const fileName = String(raw.fileName || raw.importFileName || '').trim()
  const fileSize = Number.isFinite(Number(raw.fileSize ?? raw.importFileSize)) && Number(raw.fileSize ?? raw.importFileSize) > 0
    ? Math.round(Number(raw.fileSize ?? raw.importFileSize))
    : 0
  const fileType = detectFileTypeLabel(fileName, raw.fileType || raw.importFileType || '')
  const formatLabel = String(raw.formatLabel || raw.importFormatLabel || '').trim()
  const bankNames = [...new Set(
    (Array.isArray(raw.bankNames) ? raw.bankNames : [])
      .map((n) => String(n || '').trim())
      .filter(Boolean)
  )]
  const bankName = String(raw.bankName || bankNames[0] || '').trim()
  const gateway = String(raw.gateway || raw.paymentApp || '').trim()
  const gatewayAsBankCount = Number.isFinite(Number(raw.gatewayAsBankCount)) && Number(raw.gatewayAsBankCount) > 0
    ? Number(raw.gatewayAsBankCount)
    : 0
  const gatewayAsBankLabels = [...new Set(
    (Array.isArray(raw.gatewayAsBankLabels) ? raw.gatewayAsBankLabels : [])
      .map((n) => String(n || '').trim())
      .filter(Boolean)
  )]
  const dateRange = String(raw.dateRange || raw.importDateRange || '').trim()
  const expiresMs = getUndoExpiryMs({ importedAt, expiresAt: raw.expiresAt || raw.importExpiresAtIso || raw.importExpiresAt })
  const expiresAt = expiresMs > 0 ? new Date(expiresMs).toISOString() : ''
  const withinWindow = !expiresMs || now <= expiresMs
  const daysLeft = getUndoDaysRemaining({ importedAt, expiresAt }, now)
  const source = raw.source === 'cloud' ? 'cloud' : 'local'
  return {
    batchId: String(raw.batchId || `legacy_${mode}_${importedAt || Math.random()}`),
    mode,
    count,
    docCount: Number.isFinite(Number(raw.docCount)) && Number(raw.docCount) > 0 ? Number(raw.docCount) : docIds.length,
    docIds,
    fileName,
    fileSize,
    fileType,
    formatLabel,
    bankName,
    bankNames: bankNames.length ? bankNames : (bankName ? [bankName] : []),
    gateway,
    gatewayAsBankCount,
    gatewayAsBankLabels,
    dateRange,
    importedAt,
    date: importedAt,
    expiresAt,
    daysLeft,
    source,
    canUndo: hasRealDocIds({ docIds }) && withinWindow,
  }
}

export function buildImportHistoryEntry({
  batchId = '',
  mode = 'expense',
  items = [],
  docIds = [],
  fileName = '',
  fileSize = 0,
  fileType = '',
  formatLabel = '',
  bankName = '',
  bankNames = [],
  gateway = '',
  dateRange = '',
  source = 'local',
  now = new Date().toISOString(),
} = {}) {
  const cleanMode = mode === 'bank' || mode === 'lending' ? mode : 'expense'
  const cleanIds = [...new Set((Array.isArray(docIds) ? docIds : []).filter((id) => typeof id === 'string' && id.trim()))]
  const derivedBanks = cleanMode === 'bank'
    ? [...new Set((Array.isArray(bankNames) && bankNames.length ? bankNames : items.map((i) => i?.bank)).map((b) => String(b || '').trim()).filter(Boolean))]
    : []
  const resolvedBank = bankName || derivedBanks[0] || ''
  const resolvedGateway = gateway || (cleanMode === 'bank' ? String(items.find((i) => i?.gateway)?.gateway || '').trim() : '')
  const resolvedDateRange = String(dateRange || '').trim() || computeImportDateRange(items)
  return normalizeImportHistoryEntry({
    batchId: batchId || `batch_${cleanMode}_${Date.now()}`,
    mode: cleanMode,
    count: Array.isArray(items) ? items.length : 0,
    docCount: cleanIds.length,
    docIds: cleanIds,
    fileName: String(fileName || '').trim(),
    fileSize: Number.isFinite(Number(fileSize)) && Number(fileSize) > 0 ? Math.round(Number(fileSize)) : 0,
    fileType: detectFileTypeLabel(fileName, fileType),
    formatLabel: String(formatLabel || '').trim(),
    bankName: resolvedBank,
    bankNames: derivedBanks,
    gateway: resolvedGateway,
    dateRange: resolvedDateRange,
    importedAt: now,
    date: now,
    source,
  })
}

export function mergeImportHistories(localEntries = [], cloudEntries = [], now = Date.now()) {
  const merged = []
  const byBatchId = new Map()
  const byDocId = new Map()

  const upsert = (raw) => {
    const entry = normalizeImportHistoryEntry(raw, now)
    if (!entry) return
    if (!isWithinUndoWindow(entry, now)) return

    let existing = byBatchId.get(entry.batchId)
    if (!existing && hasRealDocIds(entry)) {
      for (const id of entry.docIds) {
        if (byDocId.has(id)) {
          existing = byDocId.get(id)
          break
        }
      }
    }

    if (!existing) {
      merged.push(entry)
      byBatchId.set(entry.batchId, entry)
      if (hasRealDocIds(entry)) {
        entry.docIds.forEach((id) => byDocId.set(id, entry))
      }
      return
    }

    const combinedDocIds = [...new Set([...existing.docIds, ...entry.docIds])]
    const combinedBanks = [...new Set([...(existing.bankNames || []), ...(entry.bankNames || [])])]
    const preferIncoming = entry.source === 'cloud' && existing.source !== 'cloud'
    existing.docIds = combinedDocIds
    existing.docCount = combinedDocIds.length
    existing.fileName = existing.fileName || entry.fileName
    existing.fileSize = existing.fileSize || entry.fileSize || 0
    existing.fileType = existing.fileType || entry.fileType || ''
    existing.formatLabel = existing.formatLabel || entry.formatLabel || ''
    existing.bankName = existing.bankName || entry.bankName
    existing.bankNames = combinedBanks
    existing.gateway = existing.gateway || entry.gateway
    existing.gatewayAsBankCount = Math.max(existing.gatewayAsBankCount || 0, entry.gatewayAsBankCount || 0)
    existing.gatewayAsBankLabels = [...new Set([...(existing.gatewayAsBankLabels || []), ...(entry.gatewayAsBankLabels || [])])]
    existing.dateRange = existing.dateRange || entry.dateRange
    existing.count = preferIncoming ? (entry.count || existing.count) : Math.max(existing.count, entry.count)
    if (entry.source === 'cloud') existing.source = 'cloud'
    const existingMs = getBatchTimestampMs(existing)
    const entryMs = getBatchTimestampMs(entry)
    if (entryMs > 0 && (existingMs === 0 || (preferIncoming && entryMs < existingMs))) {
      existing.importedAt = entry.importedAt
      existing.date = entry.importedAt
    }
    const expiresMs = getUndoExpiryMs(existing)
    existing.expiresAt = expiresMs > 0 ? new Date(expiresMs).toISOString() : ''
    existing.daysLeft = getUndoDaysRemaining(existing, now)
    existing.canUndo = hasRealDocIds(existing) && isWithinUndoWindow(existing, now)
    byBatchId.set(entry.batchId, existing)
    if (hasRealDocIds(existing)) {
      combinedDocIds.forEach((id) => byDocId.set(id, existing))
    }
  }

  // Cloud entries first so authoritative Firestore IDs, counts, and timestamps anchor deduping
  cloudEntries.forEach(upsert)
  localEntries.forEach(upsert)

  return merged
    .sort((a, b) => getBatchTimestampMs(b) - getBatchTimestampMs(a))
    .slice(0, MAX_HISTORY_ENTRIES)
}

export function loadImportHistory(uid = '', storage = typeof localStorage === 'undefined' ? null : localStorage, now = Date.now()) {
  if (!storage) return []
  try {
    const rawUid = uid ? storage.getItem(importHistoryStorageKey(uid)) : null
    const raw = rawUid ?? storage.getItem(LEGACY_HISTORY_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .map((item) => normalizeImportHistoryEntry(item, now))
      .filter((item) => item && isWithinUndoWindow(item, now))
      .sort((a, b) => getBatchTimestampMs(b) - getBatchTimestampMs(a))
      .slice(0, MAX_HISTORY_ENTRIES)
  } catch {
    return []
  }
}

export function saveImportHistory(entries = [], uid = '', storage = typeof localStorage === 'undefined' ? null : localStorage, now = Date.now()) {
  if (!storage) return []
  const clean = entries
    .map((item) => normalizeImportHistoryEntry(item, now))
    .filter((item) => item && isWithinUndoWindow(item, now))
    .sort((a, b) => getBatchTimestampMs(b) - getBatchTimestampMs(a))
    .slice(0, MAX_HISTORY_ENTRIES)
  try {
    storage.setItem(importHistoryStorageKey(uid), JSON.stringify(clean))
  } catch {}
  return clean
}

export function appendImportHistoryEntry(entry, uid = '', storage, now = Date.now()) {
  const current = loadImportHistory(uid, storage, now)
  const next = mergeImportHistories(current, [entry], now)
  return saveImportHistory(next, uid, storage, now)
}

export function removeImportHistoryEntry(batchId, uid = '', storage = typeof localStorage === 'undefined' ? null : localStorage, now = Date.now()) {
  const current = loadImportHistory(uid, storage, now)
  const next = current.filter((h) => h.batchId !== batchId)
  // Also strip the matching legacy row so pre-migration history never resurrects on empty UID fallbacks
  if (storage && uid) {
    try {
      const rawLegacy = storage.getItem(LEGACY_HISTORY_KEY)
      if (rawLegacy) {
        const parsed = JSON.parse(rawLegacy)
        if (Array.isArray(parsed)) {
          const remaining = parsed.filter((h) => h?.batchId !== batchId)
          if (remaining.length > 0) storage.setItem(LEGACY_HISTORY_KEY, JSON.stringify(remaining))
          else storage.removeItem(LEGACY_HISTORY_KEY)
        }
      }
    } catch {}
  }
  return saveImportHistory(next, uid, storage, now)
}
