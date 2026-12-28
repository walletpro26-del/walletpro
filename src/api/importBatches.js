/**
 * importBatches.js — Reconstructs active 90-day undoable import batches
 * directly from Firestore batch documents in expenses, lending, and
 * bankTransactions (no separate collection or rules deployment needed).
 */

import { collection, getDocs, query, where } from 'firebase/firestore'
import { db } from '../firebase'
import {
  IMPORT_UNDO_RETENTION_MS,
  computeImportDateRange,
  getBatchTimestampMs,
  loadImportHistory,
  mergeImportHistories,
  normalizeImportHistoryEntry,
  saveImportHistory,
} from '../utils/importHistory'
import { detectPaymentApp, isPaymentGatewayName, summarizeBanks } from '../utils/bankStatementParsers'

const BATCH_COLLECTIONS = [
  { mode: 'expense', name: 'expenses' },
  { mode: 'lending', name: 'lending' },
  { mode: 'bank', name: 'bankTransactions' },
]

const CHUNK_SIZE = 300
const LEGACY_CHUNK_WINDOW_MS = 15_000

function extractDocIso(data) {
  const candidates = [data?.importedAt, data?.createdAt, data?.updatedAt]
  for (const raw of candidates) {
    if (!raw) continue
    const dt = typeof raw?.toDate === 'function' ? raw.toDate() : (raw instanceof Date ? raw : new Date(raw))
    if (Number.isFinite(dt.getTime())) return dt.toISOString()
  }
  return ''
}

function extractExpiryIso(data, importedAtIso) {
  const raw = data?.importExpiresAtIso || data?.importExpiresAt
  if (raw) {
    const dt = typeof raw?.toDate === 'function' ? raw.toDate() : (raw instanceof Date ? raw : new Date(raw))
    if (Number.isFinite(dt.getTime())) return dt.toISOString()
  }
  const importedMs = getBatchTimestampMs({ importedAt: importedAtIso })
  return importedMs > 0 ? new Date(importedMs + IMPORT_UNDO_RETENTION_MS).toISOString() : ''
}

async function queryUserDocs(colName, uid, isAdmin = false) {
  const snapScoped = await getDocs(query(collection(db, colName), where('userId', '==', uid))).catch(() => null)
  if (snapScoped && !snapScoped.empty) return { ok: true, docs: snapScoped.docs }
  const snapUid = await getDocs(query(collection(db, colName), where('uid', '==', uid))).catch(() => null)
  if (snapUid && !snapUid.empty) return { ok: true, docs: snapUid.docs }
  if (isAdmin) {
    const snapAll = await getDocs(query(collection(db, colName))).catch(() => null)
    if (snapAll) {
      return {
        ok: true,
        docs: snapAll.docs.filter((d) => {
          const data = d.data()
          return data?.userId === uid || data?.uid === uid
        }),
      }
    }
  }
  const ok = snapScoped !== null || snapUid !== null
  return { ok, docs: [] }
}

/**
 * Coalesces pre-1.0.48 chunk docs (no importBatchId) uploaded in the same save loop
 * (e.g. a 350-row statement split into 300 + 50 within a few seconds).
 */
export function coalesceLegacyChunks(groups = []) {
  const tracked = []
  const legacy = []
  groups.forEach((g) => {
    if (g.hasExplicitBatchId) tracked.push(g)
    else legacy.push(g)
  })
  legacy.sort((a, b) => getBatchTimestampMs(a) - getBatchTimestampMs(b))

  const mergedLegacy = []
  for (const curr of legacy) {
    const currMs = getBatchTimestampMs(curr)
    const prev = mergedLegacy[mergedLegacy.length - 1]
    const prevMs = prev ? getBatchTimestampMs(prev) : 0
    const sameUpload = prev &&
      prev.mode === curr.mode &&
      prev.bankName === curr.bankName &&
      prev.fileName === curr.fileName &&
      (!prev.gateway || !curr.gateway || prev.gateway === curr.gateway) &&
      currMs > 0 && prevMs > 0 &&
      Math.abs(currMs - prevMs) <= LEGACY_CHUNK_WINDOW_MS &&
      (prev.lastChunkCount === CHUNK_SIZE || curr.lastChunkCount === CHUNK_SIZE)

    if (sameUpload) {
      prev.docIds = [...new Set([...prev.docIds, ...curr.docIds])]
      prev.count += curr.count
      prev.lastChunkCount = curr.lastChunkCount
      prev.bankNames = [...new Set([...(prev.bankNames || []), ...(curr.bankNames || [])])]
      prev.gateway = prev.gateway || curr.gateway || ''
      prev.fileSize = prev.fileSize || curr.fileSize || 0
      prev.fileType = prev.fileType || curr.fileType || ''
      prev.formatLabel = prev.formatLabel || curr.formatLabel || ''
      prev.gatewayAsBankCount = (prev.gatewayAsBankCount || 0) + (curr.gatewayAsBankCount || 0)
      prev.gatewayAsBankLabels = [...new Set([...(prev.gatewayAsBankLabels || []), ...(curr.gatewayAsBankLabels || [])])]
      prev.itemsForRange.push(...curr.itemsForRange)
      prev.dateRange = ''
    } else {
      mergedLegacy.push({ ...curr })
    }
  }

  return [...tracked, ...mergedLegacy]
}

export async function fetchCloudImportBatches(uid, isAdmin = false, now = Date.now()) {
  if (!uid) return { batches: [], succeededModes: new Set() }
  const succeededModes = new Set()
  const results = await Promise.all(
    BATCH_COLLECTIONS.map(async ({ mode, name }) => {
      const { ok, docs } = await queryUserDocs(name, uid, isAdmin)
      if (ok) succeededModes.add(mode)
      const groups = new Map()

      docs.forEach((docSnap) => {
        const data = docSnap.data()
        if (!data || (!data.isBatch && !data.importBatchId)) return
        const importedAt = extractDocIso(data)
        const expiresAt = extractExpiryIso(data, importedAt)
        const expiresMs = getBatchTimestampMs({ importedAt: expiresAt })
        if (expiresMs > 0 && now > expiresMs) return

        const hasExplicitBatchId = Boolean(data.importBatchId)
        const groupId = hasExplicitBatchId ? String(data.importBatchId) : `fs_${mode}_${docSnap.id}`
        const items = Array.isArray(data.items) ? data.items : []
        const itemCount = Number.isFinite(Number(data.count)) && Number(data.count) > 0
          ? Number(data.count)
          : items.length
        const range = String(data.importDateRange || '').trim() || computeImportDateRange(items)
        const fileName = String(data.importFileName || '').trim()
        const fileSize = Number.isFinite(Number(data.importFileSize)) && Number(data.importFileSize) > 0
          ? Math.round(Number(data.importFileSize))
          : 0
        const fileType = String(data.importFileType || '').trim()
        const formatLabel = String(data.importFormatLabel || '').trim()

        let bankName = ''
        let bankNames = []
        let gateway = ''
        let gatewayAsBankCount = 0
        let gatewayAsBankLabels = []
        if (mode === 'bank') {
          const itemSummary = summarizeBanks(items)
          const explicitNames = Array.isArray(data.bankNames)
            ? data.bankNames.filter((n) => n && !isPaymentGatewayName(n))
            : []
          bankNames = [...new Set([...explicitNames, ...itemSummary.bankNames])]
          const rawDocBank = String(data.bank || '').trim()
          bankName = bankNames[0] || (!isPaymentGatewayName(rawDocBank) ? rawDocBank : 'Unassigned Bank')
          const gwLabelSet = new Set()
          items.forEach((item) => {
            const itemBank = String(item?.bank || rawDocBank || '').trim()
            if (isPaymentGatewayName(itemBank)) {
              gatewayAsBankCount += 1
              gwLabelSet.add(detectPaymentApp(itemBank) || itemBank)
            }
          })
          if (items.length === 0 && isPaymentGatewayName(rawDocBank)) {
            gatewayAsBankCount = itemCount
            gwLabelSet.add(detectPaymentApp(rawDocBank) || rawDocBank)
          }
          gatewayAsBankLabels = [...gwLabelSet]
          gateway = String(
            data.gateway ||
            detectPaymentApp(rawDocBank) ||
            items.find((i) => i?.gateway || i?.paymentApp)?.gateway ||
            items.find((i) => i?.paymentApp)?.paymentApp ||
            gatewayAsBankLabels[0] ||
            ''
          ).trim()
        }

        if (!groups.has(groupId)) {
          groups.set(groupId, {
            batchId: groupId,
            hasExplicitBatchId,
            mode,
            count: 0,
            lastChunkCount: itemCount,
            docIds: [],
            itemsForRange: [],
            fileName,
            fileSize,
            fileType,
            formatLabel,
            bankName,
            bankNames,
            gateway,
            gatewayAsBankCount: 0,
            gatewayAsBankLabels: [],
            dateRange: range,
            importedAt,
            expiresAt,
            source: 'cloud',
          })
        }

        const g = groups.get(groupId)
        if (!g.docIds.includes(docSnap.id)) {
          g.docIds.push(docSnap.id)
          g.count += itemCount
          g.lastChunkCount = itemCount
          g.gatewayAsBankCount += gatewayAsBankCount
        }
        if (!g.fileName && fileName) g.fileName = fileName
        if (!g.fileSize && fileSize) g.fileSize = fileSize
        if (!g.fileType && fileType) g.fileType = fileType
        if (!g.formatLabel && formatLabel) g.formatLabel = formatLabel
        if (!g.bankName && bankName) g.bankName = bankName
        if (bankNames.length) g.bankNames = [...new Set([...g.bankNames, ...bankNames])]
        if (gatewayAsBankLabels.length) g.gatewayAsBankLabels = [...new Set([...g.gatewayAsBankLabels, ...gatewayAsBankLabels])]
        if (!g.gateway && gateway) g.gateway = gateway
        if (!g.dateRange && range) g.dateRange = range
        if (items.length) {
          g.itemsForRange.push(items[0])
          if (items.length > 1) g.itemsForRange.push(items[items.length - 1])
        }
        if (!g.importedAt || (importedAt && importedAt < g.importedAt)) {
          g.importedAt = importedAt
          g.expiresAt = expiresAt
        }
      })

      return coalesceLegacyChunks([...groups.values()])
        .map((g) => normalizeImportHistoryEntry({
          ...g,
          dateRange: g.dateRange || computeImportDateRange(g.itemsForRange),
          docCount: g.docIds.length,
        }, now))
        .filter(Boolean)
    })
  )

  return {
    batches: results
      .flat()
      .sort((a, b) => getBatchTimestampMs(b) - getBatchTimestampMs(a)),
    succeededModes,
  }
}

export async function syncImportHistoryFromCloud(uid, isAdmin = false, now = Date.now()) {
  const local = loadImportHistory(uid, undefined, now)
  if (!uid) return local
  try {
    const { batches: cloud, succeededModes } = await fetchCloudImportBatches(uid, isAdmin, now)
    // For collections where Firestore responded cleanly, trust cloud batch docs as truth
    // (so batches deleted on another device disappear). Keep local entries for offline
    // collections and non-Firestore legacy rows so users can still inspect/dismiss them.
    const keptLocal = local.filter((e) => !e.canUndo || !succeededModes.has(e.mode))
    const merged = mergeImportHistories(keptLocal, cloud, now)
    return saveImportHistory(merged, uid, undefined, now)
  } catch {
    return local
  }
}
