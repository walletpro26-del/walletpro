import { db, auth } from '../firebase'
import { buildDetailPatterns } from '../utils/expenseDetailSuggestions'
import {
  collection, addDoc, updateDoc, deleteDoc, doc, getDocs,
  query, orderBy, limit, where, Timestamp,
} from 'firebase/firestore'
import { saveAttachment, getAttachment, deleteAttachmentChunks } from './attachments'
import { saveSnapshot, loadSnapshot, addPending, isCacheFresh, invalidateSnapshot, registerInvalidationListener } from './localCache'
import { appendTransactionHistory, extractHistoryMeta, initTransactionHistory } from '../utils/transactionHistory'
import { buildBatchDocMetadata } from '../utils/importHistory'
import { countPaymentModes, classifyPaymentMethod } from '../utils/paymentModes'

const COL = 'expenses'

function toFirestore(data, historyMeta = null) {
  const ts = data.date ? new Date(data.date) : new Date()
  const pm = classifyPaymentMethod(data.paymentMode || 'Cash', data.gateway || '', data.details || '')
  const base = {
    timestamp: Timestamp.fromDate(ts),
    userId: auth.currentUser?.uid || '',
    uid: auth.currentUser?.uid || '',
    forWhom: data.forWhom || 'Self',
    category: data.category || '',
    details: data.details || '',
    amount: parseFloat(data.amount) || 0,
    paymentMode: pm.canonicalMode,
    paymentType: pm.mode,
    paymentRail: pm.rail,
    ...(pm.gateway ? { gateway: pm.gateway } : {}),
    remarks: data.remarks || '',
    fileName: data.fileName || data.existingFileName || '',
    mimeType: data.mimeType || data.existingMimeType || '',
    hasAttachment: data.fileData ? true : (data.hasAttachment || false),
    hasChunkedAttachment: data.fileData ? false : (data.hasChunkedAttachment || false),
    fileData: null,
  }
  if (historyMeta) {
    base.createdAt = historyMeta.createdAt || ''
    base.updatedAt = historyMeta.updatedAt || ''
    base.editCount = historyMeta.editCount || 0
    base.editHistory = historyMeta.editHistory || []
  }
  return base
}

function fromFirestore(docSnap) {
  const d = docSnap.data()
  const ts = d.timestamp?.toDate?.() || new Date()
  const hist = extractHistoryMeta(d)
  const pm = classifyPaymentMethod(d.paymentMode || 'Cash', d.gateway || '', d.details || '')
  return {
    id: docSnap.id,
    date: ts.toISOString(),
    dateObj: ts,
    forWhom: d.forWhom || '',
    category: d.category || '',
    details: d.details || '',
    amount: parseFloat(d.amount) || 0,
    paymentMode: pm.canonicalMode,
    paymentType: d.paymentType || pm.mode,
    paymentRail: d.paymentRail || pm.rail,
    gateway: d.gateway || pm.gateway || '',
    remarks: d.remarks || '',
    fileName: d.fileName || '',
    mimeType: d.mimeType || '',
    hasAttachment: d.hasAttachment || false,
    hasChunkedAttachment: d.hasChunkedAttachment || false,
    fileData: d.fileData || null,
    receipt: d.fileData ? 'inline' : '',
    ...hist,
  }
}

// In-memory runtime cache for expenses to eliminate duplicate Firestore reads
const _memExpenseCacheMap = new Map()
const _memExpenseCacheTimeMap = new Map()
const EXPENSE_CACHE_TTL = 15 * 60 * 1000 // 15 minutes

export function invalidateExpenseInMemoryCache(uid = '') {
  if (uid) {
    _memExpenseCacheMap.delete(uid)
    _memExpenseCacheTimeMap.delete(uid)
  } else {
    _memExpenseCacheMap.clear()
    _memExpenseCacheTimeMap.clear()
  }
}

registerInvalidationListener((type, uid) => {
  if (!type || type === 'expenses') {
    invalidateExpenseInMemoryCache(uid)
  }
})

export async function addExpense(data, uidOverride = '') {
  const currentUid = uidOverride || auth.currentUser?.uid || ''
  const historyMeta = data.editHistory?.length
    ? extractHistoryMeta(data)
    : initTransactionHistory({ by: auth.currentUser?.email || '', source: data._source || 'app' })
  const fsData = toFirestore(data, historyMeta)
  if (currentUid && !fsData.userId) {
    fsData.userId = currentUid
    fsData.uid = currentUid
  }

  const tempId = data.id || `exp_tmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  const ts = data.date ? new Date(data.date) : new Date()

  // Full unpacked optimistic item for instant UI & local cache
  const optPm = classifyPaymentMethod(data.paymentMode || 'Cash', data.gateway || '', data.details || '')
  const optimisticItem = {
    id: tempId,
    date: ts.toISOString(),
    dateObj: ts,
    forWhom: data.forWhom || 'Self',
    category: data.category || '',
    details: data.details || '',
    amount: parseFloat(data.amount) || 0,
    paymentMode: optPm.canonicalMode,
    paymentType: optPm.mode,
    paymentRail: optPm.rail,
    gateway: optPm.gateway,
    remarks: data.remarks || '',
    fileName: data.fileName || data.existingFileName || '',
    mimeType: data.mimeType || data.existingMimeType || '',
    hasAttachment: Boolean(data.fileData || data.hasAttachment),
    hasChunkedAttachment: Boolean(data.hasChunkedAttachment),
    fileData: data.fileData || null,
    receipt: data.fileData ? 'inline' : '',
    userId: currentUid,
    _createdLocalAt: Date.now(),
    ...historyMeta,
  }

  // 1. Immediately update local snapshot & in-memory cache for 0ms UI reflection
  const snapshot = loadSnapshot('expenses', currentUid) || []
  const updatedSnapshot = [optimisticItem, ...snapshot.filter((e) => e.id !== tempId && e.id !== data.id)]
  updatedSnapshot.sort((a, b) => b.dateObj - a.dateObj)
  saveSnapshot('expenses', updatedSnapshot, currentUid)
  _memExpenseCacheMap.set(currentUid, updatedSnapshot)
  _memExpenseCacheTimeMap.set(currentUid, Date.now())

  const saveOffline = () => {
    addPending({
      type: 'add',
      collection: COL,
      data: { ...data, _offline: true },
      tempId,
    })
    optimisticItem._pending = true
    return { success: true, id: tempId, offline: true, item: optimisticItem }
  }

  if (!navigator.onLine) {
    return saveOffline()
  }

  try {
    const docRef = await Promise.race([
      addDoc(collection(db, COL), fsData),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout_unavailable')), 8000))
    ])

    // Replace tempId with permanent Firestore doc ID in local cache
    const finalId = docRef.id
    optimisticItem.id = finalId
    const currentList = _memExpenseCacheMap.get(currentUid) || updatedSnapshot
    const idx = currentList.findIndex((e) => e.id === tempId)
    if (idx !== -1) {
      currentList[idx] = { ...currentList[idx], id: finalId }
      saveSnapshot('expenses', currentList, currentUid)
      _memExpenseCacheMap.set(currentUid, currentList)
    }

    if (data.fileData) {
      saveAttachment(COL, finalId, data.fileData).catch(() => {})
    }
    return { success: true, id: finalId, item: optimisticItem }
  } catch (err) {
    if (!navigator.onLine || err?.code === 'unavailable' || err?.message?.includes('unavailable') || err?.message === 'timeout_unavailable') {
      return saveOffline()
    }
    throw err
  }
}

export async function updateExpense(id, data, uidOverride = '') {
  const currentUid = uidOverride || auth.currentUser?.uid || ''
  const ref = doc(db, COL, id)

  // 1. Immediately update local snapshot & in-memory cache for 0ms UI reflection
  const snapshot = loadSnapshot('expenses', currentUid) || []
  const idx = snapshot.findIndex((e) => e.id === id)
  const prevRecord = data._prevRecord || (idx !== -1 ? snapshot[idx] : {})
  const historyMeta = data._historyComputed
    ? extractHistoryMeta(data)
    : appendTransactionHistory('expense', prevRecord, data, {
        by: data._editedBy || auth.currentUser?.email || '',
        source: data._source || 'app',
      })
  const cleanData = { ...data }
  delete cleanData._prevRecord
  delete cleanData._historyComputed
  delete cleanData._editedBy
  delete cleanData._source

  const fsData = toFirestore(cleanData, historyMeta)
  delete fsData.fileData

  let updatedItem = null
  if (idx !== -1) {
    const ts = cleanData.date ? new Date(cleanData.date) : (snapshot[idx].dateObj || new Date(snapshot[idx].date))
    updatedItem = {
      ...snapshot[idx],
      ...cleanData,
      date: ts.toISOString(),
      dateObj: ts,
      amount: parseFloat(cleanData.amount) || snapshot[idx].amount,
      ...historyMeta,
    }
    snapshot[idx] = updatedItem
    snapshot.sort((a, b) => b.dateObj - a.dateObj)
    saveSnapshot('expenses', snapshot, currentUid)
    _memExpenseCacheMap.set(currentUid, snapshot)
    _memExpenseCacheTimeMap.set(currentUid, Date.now())
  }

  const saveOfflineUpdate = () => {
    addPending({ type: 'update', collection: COL, id, data: { ...cleanData, ...historyMeta, _historyComputed: true } })
    return { success: true, id, offline: true, item: updatedItem }
  }

  if (!navigator.onLine) {
    return saveOfflineUpdate()
  }

  try {
    await Promise.race([
      updateDoc(ref, fsData),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout_unavailable')), 8000))
    ])
    if (data.fileData) {
      deleteAttachmentChunks(COL, id).catch(() => {})
      saveAttachment(COL, id, data.fileData).catch(() => {})
    }
    return { success: true, id, item: updatedItem }
  } catch (err) {
    if (!navigator.onLine || err?.code === 'unavailable' || err?.message?.includes('unavailable') || err?.message === 'timeout_unavailable') {
      return saveOfflineUpdate()
    }
    throw err
  }
}

function unpackExpenseDoc(docSnap) {
  const data = docSnap.data()
  if (data.isBatch && Array.isArray(data.items)) {
    return data.items.map((item, idx) => {
      const ts = item.date ? new Date(item.date) : new Date()
      const pm = classifyPaymentMethod(item.paymentMode || 'Cash', item.gateway || '', item.details || '')
      return {
        id: item.id || `${docSnap.id}_idx_${idx}`,
        parentDocId: docSnap.id,
        importBatchId: data.importBatchId || '',
        date: ts.toISOString(),
        dateObj: ts,
        forWhom: item.forWhom || 'Self',
        category: item.category || '',
        details: item.details || '',
        amount: parseFloat(item.amount) || 0,
        paymentMode: pm.canonicalMode,
        paymentType: item.paymentType || pm.mode,
        paymentRail: item.paymentRail || pm.rail,
        gateway: item.gateway || pm.gateway || '',
        remarks: item.remarks || '',
        fileName: item.fileName || '',
        mimeType: item.mimeType || '',
        hasAttachment: false,
        hasChunkedAttachment: false,
        fileData: null,
        receipt: '',
        ...extractHistoryMeta(item),
      }
    })
  }
  return [fromFirestore(docSnap)]
}

export async function deleteExpense(id, parentDocId = null, uidOverride = '') {
  const currentUid = uidOverride || auth.currentUser?.uid || ''

  // 1. Immediately delete from local snapshot & memory cache for 0ms UI reflection
  // Remove both exact single-doc matches and unpacked children belonging to a deleted batch doc.
  const snapshot = loadSnapshot('expenses', currentUid) || []
  const filtered = snapshot.filter((e) => e.id !== id && e.parentDocId !== id)
  saveSnapshot('expenses', filtered, currentUid)
  _memExpenseCacheMap.set(currentUid, filtered)
  _memExpenseCacheTimeMap.set(currentUid, Date.now())

  const saveOfflineDelete = () => {
    addPending({ type: 'delete', collection: COL, id })
    return { success: true, offline: true }
  }

  if (!navigator.onLine) {
    return saveOfflineDelete()
  }

  if (parentDocId) {
    try {
      const ref = doc(db, COL, parentDocId)
      const snap = await getDocs(query(collection(db, COL), where('__name__', '==', parentDocId)))
      if (snap && !snap.empty) {
        const data = snap.docs[0].data()
        if (Array.isArray(data.items)) {
          const updatedItems = data.items.filter((item) => item.id !== id)
          if (updatedItems.length === 0) {
            await deleteDoc(ref)
          } else {
            await updateDoc(ref, { items: updatedItems, count: updatedItems.length, updatedAt: Timestamp.now() })
          }
          return { success: true }
        }
      }
    } catch (err) {
      console.warn('[expenses] Batch item delete fallback:', err?.message)
    }
  }

  try {
    await Promise.race([
      deleteDoc(doc(db, COL, id)),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout_unavailable')), 8000))
    ])
    deleteAttachmentChunks(COL, id).catch(() => {})
    return { success: true }
  } catch (err) {
    if (err?.code === 'not-found') return { success: true }
    if (!navigator.onLine || err?.code === 'unavailable' || err?.message?.includes('unavailable') || err?.message === 'timeout_unavailable') {
      return saveOfflineDelete()
    }
    throw err
  }
}

export async function getRecentExpenses(n = 20) {
  const all = await getAllExpenses()
  return all.slice(0, n)
}

export async function getAllExpenses(forceRefresh = false, uidOverride = '') {
  const currentUid = uidOverride || auth.currentUser?.uid || ''
  if (!currentUid) return []

  // 1. In-memory runtime cache (0 Firestore reads)
  const memTime = _memExpenseCacheTimeMap.get(currentUid) || 0
  if (!forceRefresh && _memExpenseCacheMap.has(currentUid) && (Date.now() - memTime) < EXPENSE_CACHE_TTL) {
    return _memExpenseCacheMap.get(currentUid)
  }

  // 2. Check if offline or local snapshot is fresh (15 min TTL)
  if (!navigator.onLine || (!forceRefresh && isCacheFresh('expenses', currentUid))) {
    const cached = loadSnapshot('expenses', currentUid)
    if (cached && cached.length > 0) {
      const sorted = cached.sort((a, b) => b.dateObj - a.dateObj)
      _memExpenseCacheMap.set(currentUid, sorted)
      _memExpenseCacheTimeMap.set(currentUid, Date.now())
      return sorted
    }
  }

  try {
    // Fetch user-scoped expenses with 8s network timeout
    const qScoped = query(collection(db, COL), where('userId', '==', currentUid))
    const snapScoped = await Promise.race([
      getDocs(qScoped),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout_unavailable')), 8000))
    ])

    let items = []
    const seenIds = new Set()

    if (snapScoped && !snapScoped.empty) {
      snapScoped.docs.forEach((docSnap) => {
        const unpacked = unpackExpenseDoc(docSnap)
        unpacked.forEach((item) => {
          if (!seenIds.has(item.id)) {
            items.push(item)
            seenIds.add(item.id)
          }
        })
      })
    }

    // Fallback: Query by legacy 'uid' field if userId query returned 0 items
    if (items.length === 0) {
      const qUid = query(collection(db, COL), where('uid', '==', currentUid))
      const snapUid = await getDocs(qUid).catch(() => null)
      if (snapUid && !snapUid.empty) {
        snapUid.docs.forEach((docSnap) => {
          const unpacked = unpackExpenseDoc(docSnap)
          unpacked.forEach((item) => {
            if (!seenIds.has(item.id)) {
              items.push(item)
              seenIds.add(item.id)
            }
          })
        })
      }
    }

    // Merge any recently saved or pending items from local snapshot so replication lag never drops an item
    const localSnapshot = loadSnapshot('expenses', currentUid) || []
    for (const localItem of localSnapshot) {
      if (!seenIds.has(localItem.id)) {
        const isRecent = (Date.now() - (localItem._createdLocalAt || 0)) < 180000 // 3 minutes
        if (localItem._pending || isRecent) {
          items.push(localItem)
          seenIds.add(localItem.id)
        }
      }
    }

    const sorted = items.sort((a, b) => b.dateObj - a.dateObj)
    saveSnapshot('expenses', sorted, currentUid)
    _memExpenseCacheMap.set(currentUid, sorted)
    _memExpenseCacheTimeMap.set(currentUid, Date.now())
    return sorted
  } catch (err) {
    console.warn('Expenses fetch failed/offline, using local cache:', err?.message)
    const cached = loadSnapshot('expenses', currentUid)
    if (cached) return cached.sort((a, b) => new Date(b.date) - new Date(a.date))
    return []
  }
}

/**
 * Save Expenses as a single Batched Array Document (1 Write per 300 records!)
 * @param {string} currentUid
 * @param {Array<object>} itemsArray
 * @returns {Promise<{ success: boolean, docCount: number }>}
 */
export async function saveExpensesBatch(currentUid, itemsArray = [], batchId = '', batchMeta = {}) {
  if (!currentUid) throw new Error('User not authenticated')
  if (!Array.isArray(itemsArray) || itemsArray.length === 0) return { success: true, docCount: 0, docIds: [] }

  invalidateSnapshot('expenses', currentUid)
  invalidateExpenseInMemoryCache(currentUid)

  const CHUNK_SIZE = 300
  let docCount = 0
  const docIds = []
  const importedAt = batchMeta?.importedAt || new Date().toISOString()

  for (let i = 0; i < itemsArray.length; i += CHUNK_SIZE) {
    const chunk = itemsArray.slice(i, i + CHUNK_SIZE)
    const formattedItems = chunk.map((item, idx) => {
      const ts = item.date ? new Date(item.date) : new Date()
      return {
        id: item.id || `exp_${Date.now()}_${i + idx}_${Math.floor(Math.random() * 1000)}`,
        date: ts.toISOString(),
        forWhom: item.forWhom || 'Self',
        category: item.category || '',
        details: item.details || '',
        amount: parseFloat(item.amount) || 0,
        paymentMode: item.paymentMode || 'Cash',
        remarks: item.remarks || '',
      }
    })

    const { meta, expiresAtMs } = buildBatchDocMetadata({
      batchId,
      fileName: batchMeta?.fileName || '',
      fileSize: batchMeta?.fileSize || 0,
      fileType: batchMeta?.fileType || '',
      formatLabel: batchMeta?.formatLabel || '',
      dateRange: batchMeta?.dateRange || '',
      items: formattedItems,
      importedAt,
    })

    const payload = {
      userId: currentUid,
      uid: currentUid,
      isBatch: true,
      ...meta,
      importExpiresAt: Timestamp.fromMillis(expiresAtMs),
      count: formattedItems.length,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
      items: formattedItems,
    }

    const docRef = await addDoc(collection(db, COL), payload)
    if (docRef?.id) docIds.push(docRef.id)
    docCount++
  }

  return { success: true, docCount, docIds }
}

export async function getExpenseAttachment(id) {
  return getAttachment(COL, id)
}

export function computeExpenseStatsLocally(all) {
  const now = new Date()
  const currM = now.getMonth()
  const currY = now.getFullYear()
  const currD = now.getDate()

  let today = 0, month = 0, total = 0
  for (const e of all) {
    const amt = parseFloat(e?.amount) || 0
    const raw = e?.dateObj ?? e?.date
    const d = raw instanceof Date ? raw : new Date(raw)
    total += amt
    if (!Number.isNaN(d.getTime()) && d.getFullYear() === currY && d.getMonth() === currM) {
      month += amt
      if (d.getDate() === currD) today += amt
    }
  }

  return { today, month, total }
}

export async function getExpenseStats() {
  const all = await getAllExpenses()
  return computeExpenseStatsLocally(all)
}

export function computeSuggestions(expenses) {
  const forWhomSet = new Set()
  const categorySet = new Set()
  const detailsSet = new Set()

  for (const e of expenses) {
    if (e.forWhom) {
      if (typeof e.forWhom === 'string' && e.forWhom.includes('|||')) {
        e.forWhom.split('|||').map((p) => p.trim()).filter(Boolean).forEach((p) => forWhomSet.add(p))
      } else if (typeof e.forWhom === 'string') {
        const trimmed = e.forWhom.trim()
        if (trimmed) forWhomSet.add(trimmed)
      }
    }
    if (e.category) categorySet.add(e.category.trim())
    if (e.details) detailsSet.add(e.details.trim())
  }

  const paymentModeCounts = countPaymentModes(expenses)
  return {
    forWhom: [...forWhomSet],
    categories: [...categorySet],
    details: [...detailsSet],
    paymentModes: Object.keys(paymentModeCounts),
    paymentModeCounts,
    detailPatterns: buildDetailPatterns(expenses),
  }
}
