import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  IMPORT_UNDO_RETENTION_DAYS,
  IMPORT_UNDO_RETENTION_MS,
  buildBatchDocMetadata,
  buildImportHistoryEntry,
  computeImportDateRange,
  detectFileTypeLabel,
  formatBatchBankLabel,
  formatFileSize,
  formatGatewayBadge,
  formatImportTimestamp,
  getUndoDaysRemaining,
  hasRealDocIds,
  isWithinUndoWindow,
  loadImportHistory,
  mergeImportHistories,
  normalizeImportHistoryEntry,
  removeImportHistoryEntry,
  appendImportHistoryEntry,
} from '../src/utils/importHistory.js'
import { matchBankProofRecords as findMatchingBankProof } from '../src/utils/bankProofMatch.js'

function memoryStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

test('formatImportTimestamp never returns Invalid Date', () => {
  assert.equal(formatImportTimestamp(''), 'Date unavailable')
  assert.equal(formatImportTimestamp(undefined), 'Date unavailable')
  assert.equal(formatImportTimestamp('not-a-date'), 'Date unavailable')
  assert.ok(formatImportTimestamp('2026-12-28T08:50:00.000Z').includes('2026'))
})

test('importHistory stores real metadata, isolates UIDs, flags legacy fake IDs, and removes on undo', () => {
  const store = memoryStorage()
  const entry = buildImportHistoryEntry({
    mode: 'bank',
    items: [
      { date: '2026-06-01', bank: 'HDFC', amount: 100 },
      { date: '2026-11-30', bank: 'HDFC', amount: 250 },
    ],
    docIds: ['fsDocReal123'],
    fileName: 'hdfc_stmt.xlsx',
    now: '2026-12-28T08:55:00.000Z',
  })

  assert.equal(entry.count, 2)
  assert.equal(entry.bankName, 'HDFC')
  assert.equal(entry.fileName, 'hdfc_stmt.xlsx')
  assert.equal(entry.canUndo, true)
  assert.ok(entry.dateRange.includes('2026'))

  appendImportHistoryEntry(entry, 'alice', store)
  assert.equal(loadImportHistory('alice', store).length, 1)
  assert.equal(loadImportHistory('bob', store).length, 0)

  const legacy = normalizeImportHistoryEntry({
    batchId: 'batch_lend_1798000000000',
    mode: 'lending',
    count: 1,
    date: '2026-12-20T10:00:00.000Z',
    docIds: ['batch_lend_1798000000000'],
  })
  assert.equal(legacy.canUndo, false)
  assert.equal(hasRealDocIds(legacy), false)
  assert.ok(formatImportTimestamp(legacy.importedAt).includes('2026'))

  removeImportHistoryEntry(entry.batchId, 'alice', store)
  assert.equal(loadImportHistory('alice', store).length, 0)
  assert.ok(computeImportDateRange([{ date: '2026-12-01' }]).includes('2026'))

  // Also ensure removing a legacy entry strips it from wv_import_history so it never resurrects
  store.setItem('wv_import_history', JSON.stringify([legacy]))
  assert.equal(loadImportHistory('charlie', store).length, 1)
  removeImportHistoryEntry(legacy.batchId, 'charlie', store)
  assert.equal(store.getItem('wv_import_history'), null)
  assert.equal(loadImportHistory('charlie', store).length, 0)
})

test('findMatchingBankProof matches online/UPI expenses even with abbreviated gateway narration', () => {
  const bankRows = [
    {
      id: 'b1',
      bank: 'HDFC',
      date: '2026-12-20T05:30:00.000Z',
      description: 'UPI/619536337209/RAZORPAY',
      debit: 799,
      credit: 0,
      balance: 20000,
    },
    {
      id: 'b2',
      bank: 'HDFC',
      date: '2026-12-20T05:30:00.000Z',
      description: 'NEFT/REFUND',
      debit: 0,
      credit: 799,
      balance: 20799,
    },
  ]

  const onlineExpense = {
    id: 'e1',
    date: '2026-12-20T05:30:00.000Z',
    amount: 799,
    category: 'Bills',
    details: 'Internet plan',
    paymentMode: 'Online/UPI',
  }
  const matches = findMatchingBankProof(onlineExpense, bankRows)
  assert.equal(matches.length, 1)
  assert.equal(matches[0].bankTransaction.id, 'b1')
  assert.ok(matches[0].confidence > 85)

  const cashExpense = { ...onlineExpense, paymentMode: 'Cash' }
  assert.equal(findMatchingBankProof(cashExpense, bankRows).length, 0)
})

test('CsvImportModal and batch APIs wire real docIds, delete handlers, and cohesive UI classes', () => {
  const modal = fs.readFileSync('src/components/CsvImportModal.jsx', 'utf8')
  const bankModal = fs.readFileSync('src/components/BankSearchModal.jsx', 'utf8')
  const expApi = fs.readFileSync('src/api/expenses.js', 'utf8')
  const lendApi = fs.readFileSync('src/api/lending.js', 'utf8')
  const bankApi = fs.readFileSync('src/api/bankTransactions.js', 'utf8')
  const css = fs.readFileSync('src/styles.css', 'utf8')

  assert.match(modal, /deleteExpense/)
  assert.match(modal, /deleteLending/)
  assert.match(modal, /deleteBankTransaction/)
  assert.match(modal, /getAllExpenses/)
  assert.match(modal, /getAllLending/)
  assert.doesNotMatch(modal, /batch_exp_\$\{Date\.now/)
  assert.doesNotMatch(modal, /batch_lend_\$\{Date\.now/)
  assert.doesNotMatch(modal, /batch_bank_\$\{Date\.now/)
  assert.match(modal, /import-mode-tabs/)
  assert.match(modal, /import-success-card/)
  assert.match(modal, /import-history-row/)
  assert.match(modal, /import-dialog-footer/)
  assert.match(modal, /Online\/UPI expenses/i)

  assert.match(bankModal, /saveBankTransactionsBatch/)
  assert.match(bankModal, /appendImportHistoryEntry/)
  assert.match(bankModal, /handleUndoBankBatch/)
  assert.match(bankModal, /bankImportHistory/)
  assert.match(bankModal, /onMergeComplete\?\.\(true\)/)
  assert.match(modal, /onImportComplete\?\.\(true\)/)
  assert.match(modal, /Remove legacy entry from history/)
  assert.match(expApi, /return \{ success: true, docCount, docIds \}/)
  assert.match(expApi, /e\.id !== id && e\.parentDocId !== id/)
  assert.match(expApi, /importBatchId/)
  assert.match(expApi, /err\?\.code === 'not-found'/)
  assert.match(lendApi, /return \{ success: true, docCount, docIds \}/)
  assert.match(lendApi, /l\.id !== id && l\.parentDocId !== id/)
  assert.match(lendApi, /importBatchId/)
  assert.match(lendApi, /err\?\.code === 'not-found'/)
  assert.match(bankApi, /return \{ success: true, docCount, docIds, records \}/)
  assert.match(bankApi, /r\.id !== id && r\.parentDocId !== id/)
  assert.match(bankApi, /importBatchId/)
  assert.match(bankApi, /firestoreSucceeded/)
  assert.match(bankApi, /addPending\(\{ type: 'delete', collection: 'bankTransactions', id \}\)/)
  assert.match(bankModal, /syncImportHistoryFromCloud/)
  assert.match(bankModal, /batchMeta/)
  assert.match(bankModal, /90 days/)
  assert.match(modal, /syncImportHistoryFromCloud/)
  assert.match(modal, /batchMeta/)
  assert.match(modal, /90 days/)
  assert.match(css, /\.import-success-card\s*\{/)
  assert.match(css, /\.import-history-row\s*\{/)
  assert.match(css, /\.import-dialog-footer\s*\{/)
})

test('90-day Firestore import retention merges cloud+local batches, prunes expired entries, and preserves doc metadata', () => {
  assert.equal(IMPORT_UNDO_RETENTION_DAYS, 90)
  const now = Date.parse('2026-12-28T12:00:00.000Z')
  const withinIso = new Date(now - 20 * 24 * 60 * 60 * 1000).toISOString()
  const expiredIso = new Date(now - 91 * 24 * 60 * 60 * 1000).toISOString()

  const active = normalizeImportHistoryEntry({
    batchId: 'b_active',
    mode: 'bank',
    count: 15,
    docIds: ['fsDocA'],
    fileName: 'hdfc.xlsx',
    importedAt: withinIso,
    source: 'cloud',
  }, now)
  const expired = normalizeImportHistoryEntry({
    batchId: 'b_old',
    mode: 'expense',
    count: 4,
    docIds: ['fsDocOld'],
    importedAt: expiredIso,
    source: 'cloud',
  }, now)
  assert.equal(isWithinUndoWindow(active, now), true)
  assert.equal(getUndoDaysRemaining(active, now), 70)
  assert.equal(active.canUndo, true)
  assert.equal(isWithinUndoWindow(expired, now), false)
  assert.equal(expired.canUndo, false)

  // Overlapping local + cloud entry referencing the same Firestore doc ID deduplicates cleanly
  const localDup = normalizeImportHistoryEntry({
    batchId: 'local_alias',
    mode: 'bank',
    count: 15,
    docIds: ['fsDocA'],
    fileName: 'hdfc_local.xlsx',
    importedAt: withinIso,
    source: 'local',
  }, now)
  const merged = mergeImportHistories([localDup, expired], [active], now)
  assert.equal(merged.length, 1)
  assert.equal(merged[0].source, 'cloud')
  assert.equal(merged[0].fileName, 'hdfc.xlsx')
  assert.deepEqual(merged[0].docIds, ['fsDocA'])

  const docMeta = buildBatchDocMetadata({
    batchId: 'batch_bank_99',
    fileName: 'stmt.pdf',
    bankName: 'HDFC',
    items: [{ date: '2026-12-01' }, { date: '2026-12-20' }],
    importedAt: now,
  })
  assert.equal(docMeta.meta.importBatchId, 'batch_bank_99')
  assert.equal(docMeta.meta.importFileName, 'stmt.pdf')
  assert.equal(docMeta.meta.bank, 'HDFC')
  assert.equal(docMeta.expiresAtMs - docMeta.importedMs, IMPORT_UNDO_RETENTION_MS)
  assert.ok(docMeta.dateRange.includes('2026'))

  const importBatchesSrc = fs.readFileSync('src/api/importBatches.js', 'utf8')
  assert.match(importBatchesSrc, /fetchCloudImportBatches/)
  assert.match(importBatchesSrc, /syncImportHistoryFromCloud/)
  assert.match(importBatchesSrc, /succeededModes/)
  assert.match(importBatchesSrc, /coalesceLegacyChunks/)
  assert.equal(formatGatewayBadge('Google Pay'), 'GPay')
  assert.equal(formatBatchBankLabel({ bankNames: ['J&K Bank', 'HDFC Bank'] }), 'J&K Bank + HDFC Bank')
  const drawerFiltersSrc = fs.readFileSync('src/utils/drawerFilters.js', 'utf8')
  assert.match(drawerFiltersSrc, /id: 'gateway', label: 'Gateway'/)
  assert.match(drawerFiltersSrc, /filters\.gateways/)
  assert.match(drawerFiltersSrc, /export function resolveBankDisplay/)
  assert.match(importBatchesSrc, /gatewayAsBankCount/)
  assert.equal(formatFileSize(248 * 1024), '248 KB')
  assert.equal(formatFileSize(1.5 * 1024 * 1024), '1.5 MB')
  assert.equal(detectFileTypeLabel('gpay_statement.pdf'), 'PDF')
  assert.equal(detectFileTypeLabel('stmt.xlsx'), 'XLSX')
  const metaWithFile = buildBatchDocMetadata({
    batchId: 'b_file_1',
    fileName: 'gpay_statement.pdf',
    fileSize: 254000,
    formatLabel: 'Google Pay PDF',
    items: [{ date: '2026-12-01' }],
    importedAt: now,
  })
  assert.equal(metaWithFile.meta.importFileName, 'gpay_statement.pdf')
  assert.equal(metaWithFile.meta.importFileSize, 254000)
  assert.equal(metaWithFile.meta.importFileType, 'PDF')
  assert.equal(metaWithFile.meta.importFormatLabel, 'Google Pay PDF')
  assert.match(importBatchesSrc, /gatewayAsBankCount: 0/)
})

test('payment modes include all major gateways and rank most-used options at the top', async () => {
  const {
    PAYMENT_MODE_CATALOG,
    buildRankedPaymentModeOptions,
    canonicalizePaymentMode,
    classifyPaymentMethod,
    countPaymentModes,
    formatPaymentModeLabel,
    readDefaultPaymentMode,
    saveDefaultPaymentMode,
  } = await import('../src/utils/paymentModes.js')
  const { resolveBankDisplay } = await import('../src/utils/drawerFilters.js')
  const { assessBankImportConfirmation, isUnknownBankName } = await import('../src/utils/bankStatementParsers.js')
  assert.ok(PAYMENT_MODE_CATALOG.includes('Google Pay'))
  assert.ok(PAYMENT_MODE_CATALOG.includes('PhonePe'))
  assert.ok(PAYMENT_MODE_CATALOG.includes('Paytm'))
  assert.ok(PAYMENT_MODE_CATALOG.includes('Credit Card'))
  assert.ok(PAYMENT_MODE_CATALOG.includes('Net Banking'))
  assert.ok(PAYMENT_MODE_CATALOG.includes('Razorpay'))
  assert.ok(PAYMENT_MODE_CATALOG.includes('Apple Pay'))

  assert.equal(formatPaymentModeLabel('-'), 'Unspecified')
  assert.equal(formatPaymentModeLabel('—'), 'Unspecified')
  assert.equal(formatPaymentModeLabel(''), 'Unspecified')
  // Logical duplicate collapsing & auto-Online classification
  assert.equal(canonicalizePaymentMode('Online'), 'Online/UPI')
  assert.equal(canonicalizePaymentMode('UPI'), 'Online/UPI')
  assert.equal(canonicalizePaymentMode('GPay'), 'Google Pay')
  assert.deepEqual(classifyPaymentMethod('Google Pay'), {
    mode: 'Online',
    rail: 'UPI',
    gateway: 'Google Pay',
    canonicalMode: 'Google Pay',
    summary: 'Online · UPI',
  })
  assert.equal(classifyPaymentMethod('Credit Card').mode, 'Online')
  assert.equal(classifyPaymentMethod('Credit Card').rail, 'Card')
  assert.equal(classifyPaymentMethod('Cash').mode, 'Offline')

  const counts = countPaymentModes([
    { paymentMode: 'Online/UPI' },
    { paymentMode: 'Online' },
    { paymentMode: 'PhonePe' },
    { paymentMode: 'GPay' },
    { paymentMode: 'Google Pay' },
    { paymentMode: 'Cash' },
    { paymentMode: '-' },
  ])
  assert.equal(counts['Online/UPI'], 2)
  assert.equal(counts['Google Pay'], 2)
  assert.equal(counts.Online, undefined)
  assert.equal(counts.GPay, undefined)
  assert.equal(counts.Unspecified, 1)
  const ranked = buildRankedPaymentModeOptions(counts)
  assert.equal(ranked.filter((r) => r.value === 'Online' || r.value === 'Online/UPI').length, 1)
  assert.equal(ranked[0].meta, 2)

  const defStore = memoryStorage()
  assert.equal(readDefaultPaymentMode(defStore), 'Online/UPI')
  saveDefaultPaymentMode('GPay', defStore)
  assert.equal(readDefaultPaymentMode(defStore), 'Google Pay')
  assert.equal(resolveBankDisplay({ bank: 'Google Pay', description: 'Paid to Store' }), 'Unassigned Bank')
  assert.equal(resolveBankDisplay({ bank: 'Google Pay', description: 'UPI/JAKA/612345678901/DR/Store' }), 'J&K Bank')
  assert.equal(resolveBankDisplay({ bank: 'HDFC Bank', description: 'Paid to Store' }), 'HDFC Bank')

  assert.equal(isUnknownBankName('Google Pay'), true)
  assert.equal(isUnknownBankName('Unknown Bank'), true)
  assert.equal(isUnknownBankName('SBI'), false)
  const needsConfirm = assessBankImportConfirmation([
    { bank: 'J&K Bank', gateway: 'Google Pay' },
    { bank: 'Unknown Bank', gateway: 'Google Pay' },
  ], { bankConfident: true, gateway: 'Google Pay' })
  assert.equal(needsConfirm.needsConfirmation, true)
  assert.equal(needsConfirm.unknownCount, 1)
  assert.equal(needsConfirm.gateways[0].name, 'Google Pay')
})
