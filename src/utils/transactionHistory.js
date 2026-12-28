/**
 * transactionHistory.js — Pure field-level edit timeline & audit diff helper.
 * Zero React/Firebase dependencies so it works cleanly in browsers and Node tests.
 *
 * Stored compactly on each transaction:
 * {
 *   createdAt: ISO string,
 *   updatedAt: ISO string,
 *   editCount: number,
 *   editHistory: [{ at, action, by, source, changes: [{ field, label, from, to }] }]
 * }
 */

export const MAX_EDIT_HISTORY_ENTRIES = 50

export const TRACKED_FIELDS = {
  expense: [
    { key: 'date', label: 'Date', kind: 'date' },
    { key: 'amount', label: 'Amount', kind: 'money' },
    { key: 'category', label: 'Category', kind: 'text' },
    { key: 'forWhom', label: 'For whom', kind: 'recipients' },
    { key: 'paymentMode', label: 'Payment', kind: 'text' },
    { key: 'details', label: 'Details', kind: 'text' },
    { key: 'remarks', label: 'Remarks', kind: 'text' },
    { key: 'fileName', label: 'Receipt', kind: 'file' },
  ],
  lending: [
    { key: 'date', label: 'Date', kind: 'date' },
    { key: 'amount', label: 'Amount', kind: 'money' },
    { key: 'type', label: 'Type', kind: 'text' },
    { key: 'person', label: 'Person', kind: 'text' },
    { key: 'mobileNo', label: 'Mobile', kind: 'text' },
    { key: 'email', label: 'Email', kind: 'text' },
    { key: 'status', label: 'Status', kind: 'text' },
    { key: 'remarks', label: 'Remarks', kind: 'text' },
    { key: 'fileName', label: 'Receipt', kind: 'file' },
  ],
  bank: [
    { key: 'date', label: 'Date', kind: 'date' },
    { key: 'bank', label: 'Bank', kind: 'text' },
    { key: 'description', label: 'Description', kind: 'text' },
    { key: 'debit', label: 'Debit', kind: 'money' },
    { key: 'credit', label: 'Credit', kind: 'money' },
    { key: 'balance', label: 'Balance', kind: 'money' },
  ],
}

function toIsoSafe(val, fallback = '') {
  if (!val) return fallback
  if (typeof val === 'string') {
    const dt = new Date(val)
    return Number.isNaN(dt.getTime()) ? fallback : dt.toISOString()
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? fallback : val.toISOString()
  }
  if (typeof val?.toDate === 'function') {
    const dt = val.toDate()
    return Number.isNaN(dt.getTime()) ? fallback : dt.toISOString()
  }
  if (typeof val === 'number') {
    const dt = new Date(val)
    return Number.isNaN(dt.getTime()) ? fallback : dt.toISOString()
  }
  if (typeof val === 'object' && typeof val.seconds === 'number') {
    const dt = new Date(val.seconds * 1000)
    return Number.isNaN(dt.getTime()) ? fallback : dt.toISOString()
  }
  return fallback
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100
}

function normalizeRecipients(val) {
  const raw = String(val || '').trim()
  if (!raw) return ''
  return raw
    .split(/\|\|\||,/)
    .map((s) => s.trim())
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b))
    .join(', ')
}

function formatMoneyValue(val) {
  const num = round2(parseFloat(val) || 0)
  return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
}

function normalizeDateKey(val) {
  const iso = toIsoSafe(val)
  if (!iso) return ''
  const dt = new Date(iso)
  const y = dt.getFullYear()
  const m = String(dt.getMonth() + 1).padStart(2, '0')
  const d = String(dt.getDate()).padStart(2, '0')
  const hh = String(dt.getHours()).padStart(2, '0')
  const mm = String(dt.getMinutes()).padStart(2, '0')
  return `${y}-${m}-${d} ${hh}:${mm}`
}

function formatDateValue(val) {
  const iso = toIsoSafe(val)
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return iso.slice(0, 10)
  }
}

export function formatTimelineTimestamp(val) {
  const iso = toIsoSafe(val)
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return iso.slice(0, 16).replace('T', ' ')
  }
}

function isDateOnlyString(val) {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())
}

function formatDateOnlyValue(val) {
  const iso = toIsoSafe(val)
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })
  } catch {
    return iso.slice(0, 10)
  }
}

function readComparableAndDisplay(record, fieldDef, { dateOnly = false } = {}) {
  const raw = record?.[fieldDef.key]
  if (fieldDef.kind === 'money') {
    const num = round2(parseFloat(raw) || 0)
    return { cmp: String(num), display: formatMoneyValue(num) }
  }
  if (fieldDef.kind === 'date') {
    const rawDate = raw ?? record?.dateObj
    if (dateOnly) {
      const iso = toIsoSafe(rawDate)
      return { cmp: iso ? iso.slice(0, 10) : '', display: formatDateOnlyValue(rawDate) }
    }
    const key = normalizeDateKey(rawDate)
    return { cmp: key, display: formatDateValue(rawDate) }
  }
  if (fieldDef.kind === 'recipients') {
    const clean = normalizeRecipients(raw || 'Self')
    return { cmp: clean.toLowerCase(), display: clean || 'Self' }
  }
  if (fieldDef.kind === 'file') {
    const name = String(raw || record?.existingFileName || '').trim()
    return { cmp: name.toLowerCase(), display: name || 'None' }
  }
  // text
  let text = String(raw ?? '').replace(/\s+/g, ' ').trim()
  if (fieldDef.key === 'mobileNo' && !text) text = String(record?.phone || '').trim()
  return { cmp: text, display: text || '—' }
}

/**
 * Computes exact field-level before -> after changes between two transaction snapshots.
 */
export function computeTransactionDiff(mode, previous = {}, next = {}) {
  const defs = TRACKED_FIELDS[mode] || TRACKED_FIELDS.expense
  const changes = []
  for (const def of defs) {
    // Skip fields that are omitted from `next` unless explicitly provided (e.g. partial patch)
    if (next && !Object.prototype.hasOwnProperty.call(next, def.key)) {
      if (!(def.key === 'fileName' && Object.prototype.hasOwnProperty.call(next, 'existingFileName'))) {
        continue
      }
    }
    const dateOnly = def.kind === 'date' && (isDateOnlyString(previous?.[def.key]) || isDateOnlyString(next?.[def.key]))
    const before = readComparableAndDisplay(previous, def, { dateOnly })
    const after = readComparableAndDisplay(next, def, { dateOnly })
    if (before.cmp === after.cmp) continue
    changes.push({
      field: def.key,
      label: def.label,
      from: before.display,
      to: after.display,
    })
  }
  return changes
}

/**
 * Safely normalizes editHistory read from Firestore or localStorage snapshots.
 */
export function normalizeEditHistory(record) {
  const raw = record?.editHistory
  if (!Array.isArray(raw)) return []
  return raw
    .filter((entry) => entry && typeof entry === 'object' && entry.action)
    .map((entry) => ({
      rev: Number.isInteger(entry.rev) && entry.rev >= 0 ? entry.rev : null,
      at: toIsoSafe(entry.at) || new Date(0).toISOString(),
      action: String(entry.action),
      by: String(entry.by || '').trim(),
      source: String(entry.source || 'app').trim(),
      changes: Array.isArray(entry.changes)
        ? entry.changes
          .filter((ch) => ch && (ch.label || ch.field))
          .map((ch) => ({
            field: String(ch.field || ''),
            label: String(ch.label || ch.field || ''),
            from: String(ch.from ?? '—'),
            to: String(ch.to ?? '—'),
          }))
        : [],
    }))
    .sort((a, b) => {
      const timeDiff = Date.parse(a.at) - Date.parse(b.at)
      if (timeDiff !== 0) return timeDiff
      if (a.rev !== null && b.rev !== null) return a.rev - b.rev
      return 0
    })
}

export function extractHistoryMeta(raw = {}) {
  const normalized = normalizeEditHistory(raw)
  const createdAt = toIsoSafe(raw.createdAt) || ''
  const updatedAt = toIsoSafe(raw.updatedAt) || (normalized.length ? normalized[normalized.length - 1].at : '')
  const updateEntries = normalized.filter((e) => e.action !== 'created')
  const highestRev = updateEntries.reduce((max, e) => (e.rev !== null && e.rev > max ? e.rev : max), 0)
  const editCount = Number.isInteger(raw.editCount)
    ? Math.max(raw.editCount, updateEntries.length, highestRev)
    : Math.max(updateEntries.length, highestRev)
  const archivedCount = Math.max(0, editCount - updateEntries.length)

  // Assign stable sequential revision numbers (#1, #2, ...) to any legacy entry lacking rev
  let nextRev = archivedCount + 1
  const editHistory = normalized.map((entry) => {
    if (entry.action === 'created') return { ...entry, rev: 0 }
    if (entry.rev !== null && entry.rev > 0) {
      nextRev = Math.max(nextRev, entry.rev + 1)
      return entry
    }
    const assigned = nextRev
    nextRev += 1
    return { ...entry, rev: assigned }
  })

  return { createdAt, updatedAt, editCount, archivedCount, editHistory }
}

/**
 * Initializes audit metadata when a brand-new transaction is created.
 */
export function initTransactionHistory({ at = new Date().toISOString(), by = '', source = 'app' } = {}) {
  const iso = toIsoSafe(at) || new Date().toISOString()
  return {
    createdAt: iso,
    updatedAt: iso,
    editCount: 0,
    editHistory: [
      {
        rev: 0,
        at: iso,
        action: 'created',
        by: String(by || '').trim(),
        source: String(source || 'app'),
        changes: [],
      },
    ],
  }
}

/**
 * Computes updated audit metadata & appends an edit event ONLY when at least one
 * tracked field actually changed. Backfills a baseline 'created' entry for legacy
 * records that predate timeline tracking so the original record stays visible.
 */
export function appendTransactionHistory(mode, previous = {}, next = {}, {
  at = new Date().toISOString(),
  by = '',
  source = 'app',
  action = 'updated',
} = {}) {
  const iso = toIsoSafe(at) || new Date().toISOString()
  const existingMeta = extractHistoryMeta(previous)
  const createdAt = existingMeta.createdAt || toIsoSafe(previous?.dateObj || previous?.date) || iso
  const history = [...existingMeta.editHistory]

  // Backfill original creation milestone for legacy records on first tracked edit
  if (history.length === 0) {
    history.push({
      rev: 0,
      at: createdAt,
      action: 'created',
      by: '',
      source: 'legacy',
      changes: [],
    })
  }

  const changes = computeTransactionDiff(mode, previous, next)
  if (changes.length === 0) {
    return {
      createdAt,
      updatedAt: existingMeta.updatedAt || createdAt,
      editCount: existingMeta.editCount,
      editHistory: history.slice(-MAX_EDIT_HISTORY_ENTRIES),
      changes: [],
    }
  }

  const nextEditCount = existingMeta.editCount + 1
  history.push({
    rev: nextEditCount,
    at: iso,
    action,
    by: String(by || '').trim(),
    source: String(source || 'app'),
    changes,
  })

  // Keep the most recent MAX_EDIT_HISTORY_ENTRIES while preserving createdAt separately
  const trimmed = history.length > MAX_EDIT_HISTORY_ENTRIES
    ? history.slice(history.length - MAX_EDIT_HISTORY_ENTRIES)
    : history

  return {
    createdAt,
    updatedAt: iso,
    editCount: nextEditCount,
    editHistory: trimmed,
    changes,
  }
}
